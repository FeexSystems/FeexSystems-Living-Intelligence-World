/** @vitest-environment node */
import { describe, it, expect, beforeEach } from "vitest";
import "../../../../test/prisma-mock";
import { prismaMock } from "../../../../test/prisma-mock";
import { ingestRuntimeEvents } from "../runtime-event.service";
import { computeEventId } from "../runtime-event.service";
import type { RuntimeEventInput } from "../runtime-event.service";

function nomadEvent(overrides: Partial<RuntimeEventInput> = {}): RuntimeEventInput {
  const meta = { jobId: "feex-core", datacenter: "dc1", allocId: "alloc-1" };
  return {
    eventId: computeEventId("nomad", "alloc-placed", "alloc-1", meta),
    sourceSystem: "nomad",
    eventType: "alloc-placed",
    occurredAt: new Date().toISOString(),
    sourceRef: "alloc-1",
    projectHint: "feexsystems/feex-core",
    metadata: meta,
    ...overrides,
  } as RuntimeEventInput;
}

function circuitEvent(overrides: Partial<RuntimeEventInput> = {}): RuntimeEventInput {
  const meta = {
    provider: "gpustack",
    fromState: "closed",
    toState: "open",
    failureCount: 3,
    threshold: 3,
    cooldownMs: 30000,
  };
  return {
    eventId: computeEventId("circuit-breaker", "circuit-transition", "gpustack", meta),
    sourceSystem: "circuit-breaker",
    eventType: "circuit-transition",
    occurredAt: new Date().toISOString(),
    correlationId: "corr-abc",
    sourceRef: "gpustack",
    metadata: meta,
    ...overrides,
  } as RuntimeEventInput;
}

describe("ingestRuntimeEvents", () => {
  beforeEach(async () => {
    await prismaMock.worldModelEvidence.deleteMany({});
    await prismaMock.worldModelEvent.deleteMany({});
    await prismaMock.worldModelProject.deleteMany({});
  });

  it("persists a nomad event as runtime-nomad evidence + WorldModelEvent mirror", async () => {
    const ev = nomadEvent();
    const result = await ingestRuntimeEvents([ev]);
    expect(result.ingested).toBe(1);
    expect(result.evidenceIds[0]).toBe(`rt_${ev.eventId}`);

    const evidence = await prismaMock.worldModelEvidence.findUnique({
      where: { id: `rt_${ev.eventId}` },
    });
    expect(evidence).toBeTruthy();
    expect(evidence!.evidenceType).toBe("runtime-nomad");
    expect(evidence!.projectId).toBe("github:feexsystems/feex-core");
    expect(evidence!.sourceUrl).toMatch(/^nomad:\/\//);
    const meta = evidence!.metadata as Record<string, unknown>;
    expect(meta.sourceSystem).toBe("nomad");
    expect(meta.eventType).toBe("alloc-placed");
    expect(meta.eventId).toBe(ev.eventId);
    expect(meta.correlationId).toBeNull();
    expect(meta.skewFlagged).toBe(false);
    expect(typeof meta.receivedAt).toBe("string");

    const mirror = await prismaMock.worldModelEvent.findUnique({
      where: { id: `wme_${ev.eventId}` },
    });
    expect(mirror).toBeTruthy();
    expect(mirror!.eventType).toBe("alloc-placed");
    expect(mirror!.projectId).toBe("github:feexsystems/feex-core");
  });

  it("persists SHA-less events with null commitSha on the ops project (R13)", async () => {
    const ev = circuitEvent({ commitSha: undefined, projectHint: undefined });
    await ingestRuntimeEvents([ev]);

    const evidence = await prismaMock.worldModelEvidence.findUnique({
      where: { id: `rt_${ev.eventId}` },
    });
    expect(evidence).toBeTruthy();
    // OPS_PROJECT_REPOSITORY default → github:feexsystems/feexsystems
    expect(evidence!.projectId).toBe("github:feexsystems/feexsystems");
    expect(evidence!.evidenceType).toBe("runtime-circuit-breaker");
    expect(evidence!.sourceUrl).toBe("circuit-breaker://provider/gpustack");
    const meta = evidence!.metadata as Record<string, unknown>;
    expect(meta.commitSha).toBeNull();

    const mirror = await prismaMock.worldModelEvent.findUnique({
      where: { id: `wme_${ev.eventId}` },
    });
    expect(mirror!.commitSha).toBeNull();
  });

  it("flags out-of-window occurredAt and uses receipt time for observedAt (R16/R45)", async () => {
    const sixMinutesAgo = new Date(Date.now() - 6 * 60_000).toISOString();
    const ev = circuitEvent({ occurredAt: sixMinutesAgo });
    const before = Date.now();
    await ingestRuntimeEvents([ev]);
    const after = Date.now();

    const evidence = await prismaMock.worldModelEvidence.findUnique({
      where: { id: `rt_${ev.eventId}` },
    });
    const meta = evidence!.metadata as Record<string, unknown>;
    expect(meta.skewFlagged).toBe(true);
    expect(meta.eventTimestamp).toBe(sixMinutesAgo);
    expect(Math.abs(meta.timestampSkewMs as number)).toBeGreaterThan(300_000);
    // observedAt ≈ receivedAt (receipt time), not the skewed event time
    const observed = new Date(meta.observedAt as string).getTime();
    expect(observed).toBeGreaterThanOrEqual(before);
    expect(observed).toBeLessThanOrEqual(after);
  });

  it("keeps in-window occurredAt as observedAt", async () => {
    const recent = new Date(Date.now() - 30_000).toISOString();
    const ev = circuitEvent({ occurredAt: recent });
    await ingestRuntimeEvents([ev]);
    const evidence = await prismaMock.worldModelEvidence.findUnique({
      where: { id: `rt_${ev.eventId}` },
    });
    const meta = evidence!.metadata as Record<string, unknown>;
    expect(meta.skewFlagged).toBe(false);
    expect(meta.observedAt).toBe(recent);
  });

  it("uses receipt time when occurredAt is missing", async () => {
    const ev = circuitEvent({ occurredAt: undefined });
    await ingestRuntimeEvents([ev]);
    const evidence = await prismaMock.worldModelEvidence.findUnique({
      where: { id: `rt_${ev.eventId}` },
    });
    const meta = evidence!.metadata as Record<string, unknown>;
    expect(meta.skewFlagged).toBe(false);
    expect(meta.eventTimestamp).toBeNull();
    expect(meta.observedAt).toBe(meta.receivedAt);
  });

  it("correlated circuit-transition + provider-failover share correlationId and receivedAt (R44)", async () => {
    const transitionMeta = {
      provider: "gpustack",
      fromState: "open",
      toState: "half-open",
      failureCount: 3,
      threshold: 3,
      cooldownMs: 30000,
    };
    const failoverMeta = {
      provider: "gpustack",
      preferredProvider: "gemini",
      attemptedProviders: ["gemini", "gpustack"],
      correlationId: "corr-pair",
    };
    const pair: RuntimeEventInput[] = [
      {
        eventId: computeEventId("circuit-breaker", "circuit-transition", "gpustack", transitionMeta),
        sourceSystem: "circuit-breaker",
        eventType: "circuit-transition",
        occurredAt: new Date().toISOString(),
        correlationId: "corr-pair",
        sourceRef: "gpustack",
        metadata: transitionMeta,
      } as RuntimeEventInput,
      {
        eventId: computeEventId("circuit-breaker", "provider-failover", "gpustack", failoverMeta),
        sourceSystem: "circuit-breaker",
        eventType: "provider-failover",
        occurredAt: new Date().toISOString(),
        correlationId: "corr-pair",
        sourceRef: "gpustack",
        metadata: failoverMeta,
      } as RuntimeEventInput,
    ];

    await ingestRuntimeEvents(pair);

    const rows = await prismaMock.worldModelEvidence.findMany({
      where: { projectId: "github:feexsystems/feexsystems" },
    });
    const metas = rows.map((r) => r.metadata as Record<string, unknown>);
    expect(metas).toHaveLength(2);
    for (const m of metas) {
      expect(m.correlationId).toBe("corr-pair");
    }
    expect(new Set(metas.map((m) => m.receivedAt)).size).toBe(1);
  });

  it("is idempotent — re-ingesting the same event upserts, not duplicates", async () => {
    const ev = nomadEvent();
    await ingestRuntimeEvents([ev]);
    await ingestRuntimeEvents([ev]);
    const count = await prismaMock.worldModelEvidence.count({
      where: { id: `rt_${ev.eventId}` },
    });
    expect(count).toBe(1);
  });

  it("redacts secret-looking metadata keys before persistence (R40)", async () => {
    const ev = circuitEvent({
      metadata: {
        provider: "gpustack",
        apiKey: "sk-supersecret",
        nested: { authorization: "Bearer x", note: "ok" },
      },
    });
    await ingestRuntimeEvents([ev]);
    const evidence = await prismaMock.worldModelEvidence.findUnique({
      where: { id: `rt_${ev.eventId}` },
    });
    const raw = JSON.stringify(evidence!.metadata);
    expect(raw).not.toContain("sk-supersecret");
    expect(raw).not.toContain("Bearer x");
    const meta = evidence!.metadata as Record<string, unknown>;
    expect((meta.nested as Record<string, unknown>).note).toBe("ok");
  });
});
