/**
 * Runtime Event Evidence Service — normalized ops-truth ingestion
 * (R8–R18, R33, R37, R39, R40, R44, R45).
 *
 * Accepts a batch of normalized `RuntimeEvent`s (Nomad lifecycle, AI
 * provider circuit-breaker transitions/failovers, Firecracker sandbox VM
 * lifecycle) and persists them as ordinary `WorldModelEvidence` +
 * `WorldModelEvent` rows so the /evidence ledger and telemetry SSE stream
 * surface ops truth alongside build provenance (R17 — `observedAt desc`
 * ordering is automatic).
 *
 * Guarantees:
 *  - Deterministic `eventId` → at-least-once collectors dedupe via upsert.
 *  - SHA-less events persist with null commitSha (R13) — ops truth is never
 *    silently dropped; projectId falls back to the ops project.
 *  - `observedAt` skew clamp: event timestamps outside ±EVENT_SKEW_TOLERANCE_MS
 *    are flagged (`skewFlagged`, `timestampSkewMs`) and receipt time is used
 *    for ordering (R16/R45).
 *  - All rows in one `ingestRuntimeEvents()` call share `receivedAt`, so a
 *    correlated circuit-transition + provider-failover pair is visibly linked
 *    by `metadata.correlationId` (R44).
 */

import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../database";
import { config } from "../../config/app-config";
import { ensureStubProject } from "./build-attestation.service";
import { redactForEvidence } from "./redact";
import { publishEvent } from "../../world-model/world-model-event-bus";
import type { CircuitTransition } from "../../../ai/providers/circuit-breaker";

// ── Schema (design §4.2) ─────────────────────────────────────────────────────

export const RUNTIME_EVENT_SOURCES = ["nomad", "circuit-breaker", "sandbox"] as const;
export type RuntimeEventSource = (typeof RUNTIME_EVENT_SOURCES)[number];

/** Per-sourceSystem eventType allowlist — unknown types are rejected (R37). */
export const RUNTIME_EVENT_TYPES: Record<RuntimeEventSource, readonly string[]> = {
  nomad: [
    "alloc-placed",
    "alloc-terminal",
    "job-registered",
    "job-deregistered",
    "deployment-status",
  ],
  "circuit-breaker": ["circuit-transition", "provider-failover"],
  sandbox: [
    "sandbox-created",
    "sandbox-destroyed",
    "sandbox-failed",
    "sandbox-alloc",
    "sandbox-free",
  ],
};

const runtimeEventObjectSchema = z.object({
  eventId: z.string().min(8).max(128),
  sourceSystem: z.enum(RUNTIME_EVENT_SOURCES),
  eventType: z.string().min(1).max(64),
  occurredAt: z.string().datetime().optional(),
  receivedAt: z.string().datetime().optional(),
  correlationId: z.string().max(128).optional(),
  commitSha: z
    .string()
    .regex(/^[0-9a-f]{7,40}$/i)
    .optional(),
  imageDigest: z.string().max(256).optional(),
  projectHint: z.string().max(256).optional(),
  sourceRef: z.string().max(512).optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const runtimeEventSchema = runtimeEventObjectSchema.superRefine((ev, ctx) => {
  const allowed = RUNTIME_EVENT_TYPES[ev.sourceSystem];
  if (!allowed.includes(ev.eventType)) {
    ctx.addIssue({
      code: "custom",
      path: ["eventType"],
      message: `eventType '${ev.eventType}' is not allowed for sourceSystem '${ev.sourceSystem}'`,
    });
  }
});

export const runtimeEventsBatchSchema = z.object({
  events: z.array(runtimeEventSchema).min(1).max(100),
});

export type RuntimeEventInput = z.infer<typeof runtimeEventObjectSchema>;
export type RuntimeEvent = z.infer<typeof runtimeEventSchema>;

// ── Deterministic event id (dedup for at-least-once delivery) ────────────────

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .map(
      (k) =>
        `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`
    );
  return `{${entries.join(",")}}`;
}

/**
 * `eventId = sha256(sourceSystem + ":" + eventType + ":" + sourceRef + ":" +
 * stable(metadata))[:32]` — identical re-deliveries dedupe; distinct status
 * transitions (different metadata) get distinct ids.
 */
export function computeEventId(
  sourceSystem: RuntimeEventSource,
  eventType: string,
  sourceRef: string | undefined,
  metadata: Record<string, unknown>
): string {
  const raw = `${sourceSystem}:${eventType}:${sourceRef ?? ""}:${stableStringify(metadata)}`;
  return createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

// ── Normalizers (in-process emitters → RuntimeEvent) ─────────────────────────

/** circuit-breaker `circuit-transition` event (R11). */
export function normalizeCircuitTransition(
  t: CircuitTransition,
  correlationId?: string
): RuntimeEventInput {
  // The breaker stamps transition.correlationId from the request scope
  // (R44); an explicit argument wins when both are present.
  const corr = correlationId ?? t.correlationId;
  const metadata = {
    provider: t.provider,
    fromState: t.fromState,
    toState: t.toState,
    failureCount: t.failureCount,
    threshold: t.threshold,
    cooldownMs: t.cooldownMs,
  };
  return {
    eventId: computeEventId("circuit-breaker", "circuit-transition", t.provider, metadata),
    sourceSystem: "circuit-breaker",
    eventType: "circuit-transition",
    occurredAt: new Date().toISOString(),
    ...(corr ? { correlationId: corr } : {}),
    sourceRef: t.provider,
    metadata,
  };
}

export interface ProviderFailoverInput {
  preferredProvider: string;
  servedBy: string;
  attemptedProviders?: string[];
  correlationId?: string;
}

/** circuit-breaker `provider-failover` event (R11/R44). */
export function normalizeProviderFailover(
  f: ProviderFailoverInput
): RuntimeEventInput {
  const metadata = {
    provider: f.servedBy,
    preferredProvider: f.preferredProvider,
    attemptedProviders: f.attemptedProviders ?? [],
    ...(f.correlationId ? { correlationId: f.correlationId } : {}),
  };
  return {
    eventId: computeEventId("circuit-breaker", "provider-failover", f.servedBy, metadata),
    sourceSystem: "circuit-breaker",
    eventType: "provider-failover",
    occurredAt: new Date().toISOString(),
    ...(f.correlationId ? { correlationId: f.correlationId } : {}),
    sourceRef: f.servedBy,
    metadata,
  };
}

export interface SandboxLifecycleEvent {
  /** sandbox-created | sandbox-destroyed | sandbox-failed | sandbox-alloc | sandbox-free */
  event: "created" | "destroyed" | "failed" | "alloc" | "free";
  sandboxId: string;
  jobKind?: string;
  durationMs?: number;
  exitCode?: number | null;
  failureReason?: string;
  vcpuCount?: number;
  memSizeMib?: number;
}

const SANDBOX_EVENT_TYPE: Record<SandboxLifecycleEvent["event"], string> = {
  created: "sandbox-created",
  destroyed: "sandbox-destroyed",
  failed: "sandbox-failed",
  alloc: "sandbox-alloc",
  free: "sandbox-free",
};

/** sandbox lifecycle event (R12). */
export function normalizeSandboxEvent(e: SandboxLifecycleEvent): RuntimeEventInput {
  const eventType = SANDBOX_EVENT_TYPE[e.event];
  const metadata = {
    sandboxId: e.sandboxId,
    ...(e.jobKind ? { jobKind: e.jobKind } : {}),
    ...(e.durationMs !== undefined ? { durationMs: e.durationMs } : {}),
    ...(e.exitCode !== undefined && e.exitCode !== null ? { exitCode: e.exitCode } : {}),
    ...(e.failureReason ? { failureReason: e.failureReason } : {}),
    ...(e.vcpuCount !== undefined ? { vcpuCount: e.vcpuCount } : {}),
    ...(e.memSizeMib !== undefined ? { memSizeMib: e.memSizeMib } : {}),
  };
  return {
    eventId: computeEventId("sandbox", eventType, e.sandboxId, metadata),
    sourceSystem: "sandbox",
    eventType,
    occurredAt: new Date().toISOString(),
    sourceRef: e.sandboxId,
    metadata,
  };
}

// ── Ingestion ────────────────────────────────────────────────────────────────

interface SkewResult {
  observedAt: Date;
  eventTimestamp: string | null;
  timestampSkewMs: number;
  skewFlagged: boolean;
}

/** R16/R45: clamp event timestamps into now ± EVENT_SKEW_TOLERANCE_MS. */
function resolveObservedAt(
  occurredAt: string | undefined,
  receivedAt: Date,
  toleranceMs: number
): SkewResult {
  if (!occurredAt) {
    return {
      observedAt: receivedAt,
      eventTimestamp: null,
      timestampSkewMs: 0,
      skewFlagged: false,
    };
  }
  const eventMs = Date.parse(occurredAt);
  if (!Number.isFinite(eventMs)) {
    return {
      observedAt: receivedAt,
      eventTimestamp: occurredAt,
      timestampSkewMs: 0,
      skewFlagged: true,
    };
  }
  const skewMs = eventMs - receivedAt.getTime();
  const flagged = Math.abs(skewMs) > toleranceMs;
  return {
    observedAt: flagged ? receivedAt : new Date(eventMs),
    eventTimestamp: new Date(eventMs).toISOString(),
    timestampSkewMs: skewMs,
    skewFlagged: flagged,
  };
}

function normalizeRepoRef(raw: string): string {
  return raw.trim().replace(/^github:/, "");
}

/** Derived provenance URI per source — never fabricated GitHub links (R39). */
function sourceUriFor(ev: RuntimeEventInput, metadata: Record<string, unknown>): string {
  const meta = metadata as Record<string, string | undefined>;
  switch (ev.sourceSystem) {
    case "nomad": {
      const dc = meta.datacenter ?? "unknown";
      const jobId = meta.jobId;
      return jobId ? `nomad://${dc}/job/${jobId}` : `nomad://${dc}/alloc/${ev.sourceRef ?? "unknown"}`;
    }
    case "circuit-breaker":
      return `circuit-breaker://provider/${ev.sourceRef ?? "unknown"}`;
    case "sandbox":
      return `sandbox://vm/${meta.sandboxId ?? ev.sourceRef ?? "unknown"}`;
    default:
      return `runtime://${ev.sourceSystem}/${ev.eventId}`;
  }
}

/**
 * Resolve the canonical project for an event:
 * projectHint repository match → commitSha artifact/event lookup → ops
 * project fallback (OPS_PROJECT_REPOSITORY). SHA-less events always land
 * somewhere — R13.
 */
async function resolveProjectId(ev: RuntimeEventInput): Promise<string> {
  const repo = ev.projectHint ? normalizeRepoRef(ev.projectHint) : null;
  if (repo && repo.includes("/")) {
    const projectId = `github:${repo}`;
    await ensureStubProject(projectId, repo);
    return projectId;
  }

  const sha = ev.commitSha?.toLowerCase();
  if (sha) {
    try {
      const artifact = await prisma.worldModelArtifact.findFirst({
        where: { sha },
        select: { projectId: true },
      });
      if (artifact?.projectId) return artifact.projectId;
      const prior = await prisma.worldModelEvent.findFirst({
        where: { commitSha: sha, projectId: { not: null } },
        select: { projectId: true },
      });
      if (prior?.projectId) return prior.projectId;
    } catch {
      /* resolution is best-effort — fall through to ops project */
    }
  }

  const opsRepo = config.observability.opsProjectRepository;
  const projectId = `github:${opsRepo}`;
  await ensureStubProject(projectId, opsRepo);
  return projectId;
}

export interface RuntimeEventIngestResult {
  ingested: number;
  evidenceIds: string[];
  eventIds: string[];
}

/**
 * Persist a validated batch of runtime events. Rows are upserted on
 * deterministic ids, so at-least-once redelivery is idempotent.
 */
export async function ingestRuntimeEvents(
  events: RuntimeEventInput[]
): Promise<RuntimeEventIngestResult> {
  if (!Array.isArray(events) || events.length === 0) {
    return { ingested: 0, evidenceIds: [], eventIds: [] };
  }

  // R44: one receipt timestamp for the whole batch — correlated pairs share it.
  const receivedAt = new Date();
  const receivedAtIso = receivedAt.toISOString();
  const toleranceMs = config.observability.eventSkewToleranceMs;
  const evidenceIds: string[] = [];
  const eventIds: string[] = [];

  for (const raw of events) {
    const ev = runtimeEventSchema.parse(raw);
    const eventId = ev.eventId;
    eventIds.push(eventId);

    const skew = resolveObservedAt(ev.occurredAt, receivedAt, toleranceMs);
    const eventMeta = redactForEvidence(
      (ev.metadata ?? {}) as Record<string, unknown>
    ) as Record<string, unknown>;

    const metadata = {
      ...eventMeta,
      // Provenance block — always wins over caller-supplied metadata keys.
      eventId,
      sourceSystem: ev.sourceSystem,
      eventType: ev.eventType,
      commitSha: ev.commitSha?.toLowerCase() ?? null,
      imageDigest: ev.imageDigest ?? null,
      correlationId: ev.correlationId ?? null,
      observedAt: skew.observedAt.toISOString(),
      receivedAt: receivedAtIso,
      eventTimestamp: skew.eventTimestamp,
      timestampSkewMs: skew.timestampSkewMs,
      skewFlagged: skew.skewFlagged,
    };

    const projectId = await resolveProjectId(ev);
    const evidenceId = `rt_${eventId}`;
    const mirrorId = `wme_${eventId}`;
    const sourceUrl = sourceUriFor(ev, metadata);

    await prisma.worldModelEvidence.upsert({
      where: { id: evidenceId },
      create: {
        id: evidenceId,
        projectId,
        evidenceType: `runtime-${ev.sourceSystem}`,
        sourceUrl,
        sourceRef: ev.sourceRef ?? eventId,
        observedAt: skew.observedAt,
        metadata: metadata as Prisma.InputJsonValue,
      },
      update: {
        observedAt: skew.observedAt,
        metadata: metadata as Prisma.InputJsonValue,
      },
    });
    evidenceIds.push(evidenceId);

    // WorldModelEvent mirror so telemetry/ledger queries see runtime truth.
    await prisma.worldModelEvent.upsert({
      where: { id: mirrorId },
      create: {
        id: mirrorId,
        projectId,
        eventType: ev.eventType,
        commitSha: ev.commitSha?.toLowerCase() ?? null,
        changedPaths: [],
        occurredAt: skew.observedAt,
        payload: metadata as Prisma.InputJsonValue,
      },
      update: {
        occurredAt: skew.observedAt,
        payload: metadata as Prisma.InputJsonValue,
      },
    });

    // Scale-resilience §6.1: publish the committed mirror row for SSE
    // fan-out (fire-and-forget; poll path remains the canonical backstop).
    publishEvent({
      id: mirrorId,
      project_id: projectId,
      event_type: ev.eventType,
      commit_sha: ev.commitSha?.toLowerCase() ?? null,
      payload: metadata,
      occurred_at: skew.observedAt,
    });
  }

  return { ingested: events.length, evidenceIds, eventIds };
}
