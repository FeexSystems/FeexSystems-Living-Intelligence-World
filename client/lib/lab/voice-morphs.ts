/**
 * voice-morphs.ts — mouth-channel morph contract (Req 35.2).
 *
 * The facial layer has independent channels: mouth/jaw (speech-driven),
 * blink, brow and gaze. This module owns ONLY the mouth channel so the
 * audio-clock timeline, the text-estimated viseme sequence and the
 * synthetic syllable envelope all write the same bounded shape set —
 * and so "reset to neutral" is an explicit, testable operation rather
 * than an emergent damp.
 */

import type { ArkitShapeName } from "@/components/arkitMorphMapper";
import type { VisemeClass } from "./viseme";
import {
  PHONEME_MOUTH_SHAPES,
  phonemeTargetsForViseme,
  type PhonemeMorphName,
} from "./phoneme-morphs";

/**
 * Spec §7.3 viseme set → ARKit morph weights. Each class drives a small
 * blend of mouth shapes; `jawOpen` carries the vowel openness. Values are
 * multiplied by the frame/segment weight before damping.
 */
export const VISEME_MORPHS: Record<VisemeClass, Partial<Record<ArkitShapeName, number>>> = {
  AA: { jawOpen: 0.85 },
  E: { mouthStretchLeft: 0.7, mouthStretchRight: 0.7, jawOpen: 0.2 },
  I: { mouthStretchLeft: 0.55, mouthStretchRight: 0.55, jawOpen: 0.12 },
  O: { mouthPucker: 0.85, jawOpen: 0.3 },
  U: { mouthPucker: 0.9, mouthFunnel: 0.55, jawOpen: 0.12 },
  PP: { mouthPressLeft: 0.8, mouthPressRight: 0.8, jawOpen: 0.04 },
  FF: { mouthPucker: 0.35, mouthPressLeft: 0.3, mouthPressRight: 0.3, jawOpen: 0.1 },
  SS: { mouthStretchLeft: 0.6, mouthStretchRight: 0.6, mouthFunnel: 0.25, jawOpen: 0.06 },
  CH: { mouthPucker: 0.4, jawOpen: 0.3 },
  NN: { jawOpen: 0.12, mouthPressLeft: 0.3, mouthPressRight: 0.3 },
  REST: {},
};

/** Every morph shape the mouth channel may write — the reset set. */
export const MOUTH_CHANNEL_SHAPES: readonly ArkitShapeName[] = [
  "jawOpen",
  "mouthSmileLeft",
  "mouthSmileRight",
  "mouthPucker",
  "mouthFunnel",
  "mouthPressLeft",
  "mouthPressRight",
  "mouthStretchLeft",
  "mouthStretchRight",
];

/** Mouth-channel shapes the viseme map can produce (excludes smiles,
 *  which the speech-level envelope owns). */
export const VISEME_CHANNEL_SHAPES: readonly ArkitShapeName[] = [
  "jawOpen",
  "mouthPucker",
  "mouthFunnel",
  "mouthPressLeft",
  "mouthPressRight",
  "mouthStretchLeft",
  "mouthStretchRight",
];

/**
 * Morph weights for one viseme frame, bounded to [0,1]. Returns only
 * mouth-channel shapes — never blink/brow/gaze (channel independence).
 */
export function mouthTargetsForViseme(
  viseme: VisemeClass,
  weight: number,
): Partial<Record<ArkitShapeName, number>> {
  const w = Math.min(1, Math.max(0, weight));
  const map = VISEME_MORPHS[viseme] ?? {};
  const out: Partial<Record<ArkitShapeName, number>> = {};
  for (const shape of Object.keys(map) as ArkitShapeName[]) {
    out[shape] = Math.min(1, Math.max(0, (map[shape] ?? 0) * w));
  }
  return out;
}

/**
 * Explicit neutral reset (Req 35.2): every mouth-channel shape → 0.
 * Used on voice interrupt/cancel/error/end — NOT a damp, an assignment,
 * so a barge-in can't leave a half-open jaw behind.
 */
export function neutralMouthTargets(): Record<ArkitShapeName, number> {
  const out = {} as Record<ArkitShapeName, number>;
  for (const shape of MOUTH_CHANNEL_SHAPES) out[shape] = 0;
  return out;
}

// ---------------------------------------------------------------------------
// Phoneme channel (feex-sorl-avatar-v2, Req 7.3)
// ---------------------------------------------------------------------------

/**
 * Phoneme-channel variant of mouthTargetsForViseme: same bounded [0,1]
 * contract and mouth-channel-only scope, but resolves through the
 * per-mesh phoneme index map (`resolvePhonemeIndices` output) so callers
 * can write `morphTargetInfluences` directly.
 *
 * @returns morph-target INDEX → weight, for phoneme shapes this mesh has.
 */
export function mouthTargetsForVisemePhoneme(
  viseme: VisemeClass,
  weight: number,
  indices: Partial<Record<PhonemeMorphName, number>>,
): Partial<Record<number, number>> {
  const named = phonemeTargetsForViseme(viseme, weight);
  const out: Partial<Record<number, number>> = {};
  for (const [name, w] of Object.entries(named) as [PhonemeMorphName, number][]) {
    const idx = indices[name];
    if (idx !== undefined) out[idx] = w;
  }
  return out;
}

/**
 * Neutral reset for the phoneme channel on one mesh — every resolvable
 * phoneme index → 0. Assignment semantics, same as neutralMouthTargets.
 */
export function neutralPhonemeIndexTargets(
  indices: Partial<Record<PhonemeMorphName, number>>,
): Partial<Record<number, number>> {
  const out: Partial<Record<number, number>> = {};
  for (const shape of PHONEME_MOUTH_SHAPES) {
    const idx = indices[shape];
    if (idx !== undefined) out[idx] = 0;
  }
  return out;
}
