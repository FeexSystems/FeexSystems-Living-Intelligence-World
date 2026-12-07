/**
 * Circuit Breaker — Phase 2 sovereign-AI failover primitive.
 *
 * Tracks consecutive failures per provider and short-circuits calls while
 * "open", letting a single half-open probe detect recovery. Used by the AI
 * gateway so a dead GPUStack endpoint doesn't stall every request behind
 * retries before falling through to the next provider.
 *
 * Runtime observability (R11/R22/R33/R44): every state transition is
 * detected explicitly and fanned out to registered listeners plus the
 * module-level evidence sink wired at startup. Transitions also update the
 * `ai_provider_circuit_state` / `ai_provider_circuit_transitions_total`
 * metrics. Listeners must be synchronous and non-blocking — they enqueue
 * evidence, they never await I/O.
 */

import {
  aiProviderCircuitState,
  aiProviderCircuitTransitionsTotal,
  circuitStateValue,
  providerLabel,
} from "../../lib/metrics/registry";

export type CircuitState = "closed" | "open" | "half-open";

export class CircuitOpenError extends Error {
  constructor(public readonly provider: string, public readonly retryAfterMs: number) {
    super(`Circuit open for provider '${provider}' (${Math.ceil(retryAfterMs / 1000)}s cooldown)`);
    this.name = "CircuitOpenError";
  }
}

export interface CircuitTransition {
  provider: string;
  fromState: CircuitState;
  toState: CircuitState;
  failureCount: number;
  threshold: number;
  cooldownMs: number;
  /** Request correlation id when the transition happened inside a gateway call (R44). */
  correlationId?: string;
}

export type CircuitListener = (t: CircuitTransition) => void;

// Module-level correlation scope: the AI gateway sets this around its
// provider loop so breaker transitions emitted synchronously inside
// canExecute/recordSuccess/recordFailure carry the request's correlationId
// and can be paired with the provider-failover event (R44).
let activeCorrelationId: string | undefined;

export function setCircuitCorrelationId(id: string | undefined): void {
  activeCorrelationId = id;
}

const globalListeners = new Set<CircuitListener>();

/**
 * Register a process-wide transition listener (the evidence sink). Called
 * once at startup; applies to every existing and future breaker.
 */
export function setCircuitEvidenceSink(fn: CircuitListener): void {
  globalListeners.add(fn);
}

/** Test hook: remove all global listeners. */
export function clearCircuitEvidenceSinks(): void {
  globalListeners.clear();
}

export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;
  private probing = false;
  private readonly listeners = new Set<CircuitListener>();

  constructor(
    public readonly name: string,
    private readonly failureThreshold = 3,
    private readonly cooldownMs = 30_000
  ) {}

  /** Register a per-breaker transition listener. */
  onTransition(fn: CircuitListener): void {
    this.listeners.add(fn);
  }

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
      // open → half-open: the cooldown elapsed and this call is the probe.
      this.emitTransition("open", "half-open");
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
    const prev = this.state;
    this.failures = 0;
    this.openedAt = 0;
    this.probing = false;
    this.emitIfTransitioned(prev);
  }

  recordFailure(): void {
    const prev = this.state;
    this.failures += 1;
    this.probing = false;
    if (this.failures >= this.failureThreshold) {
      this.openedAt = Date.now();
    }
    this.emitIfTransitioned(prev);
  }

  /**
   * Auth failures (HTTP 401/403) are configuration faults, not transient
   * outages — open the circuit immediately instead of waiting for the
   * consecutive-failure threshold (REQ-SEC-041).
   */
  recordAuthFailure(): void {
    const prev = this.state;
    this.failures = this.failureThreshold;
    this.openedAt = Date.now();
    this.probing = false;
    this.emitIfTransitioned(prev);
  }

  reset(): void {
    this.failures = 0;
    this.openedAt = 0;
    this.probing = false;
  }

  // ── Transition detection + fan-out ──────────────────────────────────────

  private emitIfTransitioned(prev: CircuitState): void {
    const next = this.state;
    if (prev === next) return;
    this.emitTransition(prev, next);
  }

  private emitTransition(fromState: CircuitState, toState: CircuitState): void {
    const transition: CircuitTransition = {
      provider: this.name,
      fromState,
      toState,
      failureCount: this.failures,
      threshold: this.failureThreshold,
      cooldownMs: this.cooldownMs,
      ...(activeCorrelationId ? { correlationId: activeCorrelationId } : {}),
    };

    // Metrics first — bounded provider label (R22/R33).
    try {
      const provider = providerLabel(this.name);
      aiProviderCircuitState.set({ provider }, circuitStateValue(toState));
      aiProviderCircuitTransitionsTotal.inc({
        provider,
        from: fromState,
        to: toState,
      });
    } catch {
      /* metrics must never break the breaker */
    }

    for (const fn of this.listeners) {
      try {
        fn(transition);
      } catch {
        /* listener failures must not affect breaker behavior */
      }
    }
    for (const fn of globalListeners) {
      try {
        fn(transition);
      } catch {
        /* listener failures must not affect breaker behavior */
      }
    }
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
