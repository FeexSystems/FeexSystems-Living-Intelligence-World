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
  it("fills verified states + owner-reviewed aliases only (partial map)", () => {
    // Verified at bake + owner visual review 2026-12-14.
    expect(SORL_V2_ANIMATION_CLIPS.Idle).toBe("idle");
    expect(SORL_V2_ANIMATION_CLIPS.Walk).toBe("walking");
    expect(SORL_V2_ANIMATION_CLIPS.Talk).toBe("talking");
    expect(SORL_V2_ANIMATION_CLIPS.Speak).toBe("talking");
    expect(SORL_V2_ANIMATION_CLIPS.Inspect).toBe("inspecting");
    // Review picks: Greet/Acknowledge → acknowledging, Point → pointing.
    expect(SORL_V2_ANIMATION_CLIPS.Greet).toBe("acknowledging");
    expect(SORL_V2_ANIMATION_CLIPS.Acknowledge).toBe("acknowledging");
    expect(SORL_V2_ANIMATION_CLIPS.Point).toBe("pointing");
    // Agent-recommended fills, 2026-12-15 (owner delegated pick) + Phase L2 Operate.
    expect(SORL_V2_ANIMATION_CLIPS.Operate).toBe("helping_out");
    expect(SORL_V2_ANIMATION_CLIPS.TurnLeft).toBe("left_turn_90");
    expect(SORL_V2_ANIMATION_CLIPS.TurnRight).toBe("right_turn_90");
    expect(SORL_V2_ANIMATION_CLIPS.PickUp).toBe("picking_up_object");
    expect(SORL_V2_ANIMATION_CLIPS.Place).toBe("picking_up_object");
    expect(SORL_V2_ANIMATION_CLIPS.Think).toBe("searching_files_high");
    expect(SORL_V2_ANIMATION_CLIPS.Explain).toBe("helping_out");
    expect(SORL_V2_ANIMATION_CLIPS.ObserveScreen).toBe("look_around");
    expect(SORL_V2_ANIMATION_CLIPS.HeadShake).toBe("cocky_head_turn");
    expect(SORL_V2_ANIMATION_CLIPS.Nod).toBe("acknowledging");
    // States with no honest clip stay unfilled → idle fallback.
    for (const s of ["Run", "Listen", "Unavailable", "Type", "Reach"] as SorlAnimation[]) {
      expect(SORL_V2_ANIMATION_CLIPS[s], `${s} should stay unfilled — no honest clip`).toBeUndefined();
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
  it("returns the v2 map now that feex-character-avatarsdk-v2 is active", () => {
    const active = LAB_CHARACTER_ASSETS.find((a) => a.active);
    expect(active?.id).toBe("feex-character-avatarsdk-v2");
    const clips = getActiveSorlAnimationClips();
    expect(clips.Idle).toBe("idle");
    expect(clips.Walk).toBe("walking");
    expect(clips.Greet).toBe("acknowledging");
    // Unfilled v2 states resolve to the v2 idle clip, never a v1 name.
    expect(clips.Run).toBe("idle");
    expect(clips.Type).toBe("idle");
    // Filled states resolve to their v2 clip ids.
    expect(clips.Operate).toBe("helping_out");
    expect(clips.PickUp).toBe("picking_up_object");
    expect(clips.TurnLeft).toBe("left_turn_90");
    expect(clips.Nod).toBe("acknowledging");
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
