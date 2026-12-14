/**
 * humanoid.config
 *
 * Single source of truth for the Scene 01 Humanoid Hero: asset path,
 * animation-clip mapping, camera framing, palette and honest status copy.
 *
 * The character is a LOCAL VISUAL SIMULATION. Nothing in this config may
 * imply live AI reasoning, telemetry, or physical actuation — those claims
 * are forbidden by the EIL boundary (cognition ≠ actuation).
 */

import { LAB_CHARACTER_ASSETS } from "../../lib/lab/lab-manifest";
import { getActiveSorlAnimationClips } from "../../lib/lab/avatarsdk-v2-clips";
import type { SorlAnimation } from "../../lib/lab/animation-contract";

/** The single production-approved character entry from the lab manifest. */
const LAB_ACTIVE_CHARACTER =
  LAB_CHARACTER_ASSETS.find((asset) => asset.active) ?? LAB_CHARACTER_ASSETS[0];

export type HumanoidState =
  | "idle"
  | "attention"
  | "observe"
  | "welcome"
  | "explain"
  | "disabled";

/** Contract clips used by the v1 state machine, shipped inside the v1 rig
 *  public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb
 *  (dormant rollback asset since the v2 promotion). These PascalCase names
 *  are the v1 clip vocabulary AND the semantic keys of
 *  HUMANOID_STATE_CLIPS; the ACTIVE character's GLB clip names are resolved
 *  by activeHumanoidStateClips() — v2 ships snake_case ids instead. */
export const HUMANOID_CLIP_NAMES = [
  "Acknowledge",
  "Aware",
  "Explain",
  "Idle",
  "Inspect",
  "Listen",
  "Point",
  "Speak",
  "Think",
  "Unavailable",
  "Walk",
] as const;

export type HumanoidClipName = (typeof HUMANOID_CLIP_NAMES)[number];

/**
 * State → clip contract. `null` means the state plays no clip (the model
 * holds its last pose — used by `disabled` for the static reduced-motion
 * presentation). Clip names MUST exist in the GLB; HumanoidAnimator falls
 * back to "Idle" when a mapped clip is absent.
 */
export const HUMANOID_STATE_CLIPS: Record<HumanoidState, HumanoidClipName | null> = {
  idle: "Idle",
  attention: "Aware",
  observe: "Idle",
  welcome: "Acknowledge",
  explain: "Explain",
  disabled: null,
};

/** States that hold a one-shot clip, then return to idle automatically. */
export const ONE_SHOT_STATES: ReadonlySet<HumanoidState> = new Set(["welcome", "explain"]);

/** HumanoidState → SorlAnimation semantic state, for active-clip resolution. */
const HUMANOID_STATE_SORL: Record<Exclude<HumanoidState, "disabled">, SorlAnimation> = {
  idle: "Idle",
  attention: "Aware",
  observe: "Idle",
  welcome: "Acknowledge",
  explain: "Explain",
};

/**
 * Active character's state→clip map (feex-sorl-avatar-v2, Req 6.4).
 * v1 (`feex-character-avatarsdk`) returns HUMANOID_STATE_CLIPS verbatim —
 * byte-identical behaviour. Any other active asset resolves each state's
 * SorlAnimation through getActiveSorlAnimationClips(), so v2's snake_case
 * clip ids and idle-fallbacks apply automatically. `disabled` stays null.
 */
export function activeHumanoidStateClips(): Record<HumanoidState, string | null> {
  if (LAB_ACTIVE_CHARACTER.id === "feex-character-avatarsdk") {
    return HUMANOID_STATE_CLIPS;
  }
  const clips = getActiveSorlAnimationClips();
  const out = {} as Record<HumanoidState, string | null>;
  for (const s of Object.keys(HUMANOID_STATE_CLIPS) as HumanoidState[]) {
    out[s] = s === "disabled" ? null : clips[HUMANOID_STATE_SORL[s]];
  }
  return out;
}

export const HUMANOID_MODEL = {
  /**
   * Active character GLB. Resolved from the lab manifest so the character has
   * ONE source of truth: `LAB_CHARACTER_ASSETS` marks exactly one entry
   * `active`. Since 2026-12-14 that is the AvatarSDK v2 persona
   * (`feex-character-avatarsdk-v2`): 24 baked clips, 298 morph targets
   * including 15 phoneme visemes — verified by
   * `verify:feex-sorl:v2` (see .claude/specs/feex-sorl-avatar-v2/).
   * The v1 rig (`feex-character-avatarsdk`, 17 clips / 51 ARKit morphs,
   * verified by `verify-feex-humanoid-clips.mjs --sorl`, see
   * docs/program/FEEX-SORL-CHARACTER-CONTRACT.md §9) stays on disk as the
   * dormant rollback asset.
   *
   * `feex-sovereign-synthetic` and `feex-character-tripo` stay `active: false`
   * and are NOT runtime fallbacks — the loader has no automatic fallback
   * path. The synthetic entry would only apply if a manifest edit flipped
   * its `active` flag, which must be gated by `npm run verify:feex-sorl`
   * (manifest + provenance + clip/morph checks) and an in-product visual
   * review before merge.
   */
  src: LAB_ACTIVE_CHARACTER.src,
  /** Character root offset — staging placement is owned by the lab
   *  SovereignCharacter wrapper (client/components/sovereign/lab). */
  position: [0, 0, 0] as [number, number, number],
  /** Gentle three-quarter rest rotation (radians). */
  rotationY: -0.28,
  /** Uniform scale applied after bounding-box normalisation. */
  targetHeight: 1.9,
};

export const HUMANOID_CAMERA = {
  fov: 35,
  position: [0, 1.3, 4.4] as [number, number, number],
  target: [0.55, 1.0, 0] as [number, number, number],
};

/** Pointer-gaze limits (radians) — head orientation stays within safe bounds. */
export const GAZE_LIMITS = {
  yaw: 0.55,
  pitch: 0.32,
  damping: 4.5,
};

export const HUMANOID_PALETTE = {
  void: "#050505",
  accent: "#e8e8e6",
  signal: "#fafafa",
  panel: "rgba(8, 10, 12, 0.72)",
  border: "rgba(255, 255, 255, 0.14)",
} as const;

export const HUMANOID_STATUS = {
  simulation: "LOCAL VISUAL SIMULATION",
  actuation: "NO PHYSICAL ACTUATION",
  identity: "FEEX SOVEREIGN SYNTHETIC",
  presentation: "STYLIZED SYNTHETIC BEING",
} as const;
