/**
 * phoneme-morphs.ts — AvatarSDK v2 phoneme-viseme morph contract
 * (spec feex-sorl-avatar-v2, Req 7.1/7.3, design §7).
 *
 * The v2 character GLB (`feex-character-avatarsdk-v2.glb`) ships 15 real
 * phoneme shapes on AvatarHead/teeth/lashes — `CH DD E FF PP RR SS TH aa
 * ih kk nn oh ou sil` — verified by verify-feex-sorl-v2-assets.mjs. This
 * module maps the existing `VisemeClass` timeline onto those shapes so the
 * mouth channel can drive true phoneme poses instead of the v1 ARKit
 * blend (voice-morphs.ts, which stays the fallback for the v1 rig).
 *
 * `PHONEME_VISEME_MAP` gives ORDERED phoneme candidates per class — the
 * first present name wins at resolve time, later entries are fallbacks.
 * Multi-phoneme coarticulation blends are a post-activation refinement;
 * the contract surface (bounded weights, explicit neutral reset,
 * capability probe) is stable either way.
 */

import type { VisemeClass } from "./viseme";

/** The 15 phoneme morph names shipped by the v2 AvatarSDK export. */
export const PHONEME_MORPH_NAMES = [
  "CH", "DD", "E", "FF", "PP", "RR", "SS", "TH",
  "aa", "ih", "kk", "nn", "oh", "ou", "sil",
] as const;

export type PhonemeMorphName = (typeof PHONEME_MORPH_NAMES)[number];

/**
 * VisemeClass → ordered phoneme morph candidates. `sil` is the
 * closed/silent shape and doubles as REST. `DD`, `RR`, `TH`, `kk` are
 * declared for future consonant detail but no VisemeClass drives them yet.
 */
export const PHONEME_VISEME_MAP: Record<VisemeClass, readonly PhonemeMorphName[]> = {
  AA: ["aa"],
  E: ["E"],
  I: ["ih"],
  O: ["oh"],
  U: ["ou"],
  PP: ["PP"],
  FF: ["FF"],
  SS: ["SS"],
  CH: ["CH"],
  NN: ["nn"],
  REST: ["sil"],
};

/** Union of every phoneme shape the viseme map can produce — the reset set. */
export const PHONEME_MOUTH_SHAPES: readonly PhonemeMorphName[] = [
  "aa", "E", "ih", "oh", "ou", "PP", "FF", "SS", "CH", "nn", "sil",
];

/**
 * Capability probe (Req 7.2): true when the loaded character exposes the
 * phoneme set. Runtime wiring uses this to choose the phoneme mouth
 * channel over the v1 ARKit VISEME_MORPHS path — never hardcoded.
 */
export function hasPhonemeVisemes(morphNames: Iterable<string>): boolean {
  const present = new Set(morphNames);
  const required = ["aa", "ih", "oh", "ou", "PP", "FF", "SS", "CH", "nn", "sil"] as const;
  return required.every((n) => present.has(n));
}

/**
 * Resolve phoneme morph names to per-mesh morph-target indices.
 *
 * @param morphTargetDictionary three.js `morphTargetDictionary` for one
 *   mesh (morph name → index). Names absent from the dictionary are
 *   skipped — a mesh may carry only a subset of the 15 phonemes.
 * @returns phoneme name → index for the candidates this mesh actually has.
 */
export function resolvePhonemeIndices(
  morphTargetDictionary: Record<string, number>,
): Partial<Record<PhonemeMorphName, number>> {
  const out: Partial<Record<PhonemeMorphName, number>> = {};
  for (const name of PHONEME_MORPH_NAMES) {
    const idx = morphTargetDictionary[name];
    if (typeof idx === "number") out[name] = idx;
  }
  return out;
}

/**
 * Morph weights for one viseme frame on the phoneme channel, bounded to
 * [0,1]. Primary candidate drives at 0.9·weight; ordered fallbacks at
 * 0.5·weight so a missing primary still produces a shaped mouth.
 */
export function phonemeTargetsForViseme(
  viseme: VisemeClass,
  weight: number,
): Partial<Record<PhonemeMorphName, number>> {
  const w = Math.min(1, Math.max(0, weight));
  const candidates = PHONEME_VISEME_MAP[viseme] ?? [];
  const out: Partial<Record<PhonemeMorphName, number>> = {};
  candidates.forEach((shape, i) => {
    out[shape] = Math.min(1, Math.max(0, (i === 0 ? 0.9 : 0.5) * w));
  });
  return out;
}

/**
 * Explicit neutral reset for the phoneme channel — every shape the map
 * can write → 0. Mirrors neutralMouthTargets(); an assignment, not a damp.
 */
export function neutralPhonemeTargets(): Record<PhonemeMorphName, number> {
  const out = {} as Record<PhonemeMorphName, number>;
  for (const shape of PHONEME_MOUTH_SHAPES) out[shape] = 0;
  return out;
}
