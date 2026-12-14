import Redis, { RedisOptions } from 'ioredis';
import { resolveRedisConnectionConfig } from '../bull-redis';
import { logger } from '../logging';

/**
 * World Model event bus — dedicated Redis pub/sub bridge for SSE fan-out
 * (scale-resilience design §6.1–6.2, requirements 39–46).
 *
 * This is intentionally a THIN, dedicated bus — NOT a reuse of
 * `server/lib/services/redis-pubsub.service.ts`, which is WebSocket-oriented
 * and origin-filtered. Every API replica must receive every canonical
 * `world_model_events` row; there is no origin filtering here.
 *
 * Canonical insert sites that publish (task 2.1 enumeration):
 *   - server/lib/security/security-events.ts            (security ledger rows)
 *   - server/lib/services/evidence/github-pinned.evidence.service.ts (webhook)
 *   - server/lib/services/github-pinned.service.ts      (repo sync)
 *   - server/lib/services/living-engineering.service.ts (sync + webhook)
 *   - server/lib/services/living-intelligence.service.ts(sync + webhook)
 *   - server/lib/services/evidence/runtime-event.service.ts   (runtime mirror upsert)
 *   - server/lib/services/evidence/build-attestation.service.ts(build/ratchet upsert)
 *
 * Semantics:
 *  - publishEvent() is fire-and-forget AFTER the DB commit; the payload is
 *    the same row → evidence-first invariant (req. 40).
 *  - Pub/sub is fire-and-forget (req. 45): on Redis failure the bus logs
 *    once and the telemetry route continues on its retained DB poll —
 *    merged under per-connection event-id dedup, so nothing duplicates.
 *  - Omni-command frames use request-scoped channels `wm:omni:<requestId>`
 *    (req. 44) — same mechanism, routed by request id rather than broadcast.
 *  - Heartbeats are NEVER published (req. 46) — they stay per-connection.
 *
 * Feature flag: REDIS_FANOUT=on|off (default off). When off, no subscriber
 * connection is ever created and publishEvent() is a no-op.
 */

export const WM_TELEMETRY_CHANNEL = 'wm:telemetry';
export const WM_OMNI_PREFIX = 'wm:omni:';

export function omniChannel(requestId: string): string {
  return `${WM_OMNI_PREFIX}${requestId}`;
}

/** Row shape mirrored from world_model_events (snake_case as stored). */
export interface WorldModelEventPayload {
  id: string;
  project_id: string | null;
  event_type: string;
  commit_sha: string | null;
  payload: unknown;
  occurred_at: string;
}

export type TelemetryHandler = (row: WorldModelEventPayload) => void;
export type OmniHandler = (frame: { event: string; data: unknown }) => void;

export type FanoutStatus = 'off' | 'pubsub' | 'poll_only' | 'down';

let publisher: Redis | null = null;
let subscriber: Redis | null = null;
let status: FanoutStatus = 'off';
let errorLogged = false;

const telemetryHandlers = new Set<TelemetryHandler>();
const omniHandlers = new Map<string, Set<OmniHandler>>();
const omniChannels = new Set<string>();

export function isFanoutEnabled(): boolean {
  return process.env.REDIS_FANOUT === 'on';
}

export function getFanoutStatus(): FanoutStatus {
  return status;
}

/** Test hook: reset all bus state. */
export function resetEventBusForTests(): void {
  publisher?.disconnect();
  subscriber?.disconnect();
  publisher = null;
  subscriber = null;
  status = 'off';
  errorLogged = false;
  telemetryHandlers.clear();
  omniHandlers.clear();
  omniChannels.clear();
}

type Connector = () => Redis;
let connectorOverride: Connector | null = null;

/** Test hook: inject a fake ioredis-compatible connector. */
export function setEventBusConnectorForTests(fn: Connector | null): void {
  connectorOverride = fn;
}

function connect(): Redis {
  if (connectorOverride) return connectorOverride();
  const cfg = resolveRedisConnectionConfig();
  const opts: RedisOptions = {
    // Pub/sub connections are dedicated (ioredis blocks normal commands on a
    // subscribed connection). enableReadyCheck off + lazyConnect matches the
    // rest of the codebase; reconnects auto-resubscribe channels.
    enableReadyCheck: false,
    lazyConnect: true,
    connectTimeout: 5000,
    maxRetriesPerRequest: 1,
    retryStrategy: (times: number) => (times > 30 ? null : Math.min(times * 500, 5000)),
  };
  if (cfg.mode === 'sentinel') {
    return new Redis({
      ...opts,
      sentinels: cfg.sentinels,
      name: cfg.name,
      role: 'master',
      ...(cfg.password ? { password: cfg.password } : {}),
      ...(cfg.sentinelPassword ? { sentinelPassword: cfg.sentinelPassword } : {}),
    } as RedisOptions);
  }
  if (cfg.url) return new Redis(cfg.url, opts);
  return new Redis({
    ...opts,
    host: cfg.host,
    port: cfg.port,
    ...(cfg.password ? { password: cfg.password } : {}),
    ...(cfg.db !== undefined ? { db: cfg.db } : {}),
  } as RedisOptions);
}

function markError(err: unknown): void {
  status = 'poll_only';
  if (!errorLogged) {
    errorLogged = true;
    // NEVER log raw ioredis errors — they can embed credentials.
    logger.error(
      '⚠️ [world-model-event-bus] Redis pub/sub error — falling back to poll-only mode:',
      err instanceof Error ? err.message.replace(/redis:\/\/[^@\s]*@/g, 'redis://***@') : 'unknown'
    );
  }
}

function getPublisher(): Redis | null {
  if (!isFanoutEnabled()) return null;
  if (!publisher) {
    publisher = connect();
    publisher.on('error', markError);
  }
  return publisher;
}

function ensureSubscriber(): Redis | null {
  if (!isFanoutEnabled()) return null;
  if (subscriber) return subscriber;

  const sub = connect();
  sub.on('error', markError);
  sub.on('ready', () => {
    status = 'pubsub';
    errorLogged = false;
  });
  sub.on('close', () => {
    if (status === 'pubsub') status = 'poll_only';
  });
  sub.on('message', (channel: string, message: string) => {
    try {
      if (channel === WM_TELEMETRY_CHANNEL) {
        const row = JSON.parse(message) as WorldModelEventPayload;
        for (const h of telemetryHandlers) h(row);
        return;
      }
      if (channel.startsWith(WM_OMNI_PREFIX)) {
        const requestId = channel.slice(WM_OMNI_PREFIX.length);
        const handlers = omniHandlers.get(requestId);
        if (!handlers) return;
        const frame = JSON.parse(message) as { event: string; data: unknown };
        for (const h of handlers) h(frame);
      }
    } catch {
      /* malformed frame — drop; poll path remains canonical backstop */
    }
  });

  subscriber = sub;
  return sub;
}

/**
 * Publish a committed world_model_events row to all replicas.
 * Fire-and-forget: NEVER awaited by callers, NEVER throws.
 */
export function publishEvent(row: {
  id: string;
  project_id?: string | null;
  projectId?: string | null;
  event_type?: string;
  eventType?: string;
  commit_sha?: string | null;
  commitSha?: string | null;
  payload?: unknown;
  occurred_at?: Date | string;
  occurredAt?: Date | string;
}): void {
  if (!isFanoutEnabled()) return;
  const pub = getPublisher();
  if (!pub) return;

  const payload: WorldModelEventPayload = {
    id: row.id,
    project_id: row.project_id ?? row.projectId ?? null,
    event_type: row.event_type ?? row.eventType ?? 'unknown',
    commit_sha: row.commit_sha ?? row.commitSha ?? null,
    payload: row.payload ?? {},
    occurred_at:
      row.occurred_at instanceof Date
        ? row.occurred_at.toISOString()
        : (row.occurred_at ?? row.occurredAt ?? new Date().toISOString()) as string,
  };

  void pub
    .publish(WM_TELEMETRY_CHANNEL, JSON.stringify(payload))
    .catch(markError);
}

/**
 * Publish an omni-command trace/result frame on the request-scoped channel.
 * Fire-and-forget; no-op when REDIS_FANOUT is off.
 */
export function publishOmniFrame(requestId: string, event: string, data: unknown): void {
  if (!isFanoutEnabled() || !requestId) return;
  const pub = getPublisher();
  if (!pub) return;
  void pub
    .publish(omniChannel(requestId), JSON.stringify({ event, data }))
    .catch(markError);
}

/**
 * Register a local SSE handler for canonical telemetry rows.
 * Returns an unsubscribe function. Lazily creates the shared subscriber
 * connection on first registration.
 */
export function subscribeTelemetry(handler: TelemetryHandler): () => void {
  if (!isFanoutEnabled()) return () => undefined;
  telemetryHandlers.add(handler);
  const sub = ensureSubscriber();
  if (sub) {
    void sub.subscribe(WM_TELEMETRY_CHANNEL).catch(markError);
  }
  return () => {
    telemetryHandlers.delete(handler);
  };
}

/**
 * Register a local handler for omni-command frames on `wm:omni:<requestId>`.
 * The channel is subscribed lazily and unsubscribed when the last handler
 * for that request id detaches.
 */
export function subscribeOmni(requestId: string, handler: OmniHandler): () => void {
  if (!isFanoutEnabled() || !requestId) return () => undefined;

  let set = omniHandlers.get(requestId);
  if (!set) {
    set = new Set();
    omniHandlers.set(requestId, set);
  }
  set.add(handler);

  const channel = omniChannel(requestId);
  const sub = ensureSubscriber();
  if (sub && !omniChannels.has(channel)) {
    omniChannels.add(channel);
    void sub.subscribe(channel).catch(markError);
  }

  return () => {
    const handlers = omniHandlers.get(requestId);
    if (!handlers) return;
    handlers.delete(handler);
    if (handlers.size === 0) {
      omniHandlers.delete(requestId);
      omniChannels.delete(channel);
      if (subscriber) {
        void subscriber.unsubscribe(channel).catch(() => undefined);
      }
    }
  };
}

/**
 * In-process domain hook for GitHub webhook signals (decouples World Model
 * ingestion from downstream consumers such as Marketing Intelligence).
 */
export type WebhookSignalHandler = (payload: unknown, projectId: string) => Promise<void> | void;

const webhookSignalHandlers = new Set<WebhookSignalHandler>();

export function registerWebhookSignalHandler(handler: WebhookSignalHandler): () => void {
  webhookSignalHandlers.add(handler);
  return () => {
    webhookSignalHandlers.delete(handler);
  };
}

export function emitWebhookSignal(payload: unknown, projectId: string): void {
  for (const handler of webhookSignalHandlers) {
    Promise.resolve(handler(payload, projectId)).catch((err) => {
      logger.warn('Webhook signal handler failed (non-blocking)', {
        projectId,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }
}
