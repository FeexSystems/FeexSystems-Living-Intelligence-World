/**
 * animation-contract.ts — FEEX-SORL deterministic animation contract.
 *
 * The avatar's visible behaviour is a small, explicit state machine —
 * never arbitrary clip cross-fades. Each state maps to exactly one clip
 * name that MUST exist in the active character GLB; missing clips fall
 * back to "Idle" (HumanoidModel already implements that fallback).
 *
 * This map is the v1 (`feex-character-avatarsdk`) clip vocabulary —
 * PascalCase contract names verified in
 * public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb.
 * It remains the SEMANTIC contract (state names + honest aliases); the
 * GLB clip names a runtime actually requests come from
 * getActiveSorlAnimationClips() in avatarsdk-v2-clips.ts, which resolves
 * v2's snake_case ids when the v2 asset is active.
 */

export type SorlAnimation =
  | "Idle"
  | "Breath" // ALIAS: Idle (no dedicated breath clip)
  | "WeightShift" // ALIAS: Idle (no dedicated weight-shift clip)
  | "Walk"
  | "Run"
  | "TurnLeft"
  | "TurnRight"
  | "Aware" // ALIAS: Listen (no dedicated aware clip)
  | "Listen"
  | "Think"
  | "Acknowledge" // ALIAS: Greet (no dedicated acknowledge clip)
  | "Explain"
  | "Talk" // maps to "Speak" clip
  | "Speak" // ALIAS: Talk (explicit speak state)
  | "Unavailable"
  | "Inspect"
  | "Point"
  | "Operate"
  | "Reach" // ALIAS: Inspect (no dedicated reach clip)
  | "ObserveScreen" // ALIAS: Inspect (no dedicated observe-screen clip)
  | "ReturnToIdle" // ALIAS: Idle (no dedicated return clip)
  | "Greet"
  | "Nod" // ALIAS: Greet (no dedicated nod clip)
  | "HeadShake" // ALIAS: Greet (no dedicated head-shake clip)
  | "Stop"
  | "Recover" // ALIAS: Idle (no dedicated recover clip)
  | "Neutral" // ALIAS: Idle (no dedicated neutral clip)
  | "Type"
  | "PickUp"
  | "Place";

/**
 * Semantic state → GLB clip name. States without a dedicated authored
 * clip resolve to the nearest honest clip; the mapping is data, not
 * implicit behaviour, so gaps are visible and auditable.
 */
export const SORL_ANIMATION_CLIPS: Record<SorlAnimation, string> = {
  Idle: "Idle",
  Breath: "Idle", // ALIAS
  WeightShift: "Idle", // ALIAS
  Walk: "Walk",
  Run: "Run",
  // No dedicated turn clips shipped yet — turn-in-place uses Idle;
  // locomotion turning is handled by the actor yaw controller.
  TurnLeft: "Idle",
  TurnRight: "Idle",
  Aware: "Listen", // ALIAS
  Listen: "Listen",
  Think: "Think",
  Acknowledge: "Acknowledge", // ALIAS: Greet maps here
  Explain: "Explain",
  Talk: "Speak",
  Speak: "Speak", // ALIAS: Talk
  Unavailable: "Unavailable",
  Inspect: "Inspect",
  Point: "Point",
  // No dedicated operate/type/pickup/place clips yet — these map to the
  // closest authored clip until the Quaternius UAL retarget lands.
  Operate: "Inspect",
  Reach: "Inspect", // ALIAS
  ObserveScreen: "Inspect", // ALIAS
  ReturnToIdle: "Idle", // ALIAS
  Greet: "Acknowledge",
  Nod: "Acknowledge", // ALIAS
  HeadShake: "Acknowledge", // ALIAS
  Stop: "Idle", // ALIAS: stop returns to idle
  Recover: "Idle", // ALIAS
  Neutral: "Idle", // ALIAS
  Type: "Inspect",
  PickUp: "Inspect",
  Place: "Inspect",
};

/** States that play once then return to a base state. */
export const SORL_ONE_SHOT: ReadonlySet<SorlAnimation> = new Set([
  "Greet",
  "Point",
  "PickUp",
  "Place",
  // P2.10: zone-inspection beats (OBSERVE/INSPECT/ARRIVED) are glances —
  // they play once and return to the mode base rather than pinning the
  // actor in Inspect forever.
  "Inspect",
]);

/** Base states the machine returns to after a one-shot or interaction. */
export const SORL_BASE_STATES: ReadonlySet<SorlAnimation> = new Set([
  "Idle",
  "Breath",
  "WeightShift",
  "Walk",
  "Aware",
  "Listen",
  "Think",
  "Talk",
  "Speak",
  "Inspect",
  "Operate",
  "Reach",
  "ObserveScreen",
  "ReturnToIdle",
  "Explain",
  "Neutral",
]);
