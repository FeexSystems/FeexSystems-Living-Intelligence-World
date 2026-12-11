/** @vitest-environment node */
import { describe, it, expect, beforeEach } from "vitest";
import {
  computeEventId,
  normalizeCircuitTransition,
  normalizeProviderFailover,
  normalizeSandboxEvent,
  runtimeEventSchema,
  runtimeEventsBatchSchema,
  RUNTIME_EVENT_TYPES,
} from "../runtime-event.service";
import type { CircuitTransition } from "../../../../ai/providers/circuit-breaker";

const VALID_NOMAD_EVENT = {
  eventId: "nomad-alloc-placed-abc12345",
  sourceSystem: "nomad",
  eventType: "alloc-placed",
  occurredAt: new Date().toISOString(),
  sourceRef: "feex-core",
  metadata: { jobId: "feex-core", datacenter: "dc1" },
};

describe("runtimeEventSchema", () => {
  it("accepts a valid nomad event", () => {
    const parsed = runtimeEventSchema.safeParse(VALID_NOMAD_EVENT);
    expect(parsed.success).toBe(true);
  });

  it("accepts every allowlisted eventType per sourceSystem", () => {
    for (const [sourceSystem, types] of Object.entries(RUNTIME_EVENT_TYPES)) {
      for (const eventType of types) {
        const ev = {
          eventId: `evt-${sourceSystem}-${eventType}`.slice(0, 60),
          sourceSystem,
          eventType,
          metadata: {},
        };
        const parsed = runtimeEventSchema.safeParse(ev);
        expect(parsed.success, `${sourceSystem}/${eventType}`).toBe(true);
      }
    }
  });

  it("rejects an unknown eventType for a known sourceSystem", () => {
    const parsed = runtimeEventSchema.safeParse({
      ...VALID_NOMAD_EVENT,
      eventType: "not-a-real-event",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects an unknown sourceSystem", () => {
    const parsed = runtimeEventSchema.safeParse({
      ...VALID_NOMAD_EVENT,
      sourceSystem: "kubernetes",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a malformed commitSha", () => {
    const parsed = runtimeEventSchema.safeParse({
      ...VALID_NOMAD_EVENT,
      commitSha: "not-a-sha!!",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects an eventId shorter than 8 chars", () => {
    const parsed = runtimeEventSchema.safeParse({ ...VALID_NOMAD_EVENT, eventId: "short" });
    expect(parsed.success).toBe(false);
  });
});

describe("runtimeEventsBatchSchema", () => {
  it("accepts a batch of up to 100 events", () => {
    const events = Array.from({ length: 3 }, (_, i) => ({
      ...VALID_NOMAD_EVENT,
      eventId: `batch-event-${i}-abcdefgh`,
    }));
    expect(runtimeEventsBatchSchema.safeParse({ events }).success).toBe(true);
  });

  it("rejects an oversized batch (>100)", () => {
    const events = Array.from({ length: 101 }, (_, i) => ({
      ...VALID_NOMAD_EVENT,
      eventId: `batch-event-${i}-abcdefgh`.slice(0, 60),
    }));
    expect(runtimeEventsBatchSchema.safeParse({ events }).success).toBe(false);
  });

  it("rejects an empty batch", () => {
    expect(runtimeEventsBatchSchema.safeParse({ events: [] }).success).toBe(false);
  });
});

describe("computeEventId", () => {
  it("is deterministic for identical inputs", () => {
    const a = computeEventId("nomad", "alloc-placed", "ref1", { x: 1, y: [2, 3] });
    const b = computeEventId("nomad", "alloc-placed", "ref1", { y: [2, 3], x: 1 });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });

  it("differs when metadata/status transition differs", () => {
    const a = computeEventId("nomad", "alloc-terminal", "ref1", { status: "complete" });
    const b = computeEventId("nomad", "alloc-terminal", "ref1", { status: "failed" });
    expect(a).not.toBe(b);
  });
});

describe("normalizers", () => {
  it("normalizeCircuitTransition produces a schema-valid event", () => {
    const t: CircuitTransition = {
      provider: "gpustack",
      fromState: "closed",
      toState: "open",
      failureCount: 3,
      threshold: 3,
      cooldownMs: 30_000,
      correlationId: "corr-1",
    };
    const ev = normalizeCircuitTransition(t);
    expect(runtimeEventSchema.safeParse(ev).success).toBe(true);
    expect(ev.sourceSystem).toBe("circuit-breaker");
    expect(ev.eventType).toBe("circuit-transition");
    expect(ev.correlationId).toBe("corr-1");
    expect(ev.sourceRef).toBe("gpustack");
  });

  it("normalizeProviderFailover produces a schema-valid event", () => {
    const ev = normalizeProviderFailover({
      preferredProvider: "gemini",
      servedBy: "gpustack",
      attemptedProviders: ["gemini", "gpustack"],
      correlationId: "corr-2",
    });
    expect(runtimeEventSchema.safeParse(ev).success).toBe(true);
    expect(ev.eventType).toBe("provider-failover");
    expect(ev.metadata).toMatchObject({ preferredProvider: "gemini", provider: "gpustack" });
  });

  it("normalizeSandboxEvent maps lifecycle names to allowlisted types", () => {
    for (const [event, expected] of [
      ["created", "sandbox-created"],
      ["destroyed", "sandbox-destroyed"],
      ["failed", "sandbox-failed"],
      ["alloc", "sandbox-alloc"],
      ["free", "sandbox-free"],
    ] as const) {
      const ev = normalizeSandboxEvent({ event, sandboxId: "vm-1", jobKind: "code-exec" });
      expect(ev.eventType).toBe(expected);
      expect(runtimeEventSchema.safeParse(ev).success).toBe(true);
    }
  });
});
