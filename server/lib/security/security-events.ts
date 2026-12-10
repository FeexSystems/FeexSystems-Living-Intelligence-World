/**
 * Security Event Emission — REQ-SEC-064/065/066 (design §8).
 *
 * Single fan-out point for security-relevant signals across the stack:
 * structured log line → audit-log entry → fire-and-forget WorldModelEvent
 * row (`event_type = 'security'`) picked up by the canonical telemetry SSE
 * stream so the Sovereign HUD can surface live denies.
 *
 * Contract (mirrors audit-log.service.ts): NEVER throws. A failing sink is
 * logged and swallowed — security telemetry must not break request handling.
 * `detail` is scrubbed through the Sentry redaction pass before emit so no
 * secret material can leak into logs, audit rows, or telemetry payloads.
 */

import { logger } from '../logging';
import { scrubSensitive } from '../logging/sentry';
import { writeAuditLog } from '../services/audit-log.service';
import { prisma } from '../database';
import { publishEvent } from '../world-model/world-model-event-bus';
import { randomUUID } from 'node:crypto';

export type SecurityEventType =
  | 'auth.failure'
  | 'ratelimit.trip'
  | 'ratelimit.store.degraded'
  | 'egress.denied'
  | 'webhook.signature_rejected'
  | 'secret.access_anomaly'
  | 'sandbox.kill'
  | 'sandbox.teardown.leak'
  | 'sandbox.quota.exceeded'
  | 'edge.auth.rejected'
  | 'ai.budget.exceeded'
  | 'provider.auth_failure';

export interface SecurityEvent {
  type: SecurityEventType;
  sourceIp?: string;
  /** Authenticated user id, tenant id, or other principal identifier. */
  identity?: string;
  /** Resource the event concerns (route path, provider name, job kind…). */
  resource?: string;
  jobId?: string;
  requestId?: string;
  /** Free-form context — redacted before emit. Never put secrets here. */
  detail?: Record<string, unknown>;
}

/** Emitted event after redaction + timestamping (what sinks receive). */
export interface EmittedSecurityEvent extends SecurityEvent {
  timestamp: string;
  eventId: string;
}

// ── Test/observability hooks ────────────────────────────────────────────────

const MAX_RETAINED = 200;
const retained: EmittedSecurityEvent[] = [];
const counts = new Map<SecurityEventType, number>();

/** Recent emitted events (newest last). Intended for tests + diagnostics. */
export function getRecentSecurityEvents(): readonly EmittedSecurityEvent[] {
  return retained;
}

/** Per-type emission counts since process start. */
export function getSecurityEventCounts(): Record<string, number> {
  return Object.fromEntries(counts);
}

// ── Sink configuration ──────────────────────────────────────────────────────

/**
 * SECURITY_EVENT_SINK controls which fan-out targets are active:
 * comma-separated subset of `log,audit,telemetry`. Default: all three.
 * Unknown values are ignored; an empty effective set disables fan-out
 * entirely (events are still retained in-memory for diagnostics).
 */
function activeSinks(): Set<'log' | 'audit' | 'telemetry'> {
  const raw = (process.env.SECURITY_EVENT_SINK || 'log,audit,telemetry').toLowerCase();
  const wanted = new Set(raw.split(',').map((s) => s.trim()));
  const sinks = new Set<'log' | 'audit' | 'telemetry'>();
  if (wanted.has('log')) sinks.add('log');
  if (wanted.has('audit')) sinks.add('audit');
  if (wanted.has('telemetry') || wanted.has('worldmodel') || wanted.has('sse')) sinks.add('telemetry');
  if (wanted.has('all') || wanted.has('both')) {
    sinks.add('log');
    sinks.add('audit');
    sinks.add('telemetry');
  }
  return sinks;
}

// ── Emit ────────────────────────────────────────────────────────────────────

/**
 * Emit a security event. Synchronous, never throws, never blocks the caller
 * on I/O (audit + telemetry fan-out are fire-and-forget).
 */
export function emitSecurityEvent(event: SecurityEvent): EmittedSecurityEvent {
  const emitted: EmittedSecurityEvent = {
    ...event,
    detail: event.detail ? (scrubSensitive(event.detail) as Record<string, unknown>) : undefined,
    timestamp: new Date().toISOString(),
    eventId: `sev_${randomUUID()}`,
  };

  try {
    retained.push(emitted);
    if (retained.length > MAX_RETAINED) retained.splice(0, retained.length - MAX_RETAINED);
    counts.set(event.type, (counts.get(event.type) ?? 0) + 1);
  } catch {
    /* retention is best-effort */
  }

  const sinks = activeSinks();

  if (sinks.has('log')) {
    try {
      logger.warn('security_event', {
        securityEvent: emitted,
        event_type: emitted.type,
      });
    } catch {
      /* logging must never break the caller */
    }
  }

  if (sinks.has('audit')) {
    void writeAuditLog({
      tenantId: emitted.identity ?? 'system',
      actorId: emitted.identity,
      resourceType: 'security_event',
      resourceId: `${emitted.type}:${emitted.eventId}`,
      action: emitted.type,
      metadata: {
        eventId: emitted.eventId,
        sourceIp: emitted.sourceIp,
        resource: emitted.resource,
        jobId: emitted.jobId,
        requestId: emitted.requestId,
        detail: emitted.detail,
      },
      ipAddress: emitted.sourceIp,
    }).catch(() => undefined);
  }

  if (sinks.has('telemetry')) {
    // Persist a WorldModelEvent ledger row; the canonical telemetry SSE stream
    // polls world_model_events and will surface it with kind "security".
    void (async () => {
      try {
        const securityPayload = {
          kind: 'security',
          securityEventType: emitted.type,
          sourceIp: emitted.sourceIp,
          identity: emitted.identity,
          resource: emitted.resource,
          jobId: emitted.jobId,
          requestId: emitted.requestId,
          detail: emitted.detail,
          timestamp: emitted.timestamp,
        };
        await prisma.$executeRawUnsafe(
          `INSERT INTO world_model_events(id,project_id,event_type,changed_paths,payload)
           VALUES($1,NULL,'security','[]'::jsonb,$2::jsonb)`,
          emitted.eventId,
          JSON.stringify(securityPayload)
        );
        // Scale-resilience §6.1: publish committed row for SSE fan-out
        // (fire-and-forget; poll path remains the canonical backstop).
        publishEvent({
          id: emitted.eventId,
          event_type: 'security',
          payload: securityPayload,
          occurred_at: emitted.timestamp ?? new Date().toISOString(),
        });
      } catch {
        /* telemetry fan-out is best-effort; the event is already logged+audited */
      }
    })();
  }

  return emitted;
}
