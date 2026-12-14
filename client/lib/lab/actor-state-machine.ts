/**
 * actor-state-machine.ts — deterministic FEEX-SORL animation state machine.
 *
 * Pure logic (no three.js, no React) so it is unit-testable. The machine
 * owns WHICH clip should play; HumanoidModel owns HOW it plays. Rules:
 *
 *  - exactly one full-body clip active at a time (no competing tracks)
 *  - one-shots auto-return to the mode's base clip on completion/timeout
 *  - unknown clips resolve through getActiveSorlAnimationClips(), never raw strings
 *  - STOP always returns to idle
 */

import {
  SORL_BASE_STATES,
  SORL_ONE_SHOT,
  type SorlAnimation,
} from "./animation-contract";
import { getActiveSorlAnimationClips } from "./avatarsdk-v2-clips";
import type { ActorMode } from "./actor-contracts";

export type AnimationEvent =
  | { type: "CLIP_ENDED" }
  | { type: "MODE_CHANGED"; mode: ActorMode }
  | { type: "INTENT"; animation: SorlAnimation }
  | { type: "STOP" }
  | { type: "TICK"; elapsedMs: number }
  // P1.13: Semantic events for embodied interaction (Req 30)
  | { type: "USER_ENGAGED" }
  | { type: "NAVIGATION_STARTED"; zoneId?: string }
  | { type: "ARRIVED"; zoneId?: string }
  | { type: "TASK_STARTED"; taskId?: string }
  | { type: "TASK_COMPLETED"; taskId?: string }
  | { type: "SPEECH_STARTED" }
  | { type: "SPEECH_INTERRUPTED" }
  | { type: "SPEECH_ENDED" };

export interface AnimationMachineState {
  /** Currently requested semantic animation. */
  current: SorlAnimation;
  /** Clip name resolved for `current`. */
  clip: string;
  /** True while a one-shot is in flight (waiting for CLIP_ENDED). */
  oneShotPending: boolean;
  /** Base animation to return to after the one-shot. */
  base: SorlAnimation;
  /** Accumulated ms since the one-shot started. */
  oneShotElapsedMs: number;
}

/** Fallback one-shot budget when the GLB clip duration is unknown. */
export const ONE_SHOT_FALLBACK_MS = 4000;

/** Mode → resting animation (what the actor does while in that mode). */
const MODE_BASE_ANIMATION: Record<ActorMode, SorlAnimation> = {
  idle: "Idle",
  turning: "Idle",
  walking: "Walk",
  listening: "Listen",
  talking: "Talk",
  observing: "Inspect",
  analyzing: "Think",
  operating: "Operate",
  pointing: "Point",
  interacting: "Operate",
  unavailable: "Unavailable",
};

function clipFor(a: SorlAnimation): string {
  // feex-sorl-avatar-v2: resolve through the ACTIVE character's clip
  // vocabulary — v1 returns SORL_ANIMATION_CLIPS unchanged, v2 returns its
  // snake_case map with unfilled states already fallen back to "idle".
  const clips = getActiveSorlAnimationClips();
  return clips[a] ?? clips.Idle;
}

export function initialAnimationState(mode: ActorMode = "idle"): AnimationMachineState {
  const base = MODE_BASE_ANIMATION[mode];
  return {
    current: base,
    clip: clipFor(base),
    oneShotPending: false,
    base,
    oneShotElapsedMs: 0,
  };
}

/** Resolve an actor mode change: base clip swaps, pending one-shots cancel. */
export function reduceModeChange(
  _state: AnimationMachineState,
  mode: ActorMode,
): AnimationMachineState {
  const base = MODE_BASE_ANIMATION[mode];
  return {
    current: base,
    clip: clipFor(base),
    oneShotPending: false,
    base,
    oneShotElapsedMs: 0,
  };
}

/** Request a one-shot or sustained animation. One-shots queue over base. */
export function reduceIntent(
  state: AnimationMachineState,
  animation: SorlAnimation,
): AnimationMachineState {
  if (animation === state.current && !state.oneShotPending) return state;
  if (SORL_ONE_SHOT.has(animation)) {
    return {
      ...state,
      current: animation,
      clip: clipFor(animation),
      oneShotPending: true,
      oneShotElapsedMs: 0,
    };
  }
  // Sustained animation becomes the new base (e.g. Walk → Listen).
  return {
    current: animation,
    clip: clipFor(animation),
    oneShotPending: false,
    base: animation,
    oneShotElapsedMs: 0,
  };
}

/** One-shot finished (mixer 'finished' event) or fallback timer elapsed. */
export function reduceClipEnded(
  state: AnimationMachineState,
  mode: ActorMode,
): AnimationMachineState {
  if (!state.oneShotPending) return state;
  const base = SORL_BASE_STATES.has(state.base) ? state.base : MODE_BASE_ANIMATION[mode];
  return {
    current: base,
    clip: clipFor(base),
    oneShotPending: false,
    base,
    oneShotElapsedMs: 0,
  };
}

export function reduceTick(
  state: AnimationMachineState,
  elapsedMs: number,
  oneShotBudgetMs: number = ONE_SHOT_FALLBACK_MS,
  mode: ActorMode = "idle",
): AnimationMachineState {
  if (!state.oneShotPending) return state;
  const next = state.oneShotElapsedMs + elapsedMs;
  if (next >= oneShotBudgetMs) return reduceClipEnded(state, mode);
  return { ...state, oneShotElapsedMs: next };
}

export function reduceStop(_state: AnimationMachineState): AnimationMachineState {
  return {
    current: "Idle",
    clip: clipFor("Idle"),
    oneShotPending: false,
    base: "Idle",
    oneShotElapsedMs: 0,
  };
}

export function reduce(
  state: AnimationMachineState,
  event: AnimationEvent,
  mode: ActorMode = "idle",
): AnimationMachineState {
  switch (event.type) {
    case "MODE_CHANGED":
      return reduceModeChange(state, event.mode);
    case "INTENT":
      return reduceIntent(state, event.animation);
    case "CLIP_ENDED":
      return reduceClipEnded(state, mode);
    case "STOP":
      return reduceStop(state);
    case "TICK":
      return reduceTick(state, event.elapsedMs, undefined, mode);
    // P1.13: Semantic events map to appropriate animations
    case "USER_ENGAGED":
      return reduceIntent(state, "Listen");
    case "NAVIGATION_STARTED":
      return reduceIntent(state, "Walk");
    case "ARRIVED":
      return reduceIntent(state, "Inspect");
    case "TASK_STARTED":
      return reduceIntent(state, "Think");
    case "TASK_COMPLETED":
      return reduceIntent(state, "Idle");
    case "SPEECH_STARTED":
      return reduceIntent(state, "Talk");
    case "SPEECH_INTERRUPTED":
      return reduceIntent(state, "Listen");
    case "SPEECH_ENDED":
      // Speech over → return to the current mode's base clip (talking
      // resolves through the mode channel; the machine itself just
      // records that the utterance ended).
      return reduceModeChange(state, mode);
  }
}
