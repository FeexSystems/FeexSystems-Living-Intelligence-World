import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

import { SORL_ANIMATION_CLIPS, type SorlAnimation } from "./animation-contract";
import {
  getActiveSorlAnimationClips,
  SORL_V2_ANIMATION_CLIPS,
  SORL_V2_CLIP_IDS,
  SORL_V2_CLIPS,
  type SorlV2ClipId,
} from "./avatarsdk-v2-clips";
import { LAB_CHARACTER_ASSETS } from "./lab-manifest";

const MANIFEST_PATH = path.resolve(
  __dirname,
  "../../../assets/feex-sorl/character/v2/clip-manifest.json",
);

interface ManifestClip {
  id: string;
  glbName?: string;
  sourceFile: string;
  sourceSha256: string;
  durationSec: number;
  fps: number;
  loop: string;
  trackCount: number;
  contractTrackCount: number;
  status: string;
}

function manifestClips(): ManifestClip[] {
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
  return manifest.clips ?? [];
}

function manifestClipIds(): Set<string> {
  return new Set(manifestClips().filter((c) => c.status === "ok").map((c) => c.glbName ?? c.id));
}

describe("SORL_V2_CLIPS", () => {
  it("mirrors every ok clip in clip-manifest.json (drift guard)", () => {
    const okIds = manifestClips()
      .filter((c) => c.status === "ok")
      .map((c) => c.glbName ?? c.id)
      .sort();
    expect(Object.keys(SORL_V2_CLIPS).sort()).toEqual(okIds);
  });

  it("meta fields match the manifest for every clip", () => {
    for (const c of manifestClips()) {
      const id = c.glbName ?? c.id;
      const meta = SORL_V2_CLIPS[id];
      expect(meta, `missing meta for ${id}`).toBeTruthy();
      expect(meta.sourceFile).toBe(c.sourceFile);
      expect(meta.sourceSha256).toBe(c.sourceSha256);
      expect(meta.durationSec).toBeCloseTo(c.durationSec, 3);
      expect(meta.fps).toBe(c.fps);
      expect(meta.loop).toBe(c.loop);
      expect(meta.trackCount).toBe(c.trackCount);
      expect(meta.contractTrackCount).toBe(c.contractTrackCount);
      expect(meta.status).toBe(c.status);
    }
  });
});

describe("SORL_V2_CLIP_IDS", () => {
  it("contains exactly the ok manifest clip ids", () => {
    expect(new Set<string>(SORL_V2_CLIP_IDS)).toEqual(manifestClipIds());
  });
});

describe("SORL_V2_ANIMATION_CLIPS", () => {
  it("only fills the design-verified states (partial map)", () => {
    // Design honest-alias table: only these five are verified.
    expect(SORL_V2_ANIMATION_CLIPS.Idle).toBe("idle");
    expect(SORL_V2_ANIMATION_CLIPS.Walk).toBe("walking");
    expect(SORL_V2_ANIMATION_CLIPS.Talk).toBe("talking");
    expect(SORL_V2_ANIMATION_CLIPS.Speak).toBe("talking");
    expect(SORL_V2_ANIMATION_CLIPS.Inspect).toBe("inspecting");
    // Review-pending states must stay unfilled → idle fallback.
    for (const s of ["Greet", "Acknowledge", "Point", "Think", "Run", "TurnLeft", "PickUp", "Place"] as SorlAnimation[]) {
      expect(SORL_V2_ANIMATION_CLIPS[s], `${s} should stay unfilled pending review`).toBeUndefined();
    }
  });

  it("only maps to clip ids that exist in the v2 GLB manifest", () => {
    const valid = manifestClipIds();
    for (const [state, clip] of Object.entries(SORL_V2_ANIMATION_CLIPS)) {
      expect(valid.has(clip as SorlV2ClipId), `${state} -> ${clip}`).toBe(true);
    }
  });
});

describe("getActiveSorlAnimationClips", () => {
  it("returns the v1 map while the v2 asset is inactive/absent", () => {
    const v2 = LAB_CHARACTER_ASSETS.find((a) => a.id === "feex-character-avatarsdk-v2");
    if (v2) expect(v2.active).toBe(false);
    expect(getActiveSorlAnimationClips()).toBe(SORL_ANIMATION_CLIPS);
  });

  it("every state resolves to a real clip id under either map", () => {
    const clips = getActiveSorlAnimationClips();
    const states = Object.keys(SORL_ANIMATION_CLIPS) as SorlAnimation[];
    for (const s of states) {
      expect(typeof clips[s]).toBe("string");
      expect(clips[s].length).toBeGreaterThan(0);
    }
  });
});
