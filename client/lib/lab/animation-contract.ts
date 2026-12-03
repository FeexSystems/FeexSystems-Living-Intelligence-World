/**
 * animation-contract.ts — FEEX-SORL deterministic animation contract.
 *
 * The avatar's visible behaviour is a small, explicit state machine —
 * never arbitrary clip cross-fades. Each state maps to exactly one clip
 * name that MUST exist in the active character GLB; missing clips fall
 * back to "Idle" (HumanoidModel already implements that fallback).
 *
 * Clip names verified present in
 * public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb
 * (17 clips; see docs/program/FEEX-SORL-PHASE0-REPOSITORY-AUDIT.md §2).
 */

export type SorlAnimation =
  | "Idle"
  | "Walk"
  | "Run"
  | "TurnLeft"
  | "TurnRight"
  | "Listen"
  | "Talk"
  | "Greet"
  | "Point"
  | "Think"
  | "Inspect"
  | "Operate"
  | "Type"
  | "PickUp"
  | "Place"
  | "Explain"
  | "Unavailable";

/**
 * Semantic state → GLB clip name. States without a dedicated authored
 * clip resolve to the nearest honest clip; the mapping is data, not
 * implicit behaviour, so gaps are visible and auditable.
 */
export const SORL_ANIMATION_CLIPS: Record<SorlAnimation, string> = {
  Idle: "Idle",
  Walk: "Walk",
  Run: "Run",
  // No dedicated turn clips shipped yet — turn-in-place uses Idle;
  // locomotion turning is handled by the actor yaw controller.
  TurnLeft: "Idle",
  TurnRight: "Idle",
  Listen: "Listen",
  Talk: "Speak",
  Greet: "Acknowledge",
  Point: "Point",
  Think: "Think",
  Inspect: "Inspect",
  // No dedicated operate/type/pickup/place clips yet — these map to the
  // closest authored clip until the Quaternius UAL retarget lands.
  Operate: "Inspect",
  Type: "Inspect",
  PickUp: "Inspect",
  Place: "Inspect",
  Explain: "Explain",
  Unavailable: "Unavailable",
};

/** States that play once then return to a base state. */
export const SORL_ONE_SHOT: ReadonlySet<SorlAnimation> = new Set([
  "Greet",
  "Point",
  "PickUp",
  "Place",
]);

/** Base states the machine returns to after a one-shot or interaction. */
export const SORL_BASE_STATES: ReadonlySet<SorlAnimation> = new Set([
  "Idle",
  "Walk",
  "Listen",
  "Talk",
  "Inspect",
  "Operate",
  "Explain",
]);
