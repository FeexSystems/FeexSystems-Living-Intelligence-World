#!/usr/bin/env node
/**
 * bake-feex-sorl-v2-clips.mjs — feex-sorl-avatar-v2 Phase 3.
 *
 * For every clip source in sorl-v2-maps.json clipNameMap:
 *   sha256 guard -> loadFbx (fbx2gltf fallback for FBXLoader-incompatible
 *   files) -> select the single non-stray take -> semantic rename ->
 *   contract-bone track rewrite -> skeleton coverage check -> clip manifest.
 *
 * Then merges all baked clips onto the converted avatar skeleton and exports
 * feex-character-avatarsdk-v2.merged.glb (textures re-injected).
 *
 * Spec: .claude/specs/feex-sorl-avatar-v2 (Req 3.x, 4.x, 5.x, 8.5).
 */

import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const require = createRequire(import.meta.url);
const fbx2gltf = require("@cocos/fbx2gltf");
import {
  INCOMING_DIR,
  V2_OUT_DIR,
  installNodeShims,
  loadFbx,
  loadIncomingManifest,
  assertListedSource,
  selectClipTake,
  rewriteClipTracks,
  renameSceneBones,
  collectMaterialTextures,
  stripTextures,
  exportGlbBinary,
  injectGlbTextures,
  SORL_V2_MAPS,
} from "./lib/sorl-v2-common.mjs";

const CHARACTER_FBX = "avatar.fbx";
const MERGED_NAME = "feex-character-avatarsdk-v2.merged.glb";
const CLIP_MANIFEST_NAME = "clip-manifest.json";
const BAKED_REPORT_NAME = "bake-report.json";
const FRAME_TOLERANCE_S = 1 / 30;

// 19 contract joints (client/lib/lab/avatarsdk-persona-map.ts CONTRACT_JOINTS).
const CONTRACT_JOINTS = new Set([
  "hips", "spine", "chest", "neck", "head",
  "clavicle_L", "upperarm_L", "forearm_L", "hand_L",
  "clavicle_R", "upperarm_R", "forearm_R", "hand_R",
  "thigh_L", "shin_L", "foot_L",
  "thigh_R", "shin_R", "foot_R",
]);

const report = {
  spec: "feex-sorl-avatar-v2",
  phase: "bake-clips",
  generatedAt: new Date().toISOString(),
  clips: [],
  failures: [],
};
const clipManifest = {
  spec: "feex-sorl-avatar-v2",
  generatedAt: report.generatedAt,
  clips: [],
};

const bakedClips = new Map(); // clipId -> THREE.AnimationClip

// ---------------------------------------------------------------------------
// Skeleton names for coverage checks (from Phase 2 conversion)
// ---------------------------------------------------------------------------

const skeletonNames = new Set(
  JSON.parse(readFileSync(path.join(V2_OUT_DIR, "skeleton-names.json"), "utf8")).names,
);

function clipStats(clip) {
  const nodeNames = new Set(clip.tracks.map((t) => t.name.split(".")[0]));
  const contractTracks = clip.tracks.filter((t) =>
    CONTRACT_JOINTS.has(t.name.split(".")[0]),
  ).length;
  return { trackCount: clip.tracks.length, contractTrackCount: contractTracks, nodeCount: nodeNames.size };
}

async function loadAnimationsViaFbx2Gltf(fileName, clipId) {
  const tmpGlb = path.join(V2_OUT_DIR, `.tmp-${clipId}.glb`);
  await fbx2gltf(path.join(INCOMING_DIR, fileName), tmpGlb);
  const buf = readFileSync(tmpGlb);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  installNodeShims();
  return new Promise((resolve, reject) => {
    new GLTFLoader().parse(ab, "", (g) => resolve(g.animations ?? []), reject);
  });
}

// ---------------------------------------------------------------------------
// Per-file bake
// ---------------------------------------------------------------------------

const stems = Object.keys(SORL_V2_MAPS.clipNameMap);

for (const stem of stems) {
  const fileName = `${stem}.fbx`;
  const clipId = SORL_V2_MAPS.clipNameMap[stem];
  const base = {
    id: clipId,
    glbName: clipId,
    sourceFile: fileName,
    status: "ok",
  };

  let sourceEntry;
  try {
    sourceEntry = assertListedSource(fileName, { allowParseError: true });
  } catch (err) {
    clipManifest.clips.push({ ...base, status: "unavailable", reason: `guard: ${err.message}` });
    report.failures.push(`${fileName}: ${err.message}`);
    continue;
  }
  base.sourceSha256 = sourceEntry.sha256;

  let animations = null;
  let loadMethod = "fbxloader";
  try {
    animations = loadFbx(path.join(INCOMING_DIR, fileName)).animations;
  } catch (err) {
    try {
      animations = await loadAnimationsViaFbx2Gltf(fileName, clipId);
      loadMethod = "fbx2gltf";
    } catch (fallbackErr) {
      clipManifest.clips.push({
        ...base,
        status: "unavailable",
        reason: `FBXLoader: ${err.message}; fbx2gltf fallback: ${fallbackErr.message}`,
      });
      report.failures.push(`${fileName}: both loaders failed`);
      continue;
    }
  }

  const candidates = selectClipTake(animations);
  if (candidates.length !== 1) {
    clipManifest.clips.push({
      ...base,
      status: "unavailable",
      reason: `expected exactly 1 non-stray take, got ${candidates.length}`,
      loadMethod,
    });
    report.failures.push(`${fileName}: ${candidates.length} candidate takes`);
    continue;
  }

  const take = candidates[0];
  const manifestAnims = sourceEntry.animations ?? [];
  const expectedDur = manifestAnims.find((a) => a.name !== "Male_Animation_Walk")?.durationSec;
  const durationOk =
    expectedDur == null || Math.abs(take.duration - expectedDur) <= FRAME_TOLERANCE_S;

  const baked = rewriteClipTracks(
    new THREE.AnimationClip(clipId, take.duration, take.tracks, take.blendMode),
  );

  const stats = clipStats(baked);
  const missingNodes = [...new Set(baked.tracks.map((t) => t.name.split(".")[0]))]
    .filter((n) => !skeletonNames.has(n));
  if (missingNodes.length) {
    report.failures.push(`${fileName}: tracks reference nodes absent from skeleton: ${missingNodes.join(",")}`);
  }

  const entry = {
    ...base,
    durationSec: +take.duration.toFixed(3),
    expectedDurationSec: expectedDur ?? null,
    durationOk,
    fps: 30,
    loop: clipId === "talking_at_watercooler" ? "candidate" : "once",
    loopCandidate: clipId === "talking_at_watercooler",
    trackCount: stats.trackCount,
    contractTrackCount: stats.contractTrackCount,
    nodeCount: stats.nodeCount,
    loadMethod,
    missingSkeletonNodes: missingNodes,
  };
  if (!durationOk) {
    entry.status = "unavailable";
    entry.reason = `duration ${take.duration.toFixed(3)}s != manifest ${expectedDur}s (>1 frame @30fps)`;
    report.failures.push(`${fileName}: duration mismatch`);
  } else {
    bakedClips.set(clipId, baked);
  }
  clipManifest.clips.push(entry);
}

// ---------------------------------------------------------------------------
// Merge baked clips onto avatar skeleton -> single GLB
// ---------------------------------------------------------------------------

const avatar = loadFbx(path.join(INCOMING_DIR, CHARACTER_FBX));
avatar.animations = [];
renameSceneBones(avatar);
const matTex = collectMaterialTextures(avatar);
stripTextures(avatar);
avatar.animations = [...bakedClips.values()];

const mergedRaw = await exportGlbBinary(avatar, { animations: avatar.animations });
const mergedTex = await injectGlbTextures(Buffer.from(mergedRaw), matTex);

mkdirSync(V2_OUT_DIR, { recursive: true });
writeFileSync(path.join(V2_OUT_DIR, MERGED_NAME), mergedTex);
writeFileSync(path.join(V2_OUT_DIR, CLIP_MANIFEST_NAME), JSON.stringify(clipManifest, null, 1));
writeFileSync(path.join(V2_OUT_DIR, BAKED_REPORT_NAME), JSON.stringify(report, null, 1));

const ok = clipManifest.clips.filter((c) => c.status === "ok").length;
const un = clipManifest.clips.filter((c) => c.status !== "ok").length;
console.log(`clips: ${ok} ok, ${un} unavailable`);
console.log(`merged GLB: ${(mergedTex.length / 1048576).toFixed(1)} MB -> ${MERGED_NAME}`);
if (report.failures.length) {
  console.log("warnings:");
  report.failures.forEach((f) => console.log("  -", f));
}
