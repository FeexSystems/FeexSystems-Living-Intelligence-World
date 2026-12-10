/**
 * clip-transition.ts — deterministic clip-switch rule (Req 30.2/30.3, P1.15).
 *
 * Sustained clips keep the short crossfade grammar. One-shot gestures NEVER
 * crossfade gesture-to-gesture: the previous action hard-stops and the
 * target clip resets to time 0 at full effective weight — a deterministic
 * cut, not a blended pose. Neutral↔sustained transitions are unaffected.
 *
 * Pure module (structural action interface, no three.js import) so the
 * transition sequence is unit-testable; HumanoidModel adapts
 * THREE.AnimationAction onto ClipTransitionAction.
 */

/** Minimal surface of THREE.AnimationAction the transition rule needs. */
export interface ClipTransitionAction {
  stop(): ClipTransitionAction;
  reset(): ClipTransitionAction;
  play(): ClipTransitionAction;
  fadeIn(seconds: number): ClipTransitionAction;
  fadeOut(seconds: number): ClipTransitionAction;
  setEffectiveWeight(weight: number): ClipTransitionAction;
  setEffectiveTimeScale(scale: number): ClipTransitionAction;
  loop: number;
  clampWhenFinished: boolean;
}

export interface ClipTransitionParams {
  /** Currently playing action, or null when nothing is active. */
  previous: ClipTransitionAction | null;
  /** Incoming action, or null when playback should stop entirely. */
  next: ClipTransitionAction | null;
  /** True when `next` is an actor-driven one-shot gesture. */
  oneShot: boolean;
  /** THREE.LoopOnce / THREE.LoopRepeat values, injected by the caller. */
  loopOnce: number;
  loopRepeat: number;
  /** Crossfade seconds for sustained transitions (default 0.25). */
  fadeSeconds?: number;
}

/**
 * Apply the transition. For one-shots: `previous.stop()` (no fade), then
 * `next.reset().setEffectiveWeight(1).setEffectiveTimeScale(1)` with
 * LoopOnce + clampWhenFinished — the clip always starts at t=0 at full
 * weight. For sustained clips: the existing fadeOut/fadeIn crossfade with
 * LoopRepeat. When `next` is null the caller owns the fade-all-out path.
 */
export function applyClipTransition(params: ClipTransitionParams): void {
  const { previous, next, oneShot, loopOnce, loopRepeat } = params;
  const fade = params.fadeSeconds ?? 0.25;

  if (previous === next) return;

  if (previous) {
    if (oneShot) previous.stop();
    else previous.fadeOut(fade);
  }

  if (!next) return;

  if (oneShot) {
    next.reset();
    next.setEffectiveWeight(1);
    next.setEffectiveTimeScale(1);
    next.loop = loopOnce;
    next.clampWhenFinished = true;
    next.play();
  } else {
    next.reset().fadeIn(fade).play();
    next.loop = loopRepeat;
    next.clampWhenFinished = false;
  }
}
