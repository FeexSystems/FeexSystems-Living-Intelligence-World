/**
 * Runtime Observability — Prometheus metrics registry (R19–R27, R33).
 *
 * Single typed wrapper around a prom-client `Registry`. All metric families
 * required by the runtime-observability spec are created here so route
 * handlers, middleware, emitters, and the ingest queue never touch prom-client
 * directly.
 *
 * Cardinality cap (~120 series):
 *  - HTTP metrics label `route_class` with a 5-value enum derived from the
 *    path PREFIX — never the raw path/URL.
 *  - Provider labels are validated against the known LlmProviderId set and
 *    collapse to "other".
 *  - Sandbox/job/alloc IDs are never labels (they live in evidence rows).
 *  - SSE `stream` ∈ {telemetry, omni-command}; ingest `kind`/`reason`/`stage`/
 *    `queue`/`source` labels are closed enums.
 *
 * `register.getSingleMetric()` is used for every family so HMR/test reloads
 * never throw on duplicate registration; tests call `resetMetrics()` after
 * `registry.register.clear()`.
 */

import {
  Registry,
  Counter,
  Gauge,
  Histogram,
  collectDefaultMetrics,
  type CounterConfiguration,
  type GaugeConfiguration,
  type HistogramConfiguration,
} from "prom-client";

export const registry = new Registry();

collectDefaultMetrics({ register: registry });

const HTTP_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
const DURATION_BUCKETS = [0.01, 0.05, 0.1, 0.5, 1, 5, 15, 60, 300];

function counter<T extends string>(config: CounterConfiguration<T>) {
  const existing = registry.getSingleMetric(config.name);
  if (existing) return existing as Counter<T>;
  return new Counter<T>({ registers: [registry], ...config });
}

function gauge<T extends string>(config: GaugeConfiguration<T>) {
  const existing = registry.getSingleMetric(config.name);
  if (existing) return existing as Gauge<T>;
  return new Gauge<T>({ registers: [registry], ...config });
}

function histogram<T extends string>(config: HistogramConfiguration<T>) {
  const existing = registry.getSingleMetric(config.name);
  if (existing) return existing as Histogram<T>;
  return new Histogram<T>({ registers: [registry], ...config });
}

// ── R20: HTTP request metrics ────────────────────────────────────────────────

export const httpRequestDurationSeconds = histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request latency by route class",
  labelNames: ["route_class"] as const,
  buckets: HTTP_BUCKETS,
});

export const httpRequestsTotal = counter({
  name: "http_requests_total",
  help: "HTTP requests by route class and status class",
  labelNames: ["route_class", "status_class"] as const,
});

export type RouteClass = "api" | "health" | "metrics" | "static" | "other";

/**
 * Collapse a request path to a bounded route class. Never returns the raw
 * path — cardinality cap (R33 / design §7.4).
 */
export function classifyRoute(path: string): RouteClass {
  const p = path.split("?")[0] ?? path;
  if (p === "/metrics") return "metrics";
  if (p.startsWith("/health")) return "health";
  if (p.startsWith("/api/")) return "api";
  // Static assets: Vite-emitted bundles, images, uploads, SPA fallback files.
  if (/\.[a-zA-Z0-9]{1,8}$/.test(p) || p.startsWith("/assets/") || p.startsWith("/uploads/")) {
    return "static";
  }
  return "other";
}

// ── R21: SSE stream health ───────────────────────────────────────────────────

export type SseStreamName = "telemetry" | "omni-command";
export type SseOutcome = "client_close" | "server_close" | "error";

export const sseConnectionsActive = gauge({
  name: "sse_connections_active",
  help: "Currently open SSE connections",
  labelNames: ["stream"] as const,
});

export const sseConnectionDurationSeconds = histogram({
  name: "sse_connection_duration_seconds",
  help: "SSE connection lifetime by stream and outcome",
  labelNames: ["stream", "outcome"] as const,
  buckets: DURATION_BUCKETS,
});

export const sseDisconnectsTotal = counter({
  name: "sse_disconnects_total",
  help: "SSE disconnects/errors by stream and reason",
  labelNames: ["stream", "reason"] as const,
});

// ── R22: AI provider circuit breaker / failover ──────────────────────────────

const KNOWN_PROVIDERS = new Set(["gemini", "openai", "gpustack", "local", "none"]);

/** Bounded provider label — unknown ids collapse to "other" (R33). */
export function providerLabel(provider: string): string {
  const p = provider.toLowerCase();
  return KNOWN_PROVIDERS.has(p) ? p : "other";
}

/** CircuitState → numeric gauge value (0=closed, 1=half-open, 2=open). */
export function circuitStateValue(state: "closed" | "open" | "half-open"): number {
  return state === "closed" ? 0 : state === "half-open" ? 1 : 2;
}

export const aiProviderCircuitState = gauge({
  name: "ai_provider_circuit_state",
  help: "AI provider circuit breaker state (0=closed, 1=half-open, 2=open)",
  labelNames: ["provider"] as const,
});

export const aiProviderCircuitTransitionsTotal = counter({
  name: "ai_provider_circuit_transitions_total",
  help: "AI provider circuit breaker state transitions",
  labelNames: ["provider", "from", "to"] as const,
});

export const aiProviderFailoversTotal = counter({
  name: "ai_provider_failovers_total",
  help: "AI provider failovers by preferred and serving provider",
  labelNames: ["preferred_provider", "served_by"] as const,
});

// ── R23: Firecracker sandbox pool ────────────────────────────────────────────

export const sandboxPoolSize = gauge({
  name: "sandbox_pool_size",
  help: "Configured sandbox concurrency slots",
});

export const sandboxVmsAllocated = gauge({
  name: "sandbox_vms_allocated",
  help: "Sandbox VMs currently allocated",
});

export const sandboxAllocPending = gauge({
  name: "sandbox_alloc_pending",
  help: "Sandbox allocations waiting for a slot",
});

export const sandboxVmLifecycleTotal = counter({
  name: "sandbox_vm_lifecycle_total",
  help: "Sandbox VM lifecycle events by kind and outcome",
  labelNames: ["event", "kind"] as const,
});

export const sandboxJobDurationSeconds = histogram({
  name: "sandbox_job_duration_seconds",
  help: "Sandbox job wall-clock duration by kind and outcome",
  labelNames: ["kind", "outcome"] as const,
  buckets: DURATION_BUCKETS,
});

// ── R15/R24/R36: evidence ingest metrics ─────────────────────────────────────

export type IngestKind = "build-attestation" | "runtime-events";
export type IngestRejectReason =
  | "bad_signature"
  | "not_configured"
  | "invalid_schema"
  | "payload_too_large"
  | "rate_limited";
export type IngestQueueName = "memory" | "bull" | "retry";
export type IngestFailureStage = "enqueue" | "drain" | "db_write" | "queue_full";
export type IngestDropReason = "queue_full" | "db_unavailable" | "malformed";

export const ingestAcceptedTotal = counter({
  name: "runtime_observability_ingest_accepted_total",
  help: "Evidence ingest jobs accepted",
  labelNames: ["kind"] as const,
});

export const ingestRejectedTotal = counter({
  name: "runtime_observability_ingest_rejected_total",
  help: "Evidence ingest requests rejected",
  labelNames: ["reason"] as const,
});

export const ingestLatencySeconds = histogram({
  name: "runtime_observability_ingest_latency_seconds",
  help: "Evidence ingest end-to-end latency",
  labelNames: ["kind"] as const,
  buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5],
});

export const ingestQueueDepth = gauge({
  name: "runtime_observability_ingest_queue_depth",
  help: "Evidence ingest queue depth",
  labelNames: ["queue"] as const,
});

export const ingestFailuresTotal = counter({
  name: "runtime_observability_ingest_failures_total",
  help: "Evidence ingest failures by stage",
  labelNames: ["stage"] as const,
});

export const ingestDroppedTotal = counter({
  name: "runtime_observability_ingest_dropped_total",
  help: "Evidence ingest jobs dropped (bounded buffers)",
  labelNames: ["reason"] as const,
});

// ── R18: source staleness ────────────────────────────────────────────────────

export type ObservabilitySource = "nomad" | "circuit-breaker" | "sandbox";

export const sourceStaleSeconds = gauge({
  name: "runtime_observability_source_stale_seconds",
  help: "Seconds since each runtime evidence source last produced an event",
  labelNames: ["source"] as const,
});

// ── Sandbox pool gauges updater (kept here so emitters stay provider-neutral)

export function setSandboxPoolMetrics(poolSize: number, allocated: number, pending: number): void {
  sandboxPoolSize.set(poolSize);
  sandboxVmsAllocated.set(allocated);
  sandboxAllocPending.set(pending);
}

/** Test hook: clear all metrics state between suites. */
export async function resetMetrics(): Promise<void> {
  registry.resetMetrics();
}
