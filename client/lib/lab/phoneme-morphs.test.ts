import { describe, expect, it } from "vitest";

import {
  hasPhonemeVisemes,
  neutralPhonemeTargets,
  PHONEME_MORPH_NAMES,
  PHONEME_MOUTH_SHAPES,
  PHONEME_VISEME_MAP,
  phonemeTargetsForViseme,
  resolvePhonemeIndices,
} from "./phoneme-morphs";
import type { VisemeClass } from "./viseme";

const ALL_CLASSES: VisemeClass[] = [
  "AA", "E", "I", "O", "U", "PP", "FF", "SS", "CH", "NN", "REST",
];

describe("PHONEME_MORPH_NAMES", () => {
  it("contains the 15 AvatarSDK v2 phoneme shapes", () => {
    expect(PHONEME_MORPH_NAMES).toHaveLength(15);
    for (const n of ["aa", "ih", "oh", "ou", "sil", "CH", "SS"]) {
      expect(PHONEME_MORPH_NAMES).toContain(n);
    }
  });
});

describe("PHONEME_VISEME_MAP", () => {
  it("covers every VisemeClass with >=1 phoneme candidate", () => {
    for (const cls of ALL_CLASSES) {
      expect(PHONEME_VISEME_MAP[cls]?.length, `missing map for ${cls}`).toBeGreaterThan(0);
    }
  });

  it("only references declared phoneme morph names", () => {
    const valid = new Set<string>(PHONEME_MORPH_NAMES);
    for (const [cls, candidates] of Object.entries(PHONEME_VISEME_MAP)) {
      for (const name of candidates) {
        expect(valid.has(name), `${cls} -> ${name}`).toBe(true);
      }
    }
  });
});

describe("resolvePhonemeIndices", () => {
  it("maps present phoneme names to their morph indices", () => {
    const dict = { aa: 3, jawOpen: 0, sil: 7, mouthSmileLeft: 1 };
    const resolved = resolvePhonemeIndices(dict);
    expect(resolved.aa).toBe(3);
    expect(resolved.sil).toBe(7);
    expect(resolved.jawOpen).toBeUndefined();
    expect(resolved.ih).toBeUndefined();
  });

  it("returns empty on a v1 ARKit-only dictionary", () => {
    expect(resolvePhonemeIndices({ jawOpen: 0, mouthSmileLeft: 1 })).toEqual({});
  });
});

describe("phonemeTargetsForViseme", () => {
  it("scales weights into [0,1] and clamps input", () => {
    const t = phonemeTargetsForViseme("AA", 0.5);
    expect(t.aa).toBeCloseTo(0.45);
    expect(phonemeTargetsForViseme("AA", 2).aa).toBeLessThanOrEqual(1);
    expect(phonemeTargetsForViseme("AA", -1).aa).toBe(0);
  });

  it("REST drives the sil shape", () => {
    expect(phonemeTargetsForViseme("REST", 1).sil).toBeCloseTo(0.9);
  });
});

describe("neutralPhonemeTargets", () => {
  it("zeroes every shape the map can write", () => {
    const n = neutralPhonemeTargets();
    for (const shape of PHONEME_MOUTH_SHAPES) {
      expect(n[shape]).toBe(0);
    }
  });
});

describe("hasPhonemeVisemes", () => {
  it("is true when the GLB exposes the phoneme set", () => {
    expect(hasPhonemeVisemes([...PHONEME_MORPH_NAMES, "jawOpen"])).toBe(true);
  });

  it("is false for the v1 ARKit-only morph set", () => {
    expect(hasPhonemeVisemes(["jawOpen", "mouthSmileLeft", "eyeBlinkLeft"])).toBe(false);
  });

  it("is false on an empty set", () => {
    expect(hasPhonemeVisemes([])).toBe(false);
  });
});
