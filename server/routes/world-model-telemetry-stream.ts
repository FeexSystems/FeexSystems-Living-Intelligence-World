import { Router, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/database";
import { trackSseConnection } from "../lib/metrics/sse-metrics";
import {
  getFanoutStatus,
  isFanoutEnabled,
  subscribeTelemetry,
  type WorldModelEventPayload,
} from "../lib/world-model/world-model-event-bus";

/**
 * Canonical World Model telemetry stream (SSE).
 *
 * Streams REAL WorldModelEvent ledger rows (world_model_events) to the
 * client HUD so the Feex Sovereign Engine never has to fabricate evidence.
 *
 * Contract (aligned with client/components/sovereign/useProductionServerTelemetry.ts):
 *   data: { msg, serverIndex, hexColor, timestamp, simulated: false }
 *
 * Multi-replica fan-out (scale-resilience §6.1, req. 39–46):
 *  - When REDIS_FANOUT=on, committed rows are ALSO published once to the
 *    `wm:telemetry` Redis channel by every insert site; this replica
 *    demuxes them to its local SSE clients through the SAME per-connection
 *    `sentIds` dedup funnel as the DB poll — exactly-once per
 *    world_model_events.id per connection (req. 41–42).
 *  - The DB poll is RETAINED as the canonical backstop: pub/sub is
 *    fire-and-forget, so during a Redis outage the poll recovers
 *    unpublished events within one interval and dedup prevents doubles
 *    (req. 45). While pub/sub is healthy the effective poll interval
 *    relaxes to 15 s; on pub/sub error it returns to 3 s.
 *  - Tail-prime semantics unchanged: the most recent rows are emitted once
 *    on connect; pub/sub frames arriving during prime dedupe by id
 *    (req. 43). Heartbeats stay per-connection, never published (req. 46).
 *  - When REDIS_FANOUT is off (default), behavior is identical to the
 *    original poll-only implementation — no subscriber connection exists.
 *
 * Non-blocking by design: every DB failure degrades to a closed stream and
 * the client falls back to its clearly-labeled procedural feed. Never
 * blocks readiness checks or server startup.
 */
const router = Router();

interface WorldModelEventRow {
  id: string;
  project_id: string | null;
  event_type: string;
  commit_sha: string | null;
  payload: unknown;
  occurred_at: Date | string;
}

interface RenderStyle {
  serverIndex: number;
  hexColor: string;
}

const EVENT_RENDER: Record<string, RenderStyle> = {
  github_webhook: { serverIndex: 0, hexColor: "#38bdf8" },
  repository_sync: { serverIndex: 1, hexColor: "#00ffaa" },
  incremental_sync: { serverIndex: 1, hexColor: "#00ffaa" },
  evidence_notarized: { serverIndex: 0, hexColor: "#c084fc" },
};

const FALLBACK_RENDER: RenderStyle = { serverIndex: 2, hexColor: "#c084fc" };

function renderStyleFor(eventType: string): RenderStyle {
  return EVENT_RENDER[eventType] ?? FALLBACK_RENDER;
}

/** Build the HUD line from REAL ledger data only — no invented SHAs, no invented claims. */
function summarizeEvent(row: WorldModelEventRow): string {
  const project = row.project_id ?? "world";
  const sha = typeof row.commit_sha === "string" && row.commit_sha.length >= 7 ? row.commit_sha.slice(0, 7) : null;

  switch (row.event_type) {
    case "github_webhook":
      return `» CANONICAL: GitHub webhook commit ${sha ?? "pending"} ingested → project ${project}`;
    case "repository_sync":
      return `» CANONICAL: Repository sync notarized for project ${project}`;
    case "incremental_sync": {
      const payload = row.payload as { changedPaths?: unknown } | unknown[] | null;
      const pathList = Array.isArray(payload) ? payload : Array.isArray(payload?.changedPaths) ? (payload.changedPaths as unknown[]) : null;
      return `» CANONICAL: Incremental sync on ${project}${pathList ? ` — ${pathList.length} paths observed` : ""}`;
    }
    default:
      return `» CANONICAL: ${row.event_type} recorded on project ${project}`;
  }
}

function toTelemetryFrame(row: WorldModelEventRow) {
  const style = renderStyleFor(row.event_type);
  return {
    msg: summarizeEvent(row),
    serverIndex: style.serverIndex,
    hexColor: style.hexColor,
    timestamp:
      new Date(row.occurred_at as string | Date).toISOString().substring(11, 19),
    simulated: false,
  };
}

const POLL_INTERVAL_MS = 3000;
const FANOUT_POLL_INTERVAL_MS = 15000; // relaxed backstop while pub/sub is healthy (design §10)
const HEARTBEAT_INTERVAL_MS = 25000;
const TAIL_LIMIT = 12;
const MAX_BURST_PER_POLL = 3;
const MAX_SENT_IDS = 200;

// ── Per-replica SSE client registry (task 2.4) ─────────────────────────────
// connectionId → emit(row) funnel. Pub/sub messages are demuxed to every
// local emitter; each emitter owns its sentIds dedup so exactly-once per
// world_model_events.id holds per connection across poll/pubsub boundary.
const sseEmitters = new Map<string, (row: WorldModelEventRow) => void>();
let busSubscribed = false;

function ensureBusSubscription(): void {
  if (busSubscribed || !isFanoutEnabled()) return;
  busSubscribed = true;
  subscribeTelemetry((payload: WorldModelEventPayload) => {
    // Normalize the pub/sub payload (snake_case row JSON) into the row shape
    // the frame builder expects. occurred_at arrives as ISO string.
    const row: WorldModelEventRow = {
      id: payload.id,
      project_id: payload.project_id ?? null,
      event_type: payload.event_type,
      commit_sha: payload.commit_sha ?? null,
      payload: payload.payload,
      occurred_at: payload.occurred_at,
    };
    for (const emit of sseEmitters.values()) emit(row);
  });
}

// ENVELOPE-EXEMPT: sse-stream — GET /stream emits text/event-stream for the Sovereign HUD (useProductionServerTelemetry.ts).
router.get("/stream", async (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  // R21: SSE connection metrics — pure in-memory, never blocks the stream.
  const sseTracker = trackSseConnection("telemetry");

  const connectionId = randomUUID();
  const sentIds = new Set<string>();
  let closed = false;

  const send = (payload: unknown) => {
    if (closed) return;
    try {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      closed = true;
    }
  };

  // Unified emit funnel (req. 41–42): BOTH the pub/sub path and the DB poll
  // path pass through here, so a world_model_events.id can never be emitted
  // twice on this connection regardless of which path saw it first.
  const emitIfNew = (row: WorldModelEventRow): boolean => {
    if (closed || sentIds.has(row.id)) return false;
    sentIds.add(row.id);
    // Bound memory on long-lived connections: evict the oldest quarter when
    // over cap (Set preserves insertion order). Poll-path bounding below
    // additionally re-seeds sentIds from the DB tail.
    if (sentIds.size > MAX_SENT_IDS) {
      let evict = Math.floor(MAX_SENT_IDS / 4);
      for (const id of sentIds) {
        sentIds.delete(id);
        if (--evict <= 0) break;
      }
    }
    send(toTelemetryFrame(row));
    return true;
  };

  const boundSentIds = (recentIds: Iterable<string>) => {
    // Bound memory on long-lived connections
    if (sentIds.size > MAX_SENT_IDS) {
      const recent = new Set(recentIds);
      sentIds.clear();
      recent.forEach((id) => sentIds.add(id));
    }
  };

  let lastPollAt = 0;
  const pollOnce = async () => {
    if (closed) return;

    // While pub/sub is healthy the poll is only a backstop — relax it to
    // 15 s (design §10). On pub/sub error/degradation it returns to 3 s so
    // unpublished events are recovered quickly (req. 45).
    const fanoutHealthy = isFanoutEnabled() && getFanoutStatus() === "pubsub";
    const effectiveInterval = fanoutHealthy ? FANOUT_POLL_INTERVAL_MS : POLL_INTERVAL_MS;
    if (Date.now() - lastPollAt < effectiveInterval) return;
    lastPollAt = Date.now();

    try {
      const rows = (await prisma.$queryRawUnsafe(
        `SELECT id, project_id, event_type, commit_sha, payload, occurred_at
         FROM world_model_events
         ORDER BY occurred_at DESC
         LIMIT ${TAIL_LIMIT}`
      )) as WorldModelEventRow[];

      let emitted = 0;
      for (const row of rows) {
        if (emitted >= MAX_BURST_PER_POLL) break;
        if (emitIfNew(row)) emitted++;
      }

      boundSentIds(rows.map((r) => r.id));
    } catch (err) {
      // Canonical source unreachable (DB down / tables not provisioned yet):
      // end the stream so the client's resilient procedural fallback takes over.
      console.warn(
        "⚠️ [telemetry-stream] Canonical event source unavailable, closing stream:",
        err instanceof Error ? err.message : err
      );
      closed = true;
      res.end();
    }
  };

  // Prime the connection with the most recent real events — runs exactly
  // once BEFORE this connection registers for pub/sub delivery, so primed
  // ids are already in sentIds when any in-flight pub/sub frame arrives
  // (req. 43 tail-prime semantics).
  await pollOnce();

  // Register for fan-out delivery (no-op when REDIS_FANOUT=off — the
  // emitter is still tracked so cleanup stays symmetric).
  ensureBusSubscription();
  sseEmitters.set(connectionId, emitIfNew);

  const pollTimer = setInterval(pollOnce, POLL_INTERVAL_MS);
  const heartbeatTimer = setInterval(() => {
    if (closed) return;
    try {
      res.write(": keepalive\n\n");
    } catch {
      closed = true;
    }
  }, HEARTBEAT_INTERVAL_MS);

  const cleanup = () => {
    closed = true;
    sseEmitters.delete(connectionId);
    clearInterval(pollTimer);
    clearInterval(heartbeatTimer);
  };

  req.on("close", () => {
    cleanup();
    sseTracker.onClose("client_close");
  });
  res.on("error", () => {
    cleanup();
    sseTracker.onError("socket_error");
  });
});

export default router;
