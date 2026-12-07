/**
 * Circuit Breaker — Phase 2 sovereign-AI failover primitive.
 *
 * Tracks consecutive failures per provider and short-circuits calls while
 * "open", letting a single half-open probe detect recovery. Used by the AI
 * gateway so a dead GPUStack endpoint doesn't stall every request behind
 * retries before falling through to the next provider.
 */

export type CircuitState = "closed" | "open" | "half-open";

export class CircuitOpenError extends Error {
  constructor(public readonly provider: string, public readonly retryAfterMs: number) {
    super(`Circuit open for provider '${provider}' (${Math.ceil(retryAfterMs / 1000)}s cooldown)`);
    this.name = "CircuitOpenError";
  }
}

export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;
  private probing = false;

  constructor(
    public readonly name: string,
    private readonly failureThreshold = 3,
    private readonly cooldownMs = 30_000
  ) {}

  get state(): CircuitState {
    if (this.failures < this.failureThreshold) return "closed";
    if (Date.now() - this.openedAt >= this.cooldownMs) return "half-open";
    return "open";
  }

  /** True when a call may proceed (closed, or half-open single probe). */
  canExecute(): boolean {
    const s = this.state;
    if (s === "closed") return true;
    if (s === "half-open" && !this.probing) {
      this.probing = true;
      return true;
    }
    return false;
  }

  /** Remaining cooldown before the next probe is allowed (0 when closed). */
  retryAfterMs(): number {
    if (this.state !== "open") return 0;
    return Math.max(0, this.cooldownMs - (Date.now() - this.openedAt));
  }

  recordSuccess(): void {
    this.failures = 0;
    this.openedAt = 0;
    this.probing = false;
  }

  recordFailure(): void {
    this.failures += 1;
    this.probing = false;
    if (this.failures >= this.failureThreshold) {
      this.openedAt = Date.now();
    }
  }

  /**
   * Auth failures (HTTP 401/403) are configuration faults, not transient
   * outages — open the circuit immediately instead of waiting for the
   * consecutive-failure threshold (REQ-SEC-041).
   */
  recordAuthFailure(): void {
    this.failures = this.failureThreshold;
    this.openedAt = Date.now();
    this.probing = false;
  }

  reset(): void {
    this.failures = 0;
    this.openedAt = 0;
    this.probing = false;
  }
}

const breakers = new Map<string, CircuitBreaker>();

export function breakerFor(name: string): CircuitBreaker {
  let b = breakers.get(name);
  if (!b) {
    b = new CircuitBreaker(name);
    breakers.set(name, b);
  }
  return b;
}

/** Test hook: clear all breaker state. */
export function resetAllBreakers(): void {
  for (const b of breakers.values()) b.reset();
}
