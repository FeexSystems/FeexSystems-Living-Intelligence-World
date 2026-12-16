/**
 * lab-interaction-session.ts — runtime holder for the active
 * LabInteractionSession.
 *
 * The deterministic phase reducer lives in lab-interaction-lifecycle.ts;
 * this module owns the single mutable "current session" that the
 * conversation dock and actor bus advance, plus a version counter so DOM
 * consumers can poll cheaply without React re-renders (same pattern as
 * labActor.arrivalCount / navErrorCount).
 *
 * One active session at a time: beginning a new interaction cancels any
 * in-flight one so the audit record stays honest.
 */

import {
  canTransitionInteraction,
  startInteractionSession,
  transitionInteractionSession,
  type LabInteractionEvent,
  type LabInteractionSession,
  type LabInteractionPhase,
} from "./lab-interaction-lifecycle";
import type { LabInteraction } from "./lab-interactions";

const TERMINAL_PHASES: ReadonlySet<LabInteractionPhase> = new Set([
  "completed",
  "cancelled",
  "unreachable",
  "failed",
]);

let active: LabInteractionSession | null = null;
let version = 0;
const listeners = new Set<() => void>();

function emit(): void {
  version += 1;
  for (const listener of listeners) listener();
}

export function getActiveInteractionSession(): LabInteractionSession | null {
  return active;
}

/** Monotonic counter — incremented on every session mutation. */
export function getInteractionSessionVersion(): number {
  return version;
}

export function subscribeInteractionSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isLabInteractionTerminal(
  phase: LabInteractionPhase,
): boolean {
  return TERMINAL_PHASES.has(phase);
}

/**
 * Start a session for `interaction`, superseding any in-flight session
 * (marked CANCELLED first so its record is not silently dropped).
 */
export function beginLabInteraction(
  interaction: LabInteraction,
  now = Date.now(),
): LabInteractionSession {
  if (active && !isLabInteractionTerminal(active.phase)) {
    advanceLabInteraction({ type: "CANCELLED" }, now);
  }
  active = startInteractionSession(interaction, now);
  emit();
  return active;
}

/**
 * Advance the active session through the shared reducer. Illegal events
 * degrade to FAILED when the phase allows it; otherwise the session is
 * left untouched. No-ops on missing/terminal sessions.
 */
export function advanceLabInteraction(
  event: LabInteractionEvent,
  now = Date.now(),
): LabInteractionSession | null {
  if (!active || isLabInteractionTerminal(active.phase)) return active;
  if (canTransitionInteraction(active.phase, event)) {
    active = transitionInteractionSession(active, event, now);
  } else {
    const failure: LabInteractionEvent = {
      type: "FAILED",
      reason: `invalid transition ${active.phase} -> ${event.type}`,
    };
    if (!canTransitionInteraction(active.phase, failure)) return active;
    active = transitionInteractionSession(active, failure, now);
  }
  emit();
  return active;
}

/** Test/HMR reset — drops the active session without recording a phase. */
export function resetLabInteractionSession(): void {
  active = null;
  emit();
}
