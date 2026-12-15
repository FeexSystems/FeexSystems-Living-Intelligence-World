/**
 * sorl-v2-common.test.mjs — unit tests for the feex-sorl-avatar-v2
 * authoring library (spec .claude/specs/feex-sorl-avatar-v2, task 1.4).
 * Runs under the `authoring` vitest project (node environment).
 */

import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  mapBoneName,
  rewriteClipTracks,
  selectClipTake,
  readGlb,
  writeGlb,
  assertListedSource,
  sha256Buffer,
  INCOMING_DIR,
  SORL_V2_MAPS,
} from "./sorl-v2-common.mjs";

describe("mapBoneName", () => {
  it("renames contract joints", () => {
    expect(mapBoneName("Hips")).toBe("hips");
    expect(mapBoneName("Spine2")).toBe("chest");
    expect(mapBoneName("LeftArm")).toBe("upperarm_L");
    expect(mapBoneName("RightUpLeg")).toBe("thigh_R");
  });

  it("keeps original name for null-mapped auxiliary bones", () => {
    expect(mapBoneName("Spine1")).toBe("Spine1");
    expect(mapBoneName("Neck1")).toBe("Neck1");
    expect(mapBoneName("LeftForeArm1")).toBe("LeftForeArm1");
    expect(mapBoneName("LeftEye")).toBe("LeftEye");
    expect(mapBoneName("LeftToeBase")).toBe("LeftToeBase");
  });

  it("passes through unmapped names (fingers, AvatarRoot, contract names)", () => {
    expect(mapBoneName("LeftHandThumb1")).toBe("LeftHandThumb1");
    expect(mapBoneName("AvatarRoot")).toBe("AvatarRoot");
    expect(mapBoneName("hips")).toBe("hips");
  });
});

describe("rewriteClipTracks", () => {
  const makeClip = () => new THREE.AnimationClip("test", 1, [
    new THREE.VectorKeyframeTrack("Hips.position", [0, 1], [0, 0, 0, 0, 0, 1]),
    new THREE.QuaternionKeyframeTrack("LeftArm.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    new THREE.VectorKeyframeTrack("LeftHandThumb1.position", [0], [0, 0, 0]),
  ]);

  it("rewrites node names through the contract map", () => {
    const out = rewriteClipTracks(makeClip());
    const names = out.tracks.map((t) => t.name).sort();
    expect(names).toEqual([
      "LeftHandThumb1.position",
      "hips.position",
      "upperarm_L.quaternion",
    ]);
  });

  it("preserves track data", () => {
    const out = rewriteClipTracks(makeClip());
    const hips = out.tracks.find((t) => t.name === "hips.position");
    expect(Array.from(hips.times)).toEqual([0, 1]);
    expect(hips.values.length).toBe(6);
  });

  it("throws on unparseable track names", () => {
    const track = new THREE.VectorKeyframeTrack("Hips.position", [0], [0, 0, 0]);
    track.name = "!!!";
    const bad = new THREE.AnimationClip("bad", 1, [track]);
    expect(() => rewriteClipTracks(bad)).toThrow();
  });
});

describe("selectClipTake", () => {
  it("drops stray takes and returns candidates", () => {
    const clips = [
      new THREE.AnimationClip("mixamo.com", 1, []),
      new THREE.AnimationClip("Male_Animation_Walk", 1, []),
    ];
    const out = selectClipTake(clips);
    expect(out.map((c) => c.name)).toEqual(["mixamo.com"]);
  });
});

describe("readGlb/writeGlb roundtrip", () => {
  it("round-trips a minimal GLB", () => {
    const json = { asset: { version: "2.0" }, buffers: [{ byteLength: 4 }] };
    const bin = Buffer.from([1, 2, 3, 4]);
    const glb = writeGlb(json, bin);
    const back = readGlb(glb);
    expect(back.json.asset.version).toBe("2.0");
    expect(Buffer.from(back.bin)).toEqual(bin);
  });
});

describe("assertListedSource", () => {
  const withTmpDir = (fn) => {
    const dir = mkdtempSync(path.join(tmpdir(), "sorl-v2-src-"));
    try {
      return fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("accepts a manifest-listed file with matching sha256", () => {
    withTmpDir((dir) => {
      const bytes = Buffer.from("fake fbx bytes");
      writeFileSync(path.join(dir, "idle.fbx"), bytes);
      writeFileSync(
        path.join(dir, "incoming-manifest.json"),
        JSON.stringify({
          files: [{ file: "idle.fbx", sha256: sha256Buffer(bytes) }],
        }),
      );
      const entry = assertListedSource("idle.fbx", { dir });
      expect(entry.file).toBe("idle.fbx");
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  it("rejects a sha256 mismatch", () => {
    withTmpDir((dir) => {
      writeFileSync(path.join(dir, "idle.fbx"), Buffer.from("actual bytes"));
      writeFileSync(
        path.join(dir, "incoming-manifest.json"),
        JSON.stringify({
          files: [{ file: "idle.fbx", sha256: "0".repeat(64) }],
        }),
      );
      expect(() => assertListedSource("idle.fbx", { dir })).toThrow(/sha256 mismatch/);
    });
  });

  it("rejects unlisted filenames (fail closed)", () => {
    expect(() => assertListedSource("not-a-real-file.fbx", { dir: INCOMING_DIR })).toThrow(
      /not listed/,
    );
  });
});

describe("sorl-v2-maps.json shape", () => {
  it("has stray take list and clip map", () => {
    expect(SORL_V2_MAPS.strayTakes).toContain("Male_Animation_Walk");
    expect(SORL_V2_MAPS.clipNameMap.Waving).toBe("waving");
    expect(SORL_V2_MAPS.excludedSources["model.fbx"]).toBeTruthy();
  });
});
