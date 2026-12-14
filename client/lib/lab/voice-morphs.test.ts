import { describe, expect, it } from "vitest";

import {
  mouthTargetsForViseme,
  mouthTargetsForVisemePhoneme,
  neutralMouthTargets,
  neutralPhonemeIndexTargets,
} from "./voice-morphs";
import { resolvePhonemeIndices } from "./phoneme-morphs";
import { resolveMorphIndices } from "@/components/arkitMorphMapper";

/** Mock v2 mesh dictionary: ARKit + phoneme shapes coexisting. */
const V2_MESH_DICT = {
  jawOpen: 0,
  eyeBlinkLeft: 1,
  mouthSmileLeft: 2,
  aa: 10,
  ih: 11,
  sil: 12,
  SS: 13,
};

describe("mouthTargetsForVisemePhoneme", () => {
  it("resolves viseme weights to the mesh's phoneme indices", () => {
    const indices = resolvePhonemeIndices(V2_MESH_DICT);
    const targets = mouthTargetsForVisemePhoneme("AA", 1, indices);
    expect(targets[10]).toBeCloseTo(0.9); // aa
    expect(targets[11]).toBeUndefined(); // ih not driven by AA
  });

  it("returns empty when the mesh has no phoneme indices (v1 path unchanged)", () => {
    const v1Dict = { jawOpen: 0, mouthSmileLeft: 1, eyeBlinkLeft: 2 };
    const indices = resolvePhonemeIndices(v1Dict);
    expect(indices).toEqual({});
    expect(mouthTargetsForVisemePhoneme("AA", 1, indices)).toEqual({});
    // ARKit path still produces jawOpen for the same viseme.
    expect(mouthTargetsForViseme("AA", 1).jawOpen).toBeCloseTo(0.85);
  });

  it("bounds weights to [0,1]", () => {
    const indices = resolvePhonemeIndices(V2_MESH_DICT);
    const t = mouthTargetsForVisemePhoneme("SS", 2, indices);
    expect(t[13]).toBeLessThanOrEqual(1);
    const t2 = mouthTargetsForVisemePhoneme("SS", -1, indices);
    expect(t2[13]).toBe(0);
  });
});

describe("neutralPhonemeIndexTargets", () => {
  it("zeroes every phoneme index the mesh resolved", () => {
    const indices = resolvePhonemeIndices(V2_MESH_DICT);
    const neutral = neutralPhonemeIndexTargets(indices);
    expect(neutral[10]).toBe(0);
    expect(neutral[11]).toBe(0);
    expect(neutral[12]).toBe(0);
    expect(neutral[13]).toBe(0);
    // Shapes absent from the dictionary are not emitted.
    expect(Object.keys(neutral)).toHaveLength(4);
  });

  it("v1 ARKit neutral reset is unchanged", () => {
    const neutral = neutralMouthTargets();
    expect(neutral.jawOpen).toBe(0);
    expect(neutral.mouthSmileLeft).toBe(0);
  });
});

describe("mesh resolution parity", () => {
  it("v2 mesh resolves BOTH arkit and phoneme channels", () => {
    const arkit = resolveMorphIndices(V2_MESH_DICT);
    const phoneme = resolvePhonemeIndices(V2_MESH_DICT);
    expect(arkit.jawOpen).toBe(0);
    expect(arkit.eyeBlinkLeft).toBe(1);
    expect(phoneme.aa).toBe(10);
    expect(phoneme.sil).toBe(12);
  });
});
