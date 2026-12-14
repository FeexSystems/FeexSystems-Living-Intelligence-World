/**
 * sorl-v2-maps.test.mjs — drift + coverage guards for sorl-v2-maps.json.
 *
 * 1. contractBoneMap must deep-equal AVATAR_SDK_CONTRACT_BONE_MAP (the JSON
 *    is a build-time mirror; the TS map stays canonical).
 * 2. clipNameMap must cover every clip FBX in incoming-manifest.json exactly
 *    once (excluding avatar.fbx / model.fbx / non-FBX entries).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { AVATAR_SDK_CONTRACT_BONE_MAP } from "../../../client/lib/lab/avatarsdk-persona-map";
import { SORL_V2_MAPS, INCOMING_DIR } from "./sorl-v2-common.mjs";

describe("contractBoneMap drift guard", () => {
  it("deep-equals AVATAR_SDK_CONTRACT_BONE_MAP", () => {
    expect(SORL_V2_MAPS.contractBoneMap).toEqual(AVATAR_SDK_CONTRACT_BONE_MAP);
  });
});

describe("clipNameMap coverage", () => {
  const manifest = JSON.parse(
    readFileSync(path.join(INCOMING_DIR, "incoming-manifest.json"), "utf8"),
  );
  const clipFiles = manifest.files
    .map((f) => f.file)
    .filter((f) => /\.fbx$/i.test(f))
    .filter((f) => !SORL_V2_MAPS.excludedSources[f])
    .map((f) => f.replace(/\.fbx$/i, ""));

  it("covers every clip source exactly once", () => {
    const mapKeys = Object.keys(SORL_V2_MAPS.clipNameMap).sort();
    expect([...clipFiles].sort()).toEqual(mapKeys);
  });

  it("produces unique snake_case ids", () => {
    const ids = Object.values(SORL_V2_MAPS.clipNameMap);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9_]+$/);
  });

  it("clip count is 24 (17 gesture + 7 UAL)", () => {
    expect(clipFiles.length).toBe(24);
  });
});
