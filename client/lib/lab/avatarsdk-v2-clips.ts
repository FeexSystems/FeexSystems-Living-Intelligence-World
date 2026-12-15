/**
 * avatarsdk-v2-clips.ts — AvatarSDK v2 clip library + active-clip resolver
 * (spec feex-sorl-avatar-v2, Req 4.3/5.3, design §8/§9).
 *
 * `SORL_V2_CLIPS` is a TS mirror of
 * assets/feex-sorl/character/v2/clip-manifest.json — the metadata source of
 * truth emitted by the bake step (source sha256, durations, track counts,
 * loop candidates). Keep it in sync; avatarsdk-v2-clips.test.ts drift-guards
 * it against the manifest.
 *
 * `SORL_V2_ANIMATION_CLIPS` is deliberately PARTIAL: only states with a
 * reviewed clip equivalent are filled. Unfilled states resolve to "idle"
 * through getActiveSorlAnimationClips() — never a silent placeholder.
 * Aliases picked at the 2026-12-14 owner visual review: Greet/Acknowledge
 * → `acknowledging`, Point → `pointing`. Additional agent-recommended
 * fills approved by owner delegation 2026-12-15 (turns, pick-up/place,
 * think/explain/observe ambient loops, head-shake, nod). States with no
 * honest clip (Run, Type, Unavailable, Reach, Listen/Aware) still resolve
 * to "idle".
 *
 * `getActiveSorlAnimationClips()` is the ONLY surface runtime code should
 * call: it resolves the clip vocabulary from the active
 * LAB_CHARACTER_ASSETS entry, so flipping `active` in lab-manifest.ts
 * swaps clip names atomically (v1 PascalCase vs v2 snake_case).
 */

import { SORL_ANIMATION_CLIPS, type SorlAnimation } from "./animation-contract";
import { LAB_CHARACTER_ASSETS } from "./lab-manifest";

export interface SorlV2ClipMeta {
  sourceFile: string;
  sourceSha256: string;
  durationSec: number;
  fps: number;
  /** "once" = play-once take; "candidate" = possible loop (review pending). */
  loop: "once" | "candidate";
  trackCount: number;
  /** Channels targeting the 19 contract joints after bone rename. */
  contractTrackCount: number;
  status: "ok" | "unavailable";
}

/** TS mirror of clip-manifest.json — all 24 baked clips, status "ok". */
export const SORL_V2_CLIPS: Record<string, SorlV2ClipMeta> = {
  acknowledging: { sourceFile: "Acknowledging.fbx", sourceSha256: "c47b820840f625d75d24b72373bdc7d6c277a837d2b9e1fa5ccf803ae047c0b7", durationSec: 1.567, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  closing: { sourceFile: "Closing.fbx", sourceSha256: "019dc54f37fbcb685ef8578ade20f9b437f875332a28662391ac09369ef8719b", durationSec: 5.9, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  cocky_head_turn: { sourceFile: "Cocky Head Turn.fbx", sourceSha256: "f3f126d0219528c11737b62e7d9ad9165467b9f015f70799fed02316d80a698e", durationSec: 2.233, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  helping_out: { sourceFile: "Helping Out.fbx", sourceSha256: "cc474ddb462bfd36a276b280b05914977b310f3f293d461b995c1fe777f449fc", durationSec: 7.467, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  inspecting: { sourceFile: "Inspecting.fbx", sourceSha256: "15fc0e8006a7f5cc357022d16935566a1f35635c798c07abd94461dd12ace1bf", durationSec: 3.167, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  look_around: { sourceFile: "Look Around.fbx", sourceSha256: "109a5bded76887395e5b7222563d48a6e989f144e3b7dec7660e1975a95cecd3", durationSec: 12.633, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  picking_up_object: { sourceFile: "Picking Up Object.fbx", sourceSha256: "b99c23dce40d6689a6eeb2da2fd0883f2538e9fd3116be3bcba57cde6ade0d16", durationSec: 3.433, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  pointing: { sourceFile: "Pointing.fbx", sourceSha256: "f7645e89b6f97c2fe5e6b56a2267ab6d3703a310b0ead3e8aa409ec1607edf5e", durationSec: 3.067, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  pointing_forward: { sourceFile: "Pointing Forward.fbx", sourceSha256: "aa760253bd6b284cbe8deeac43dccd5753e7a7f0901f1edcc7d27ae5a887ce40", durationSec: 3.767, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  quick_formal_bow: { sourceFile: "Quick Formal Bow.fbx", sourceSha256: "f980d2c778d8b7af11ad15bfc5a4b2cb3d61435b801d679eb9099b8d86d9fe22", durationSec: 2.533, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  salute: { sourceFile: "Salute.fbx", sourceSha256: "df654c205cb30e14a0acfcbc20a581f4760c10b8cb4f973c48d063beb210b4bb", durationSec: 2.833, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  searching_files_high: { sourceFile: "Searching Files High.fbx", sourceSha256: "d83fde11466d97fcbe510b1fdebda3ebaefdbd5c5945cacd520ad2c0d26090f6", durationSec: 9.7, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  standing_torch_light_torch: { sourceFile: "Standing Torch Light Torch.fbx", sourceSha256: "df14a5c26b31974e36e4522e16ed09f26630bbfa5fbb04dafa4fa2155148c0e8", durationSec: 3.967, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  start_walking: { sourceFile: "Start Walking.fbx", sourceSha256: "76e70b8837d50525c4d3fab7d77d9a61493cc996d42af3c8a8b6a12159aa339a", durationSec: 2.9, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  talking: { sourceFile: "Talking.fbx", sourceSha256: "391899b64ca37bda64c0cfd55b271bdbc1b44a02690628f90c346456975fc61b", durationSec: 5.1, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  talking_at_watercooler: { sourceFile: "Talking At Watercooler.fbx", sourceSha256: "c7b238ca53e11493f79bca866e3d9a926013ea7bc561483006985424ffb6b0bf", durationSec: 44.5, fps: 30, loop: "candidate", trackCount: 56, contractTrackCount: 20, status: "ok" },
  waving: { sourceFile: "Waving.fbx", sourceSha256: "929358cd3fbcf9f04901254b842b3265c3c7788c267aaa9a8f6d0ef32fd4cf89", durationSec: 4.567, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  idle: { sourceFile: "idle.fbx", sourceSha256: "f05473bfce736103d94c2c170f3e9fd2444d4763fcdf9625cbb5a00054d4c290", durationSec: 8.167, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  jump: { sourceFile: "jump.fbx", sourceSha256: "b0dfe644a6776cf4c55148a5d134b6fef33dcee24e1aac37062cc52b1636b4eb", durationSec: 2.167, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  walking: { sourceFile: "walking.fbx", sourceSha256: "9fe1571e62a7331a55a7a674c1a920b7646ed88ea15bbff5863a09a7bf4d8d2a", durationSec: 1.033, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  left_strafe_walking: { sourceFile: "left strafe walking.fbx", sourceSha256: "1364a7a69cdc36523c2f376208789b70aa629975c185bbb61c38575de72472db", durationSec: 1.033, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  right_strafe_walking: { sourceFile: "right strafe walking.fbx", sourceSha256: "81b93b9b696fb246d1f34bdde4f7fb6e70f478952fa1d303db92626daad363cc", durationSec: 1.033, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
  left_turn_90: { sourceFile: "left turn 90.fbx", sourceSha256: "b3b9afca24c1cba3fa01d6427535a1141db2d23272eeb897385eaef4b511af9c", durationSec: 0.917, fps: 30, loop: "once", trackCount: 54, contractTrackCount: 20, status: "ok" },
  right_turn_90: { sourceFile: "right turn 90.fbx", sourceSha256: "2abc2f030af85f38d0ec26b3d8995b24c536e56dd2c541da31a17e116aba1711", durationSec: 0.933, fps: 30, loop: "once", trackCount: 56, contractTrackCount: 20, status: "ok" },
};

/** All baked clip ids (keys of SORL_V2_CLIPS). */
export const SORL_V2_CLIP_IDS = Object.keys(SORL_V2_CLIPS) as (keyof typeof SORL_V2_CLIPS & string)[];

export type SorlV2ClipId = (typeof SORL_V2_CLIP_IDS)[number];

/**
 * Semantic state → v2 clip id. PARTIAL by design: only the states the
 * design honest-alias table marks verified are filled. Everything else
 * resolves to "idle" via getActiveSorlAnimationClips(). Do NOT fill
 * aliases here without Phase-6 visual review sign-off.
 */
export const SORL_V2_ANIMATION_CLIPS: Partial<Record<SorlAnimation, SorlV2ClipId>> = {
  Idle: "idle", // UAL idle, verified take
  Walk: "walking", // UAL walking
  Talk: "talking", // gesture take
  Speak: "talking", // ALIAS: Talk
  Inspect: "inspecting", // gesture take
  // Owner visual-review picks, 2026-12-14 (spec feex-sorl-avatar-v2):
  Greet: "acknowledging",
  Acknowledge: "acknowledging",
  Point: "pointing",
  // Agent-recommended picks, 2026-12-15 (owner delegated: "recommend"):
  // exact/near-exact takes first, ambient loops for base states, honest
  // idle kept where no clip loops acceptably.
  TurnLeft: "left_turn_90", // UAL turn-in-place take
  TurnRight: "right_turn_90", // UAL turn-in-place take
  PickUp: "picking_up_object", // one-shot grab take
  Place: "picking_up_object", // ALIAS: same take covers set-down
  Think: "searching_files_high", // 9.7s ambient search, loops acceptably
  Explain: "helping_out", // 7.5s explanatory gesture
  ObserveScreen: "look_around", // 12.6s ambient survey — longest loop
  HeadShake: "cocky_head_turn", // only head-motion take available
  Nod: "acknowledging", // ALIAS: consistent with v1 Nod→Acknowledge chain
  // Still unfilled → idle fallback (no honest clip):
  //   Run (no run take in source set), Type (no typing take),
  //   Unavailable (no dismissive take), Reach (base state — no clip
  //   loops acceptably), Listen/Aware (attentive stillness).
};

/** Clip map keyed by LAB_CHARACTER_ASSETS id. */
const CLIP_MAP_BY_ASSET_ID: Record<string, Record<SorlAnimation, string>> = {
  "feex-character-avatarsdk": SORL_ANIMATION_CLIPS,
};

const V2_IDLE_DEFAULTS = Object.fromEntries(
  (Object.keys(SORL_ANIMATION_CLIPS) as SorlAnimation[]).map((s) => [s, "idle"]),
) as Record<SorlAnimation, string>;

/**
 * Resolve the clip vocabulary for whichever character asset is `active`
 * in LAB_CHARACTER_ASSETS. For v2, unfilled states fall back to "idle"
 * (the v2 idle clip id) — same honest-fallback contract as v1's
 * missing-clip → Idle behaviour in HumanoidModel.
 */
export function getActiveSorlAnimationClips(): Record<SorlAnimation, string> {
  const active = LAB_CHARACTER_ASSETS.find((a) => a.active);
  // `as string`: while v2 is active:false the inferred find() predicate
  // narrows the union to v1-only ids; the cast keeps this forward-compatible
  // with the Phase-6 activation flip.
  if ((active?.id as string) === "feex-character-avatarsdk-v2") {
    return { ...V2_IDLE_DEFAULTS, ...SORL_V2_ANIMATION_CLIPS };
  }
  if (active) {
    const map = CLIP_MAP_BY_ASSET_ID[active.id];
    if (map) return map;
  }
  return SORL_ANIMATION_CLIPS;
}
