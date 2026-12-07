/** @vitest-environment node */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  CircuitBreaker,
  setCircuitEvidenceSink,
  clearCircuitEvidenceSinks,
  type CircuitTransition,
} from "../circuit-breaker";
import { registry, resetMetrics } from "../../../lib/metrics/registry";

describe("CircuitBreaker transition detection (R11/R33/R44)", () => {
  beforeEach(async () => {
    clearCircuitEvidenceSinks();
    await resetMetrics();
  });

  afterEach(() => {
    clearCircuitEvidenceSinks();
    vi.useRealTimers();
  });

  it("emits closed→open to listeners and the evidence sink after threshold failures", () => {
    const seen: CircuitTransition[] = [];
    const sink: CircuitTransition[] = [];
    setCircuitEvidenceSink((t) => sink.push(t));

    const breaker = new CircuitBreaker("gpustack", 3, 30_000);
    breaker.onTransition((t) => seen.push(t));

    breaker.recordFailure();
    breaker.recordFailure();
    expect(seen).toHaveLength(0); // still closed

    breaker.recordFailure(); // 3rd → open
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      provider: "gpustack",
      fromState: "closed",
      toState: "open",
      failureCount: 3,
      threshold: 3,
    });
    expect(sink).toHaveLength(1);
    expect(sink[0]!.toState).toBe("open");
  });

  it("emits open→half-open when the cooldown elapses and a probe is admitted", async () => {
    vi.useFakeTimers();
    const seen: CircuitTransition[] = [];
    const breaker = new CircuitBreaker("gpustack", 2, 50);
    breaker.onTransition((t) => seen.push(t));

    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.canExecute()).toBe(false); // still in cooldown

    await vi.advanceTimersByTimeAsync(60);
    expect(breaker.canExecute()).toBe(true); // probe admitted
    expect(seen.map((t) => `${t.fromState}->${t.toState}`)).toEqual([
      "closed->open",
      "open->half-open",
    ]);
  });

  it("emits half-open→closed on probe success and half-open→open on probe failure", async () => {
    vi.useFakeTimers();
    const seen: string[] = [];
    const b1 = new CircuitBreaker("gpustack", 1, 50);
    b1.onTransition((t) => seen.push(`${t.fromState}->${t.toState}`));
    b1.recordFailure(); // closed→open
    await vi.advanceTimersByTimeAsync(60);
    b1.canExecute(); // open→half-open (probe)
    b1.recordSuccess(); // half-open→closed
    expect(seen).toEqual(["closed->open", "open->half-open", "half-open->closed"]);

    seen.length = 0;
    const b2 = new CircuitBreaker("openai", 1, 50);
    b2.onTransition((t) => seen.push(`${t.fromState}->${t.toState}`));
    b2.recordFailure();
    await vi.advanceTimersByTimeAsync(60);
    b2.canExecute();
    b2.recordFailure(); // probe failed → back to open
    expect(seen).toEqual(["closed->open", "open->half-open", "half-open->open"]);
  });

  it("opens immediately on auth failure (REQ-SEC-041)", () => {
    const seen: CircuitTransition[] = [];
    const breaker = new CircuitBreaker("gemini", 3, 30_000);
    breaker.onTransition((t) => seen.push(t));
    breaker.recordAuthFailure();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ fromState: "closed", toState: "open" });
    expect(breaker.canExecute()).toBe(false);
  });

  it("stamps the request correlationId on transitions (R44)", async () => {
    const { setCircuitCorrelationId } = await import("../circuit-breaker");
    const seen: CircuitTransition[] = [];
    const breaker = new CircuitBreaker("local", 1, 30_000);
    breaker.onTransition((t) => seen.push(t));

    setCircuitCorrelationId("corr-xyz");
    try {
      breaker.recordFailure();
    } finally {
      setCircuitCorrelationId(undefined);
    }
    expect(seen[0]!.correlationId).toBe("corr-xyz");
  });

  it("updates circuit state gauge and transition counter metrics", async () => {
    const breaker = new CircuitBreaker("gpustack", 1, 30_000);
    breaker.recordFailure(); // closed→open
    const text = await registry.metrics();
    expect(text).toContain('ai_provider_circuit_state{provider="gpustack"} 2');
    expect(text).toContain(
      'ai_provider_circuit_transitions_total{provider="gpustack",from="closed",to="open"} 1'
    );
  });
});
