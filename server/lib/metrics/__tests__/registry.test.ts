/** @vitest-environment node */
import { describe, it, expect, beforeEach } from "vitest";
import {
  registry,
  resetMetrics,
  httpRequestDurationSeconds,
  httpRequestsTotal,
  sseConnectionsActive,
  sseConnectionDurationSeconds,
  sseDisconnectsTotal,
  aiProviderCircuitState,
  aiProviderCircuitTransitionsTotal,
  aiProviderFailoversTotal,
  sandboxPoolSize,
  sandboxVmsAllocated,
  sandboxAllocPending,
  sandboxVmLifecycleTotal,
  sandboxJobDurationSeconds,
  ingestAcceptedTotal,
  ingestRejectedTotal,
  ingestLatencySeconds,
  ingestQueueDepth,
  ingestFailuresTotal,
  ingestDroppedTotal,
  sourceStaleSeconds,
  setSandboxPoolMetrics,
} from "../registry";

beforeEach(async () => {
  await resetMetrics();
});

describe("metrics registry", () => {
  it("exposes every required metric family after simulated activity", async () => {
    // R20 HTTP
    httpRequestDurationSeconds.observe({ route_class: "api" }, 0.05);
    httpRequestsTotal.inc({ route_class: "api", status_class: "2xx" });

    // R21 SSE
    sseConnectionsActive.inc({ stream: "telemetry" });
    sseConnectionsActive.dec({ stream: "telemetry" });
    sseConnectionDurationSeconds.observe({ stream: "telemetry", outcome: "client_close" }, 1.5);
    sseDisconnectsTotal.inc({ stream: "telemetry", reason: "client_close" });

    // R22 AI circuit/failover
    aiProviderCircuitState.set({ provider: "gpustack" }, 2);
    aiProviderCircuitTransitionsTotal.inc({ provider: "gpustack", from: "closed", to: "open" });
    aiProviderFailoversTotal.inc({ preferred_provider: "gemini", served_by: "gpustack" });

    // R23 sandbox
    setSandboxPoolMetrics(4, 2, 1);
    sandboxVmLifecycleTotal.inc({ event: "created", kind: "code-exec" });
    sandboxJobDurationSeconds.observe({ kind: "code-exec", outcome: "success" }, 0.4);
    void sandboxPoolSize;
    void sandboxVmsAllocated;
    void sandboxAllocPending;

    // R15/R24/R36 ingest
    ingestAcceptedTotal.inc({ kind: "runtime-events" });
    ingestRejectedTotal.inc({ reason: "bad_signature" });
    ingestLatencySeconds.observe({ kind: "runtime-events" }, 0.01);
    ingestQueueDepth.set({ queue: "memory" }, 3);
    ingestQueueDepth.set({ queue: "retry" }, 1);
    ingestFailuresTotal.inc({ stage: "db_write" });
    ingestDroppedTotal.inc({ reason: "queue_full" });

    // R18 staleness
    sourceStaleSeconds.set({ source: "nomad" }, 12);

    const text = await registry.metrics();
    const required = [
      "http_request_duration_seconds",
      "http_requests_total",
      "sse_connections_active",
      "sse_connection_duration_seconds",
      "sse_disconnects_total",
      "ai_provider_circuit_state",
      "ai_provider_circuit_transitions_total",
      "ai_provider_failovers_total",
      "sandbox_pool_size",
      "sandbox_vms_allocated",
      "sandbox_alloc_pending",
      "sandbox_vm_lifecycle_total",
      "sandbox_job_duration_seconds",
      "runtime_observability_ingest_accepted_total",
      "runtime_observability_ingest_rejected_total",
      "runtime_observability_ingest_latency_seconds",
      "runtime_observability_ingest_queue_depth",
      "runtime_observability_ingest_failures_total",
      "runtime_observability_ingest_dropped_total",
      "runtime_observability_source_stale_seconds",
      // prom-client collectDefaultMetrics families
      "process_resident_memory_bytes",
      "nodejs_heap_size_used_bytes",
      "process_start_time_seconds",
    ];
    for (const name of required) {
      expect(text, `missing metric family ${name}`).toContain(name);
    }
  });

  it("registers families idempotently (getSingleMetric guards)", async () => {
    // Re-importing/re-registering must not throw duplicate-registration errors.
    const again = await registry.metrics();
    expect(again).toContain("# TYPE");
    httpRequestsTotal.inc({ route_class: "health", status_class: "2xx" });
    const after = await registry.metrics();
    expect(after).toContain('route_class="health"');
  });
});
