/** @vitest-environment node */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// Small bounds so drop/retry paths are reachable in a few operations.
// vi.hoisted runs before module imports → app-config sees these values.
vi.hoisted(() => {
  process.env.INGEST_QUEUE_MAX = "3";
  process.env.INGEST_RETRY_MAX = "4";
  process.env.INGEST_BATCH_SIZE = "2";
});

// Bull/Redis is DOWN for every test in this file — the queue must drain
// directly to the (mocked) DB writers (R35).
vi.mock("bull", () => ({
  default: class MockBull {
    isReady() {
      return Promise.reject(new Error("redis down"));
    }
    add() {
      return Promise.reject(new Error("redis down"));
    }
    process() {}
    on() {}
    getJobCounts() {
      return Promise.resolve({});
    }
  },
}));

const ingestRuntimeEventsMock = vi.fn();
const ingestBuildAttestationMock = vi.fn();

vi.mock("../runtime-event.service", () => ({
  ingestRuntimeEvents: (...args: unknown[]) => ingestRuntimeEventsMock(...args),
}));

vi.mock("../build-attestation.service", () => ({
  ingestBuildAttestation: (...args: unknown[]) => ingestBuildAttestationMock(...args),
}));

import { evidenceIngestQueue } from "../evidence-ingest-queue";
import { logger } from "../../../logging";
import { registry, resetMetrics } from "../../../metrics/registry";

function runtimeJob(i: number) {
  return {
    kind: "runtime-events" as const,
    payload: {
      events: [
        {
          eventId: `queue-test-event-${i}-abcdefgh`,
          sourceSystem: "nomad",
          eventType: "alloc-placed",
          metadata: {},
        },
      ],
    },
    enqueuedAt: Date.now(),
  };
}

describe("evidenceIngestQueue", () => {
  beforeEach(async () => {
    evidenceIngestQueue.resetForTests();
    ingestRuntimeEventsMock.mockReset().mockResolvedValue({ ingested: 1, evidenceIds: [], eventIds: [] });
    ingestBuildAttestationMock.mockReset().mockResolvedValue({});
    await resetMetrics();
  });

  afterEach(() => {
    evidenceIngestQueue.resetForTests();
    vi.useRealTimers();
  });

  it("enqueue is synchronous O(1) and returns true", () => {
    const ok = evidenceIngestQueue.enqueue(runtimeJob(1));
    expect(ok).toBe(true);
    expect(evidenceIngestQueue.depths().memory).toBe(1);
  });

  it("drops oldest when the memory buffer is full (R34 bounded)", async () => {
    for (let i = 0; i < 6; i++) {
      expect(evidenceIngestQueue.enqueue(runtimeJob(i))).toBe(true);
    }
    // INGEST_QUEUE_MAX=3 → 3 jobs dropped as queue_full
    expect(evidenceIngestQueue.depths().memory).toBe(3);
    const text = await registry.metrics();
    expect(text).toContain('runtime_observability_ingest_dropped_total{reason="queue_full"} 3');
    expect(text).toContain('runtime_observability_ingest_queue_depth{queue="memory"} 3');
  });

  it("drains directly to the DB writer when Redis/Bull is down (R35)", async () => {
    evidenceIngestQueue.enqueue(runtimeJob(1));
    evidenceIngestQueue.enqueue(runtimeJob(2));
    await evidenceIngestQueue.drainNow();
    expect(ingestRuntimeEventsMock).toHaveBeenCalledTimes(2);
    expect(evidenceIngestQueue.depths().memory).toBe(0);
  });

  it("batches at INGEST_BATCH_SIZE per drain", async () => {
    // INGEST_QUEUE_MAX=3 caps the buffer, so enqueue exactly 3.
    for (let i = 0; i < 3; i++) evidenceIngestQueue.enqueue(runtimeJob(i));
    await evidenceIngestQueue.drainNow();
    // batch size 2 → only 2 processed this tick
    expect(ingestRuntimeEventsMock).toHaveBeenCalledTimes(2);
    expect(evidenceIngestQueue.depths().memory).toBe(1);
    await evidenceIngestQueue.drainNow();
    expect(ingestRuntimeEventsMock).toHaveBeenCalledTimes(3);
    expect(evidenceIngestQueue.depths().memory).toBe(0);
  });

  it("moves failed jobs to the bounded retry buffer on DB-down (R36)", async () => {
    ingestRuntimeEventsMock.mockRejectedValue(new Error("db down"));
    evidenceIngestQueue.enqueue(runtimeJob(1));
    await evidenceIngestQueue.drainNow();
    expect(evidenceIngestQueue.depths().retry).toBe(1);
    const text = await registry.metrics();
    expect(text).toContain('runtime_observability_ingest_failures_total{stage="db_write"} 1');
  });

  it("drops jobs after MAX_DIRECT_ATTEMPTS and counts db_unavailable drops", async () => {
    ingestRuntimeEventsMock.mockRejectedValue(new Error("db down"));
    evidenceIngestQueue.enqueue(runtimeJob(1));
    // attempt 1 → retry buffer; attempts 2,3 → retry; attempt 3 hits MAX → dropped
    for (let i = 0; i < 3; i++) {
      await evidenceIngestQueue.drainNow();
    }
    expect(evidenceIngestQueue.depths().retry).toBe(0);
    const text = await registry.metrics();
    expect(text).toContain('runtime_observability_ingest_dropped_total{reason="db_unavailable"}');
  });

  it("returns true for every enqueue under sustained load (202 path never blocks)", () => {
    const results: boolean[] = [];
    for (let i = 0; i < 50; i++) {
      results.push(evidenceIngestQueue.enqueue(runtimeJob(i)));
    }
    expect(results.every(Boolean)).toBe(true);
    expect(evidenceIngestQueue.depths().memory).toBe(3); // bounded
  });

  it("routes build-attestation jobs to the attestation writer", async () => {
    evidenceIngestQueue.enqueue({
      kind: "build-attestation",
      payload: { repository: "o/r", commitSha: "a".repeat(40) },
      enqueuedAt: Date.now(),
    });
    await evidenceIngestQueue.drainNow();
    expect(ingestBuildAttestationMock).toHaveBeenCalledTimes(1);
    expect(ingestRuntimeEventsMock).not.toHaveBeenCalled();
  });

  it("emits structured evidence.ingest logs with correlation id (R42)", async () => {
    const infoSpy = vi.spyOn(logger, "info");
    const warnSpy = vi.spyOn(logger, "warn");
    evidenceIngestQueue.enqueue(runtimeJob(9), { correlationId: "req-corr-1" });
    expect(infoSpy).toHaveBeenCalledWith(
      "evidence.ingest",
      expect.objectContaining({
        event: "evidence.ingest",
        status: "accepted",
        correlationId: "req-corr-1",
      })
    );

    // Force a drop → warn log carries correlation id on the reject path.
    for (let i = 0; i < 3; i++) evidenceIngestQueue.enqueue(runtimeJob(i));
    warnSpy.mockClear();
    evidenceIngestQueue.enqueue(runtimeJob(99), { correlationId: "req-corr-2" });
    expect(warnSpy).toHaveBeenCalledWith(
      "evidence.ingest",
      expect.objectContaining({
        event: "evidence.ingest",
        status: "dropped",
        reason: "queue_full",
        correlationId: "req-corr-2",
      })
    );
    infoSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("ages source_stale_seconds when no events arrive (R18, fake timers)", async () => {
    vi.useFakeTimers();
    // Seed last-seen via a nomad event enqueue, then let it go stale.
    evidenceIngestQueue.enqueue(runtimeJob(1));
    evidenceIngestQueue.start();
    await vi.advanceTimersByTimeAsync(16_000);
    const text = await registry.metrics();
    expect(text).toMatch(/runtime_observability_source_stale_seconds\{source="nomad"\} 1[0-9]/);
  });
});
