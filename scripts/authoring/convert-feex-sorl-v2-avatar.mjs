#!/usr/bin/env node
/**
 * convert-feex-sorl-v2-avatar.mjs — feex-sorl-avatar-v2 Phase 2.
 *
 * Converts the staged AvatarSDK v2 persona (assets/feex-sorl/character/
 * incoming/avatar.fbx) into a verified raw GLB:
 *   assets/feex-sorl/character/v2/feex-character-avatarsdk-v2.raw.glb
 *   assets/feex-sorl/character/v2/skeleton-names.json
 *   assets/feex-sorl/character/v2/conversion-report.json
 *
 * Fail-closed: sha256 guard vs incoming-manifest.json, fidelity gate on the
 * exported GLB (mesh/vertex/morph/skin/image counts + phoneme targetNames).
 * Spec: .claude/specs/feex-sorl-avatar-v2 (Req 1.2, 1.4, 1.5, 2.1–2.5).
 */

import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import * as THREE from "three";
import {
  INCOMING_DIR,
  V2_OUT_DIR,
  installNodeShims,
  loadFbx,
  loadIncomingManifest,
  assertListedSource,
  mapBoneName,
  collectMaterialTextures,
  stripTextures,
  exportGlbBinary,
  injectGlbTextures,
  readGlb,
  sha256Buffer,
} from "./lib/sorl-v2-common.mjs";

const CHARACTER_FBX = "avatar.fbx";
const RAW_GLB_NAME = "feex-character-avatarsdk-v2.raw.glb";

// Fidelity expectations (verified during spec mining, 2026-12-14).
const EXPECTED = {
  meshNames: [
    "AvatarBody", "AvatarHead", "AvatarEyelashes", "AvatarTeethUpper",
    "AvatarTeethLower", "AvatarLeftEyeball", "AvatarRightEyeball",
    "haircut", "outfit",
  ],
  totalVertices: 169998,
  morphTargetSets: 298, // exporter may differ slightly — recorded, gate is >=
  imageCount: 13,
  phonemes: ["CH", "DD", "E", "FF", "PP", "RR", "SS", "TH", "aa", "ih", "kk", "nn", "oh", "ou", "sil"],
};

const report = {
  spec: "feex-sorl-avatar-v2",
  phase: "convert-avatar",
  generatedAt: new Date().toISOString(),
  source: { file: CHARACTER_FBX, dir: path.relative(process.cwd(), INCOMING_DIR) },
  checks: [],
  fidelity: { pass: false },
  dedup: [],
};

function check(name, pass, detail) {
  report.checks.push({ name, pass: Boolean(pass), detail });
  if (!pass) {
    console.error(`FAIL ${name}: ${JSON.stringify(detail)}`);
  } else {
    console.log(`ok   ${name}`);
  }
  return Boolean(pass);
}

// ---------------------------------------------------------------------------
// 1. Guard + load
// ---------------------------------------------------------------------------

const manifest = loadIncomingManifest();
const entry = assertListedSource(CHARACTER_FBX, { manifest });
report.source.sha256 = entry.sha256;
console.log(`guard: ${CHARACTER_FBX} sha256 verified`);

installNodeShims();
const avatar = loadFbx(path.join(INCOMING_DIR, CHARACTER_FBX));

// Strip ALL source takes — avatar.fbx carries a 0.033s mixamo.com stub and a
// Male_Animation_Walk take; neither is character data (design §4).
avatar.animations = [];

// ---------------------------------------------------------------------------
// 2. Rename bone nodes via contract map + dedupe leaf/end bones
// ---------------------------------------------------------------------------
//
// avatar.fbx contains ~20 leaf/end bones that share their parent's name
// (Head×5, Neck×2, Spine2×2, arm/hand/thumb chains ×2). They are unanimated
// (clip takes only address the 55-node main skeleton) but must not collide
// with the canonical contract names or AnimationBinding would resolve the
// wrong node. DFS preorder visits the canonical (parent-side) bone first, so
// first occurrence keeps the mapped name; later duplicates get __leafN.

const seenNames = new Set();
const leafCounters = new Map();
avatar.traverse((node) => {
  if (!node.name) return;
  const mapped = mapBoneName(node.name);
  if (!seenNames.has(mapped)) {
    node.name = mapped;
    seenNames.add(mapped);
    return;
  }
  const n = (leafCounters.get(mapped) ?? 0) + 1;
  leafCounters.set(mapped, n);
  const deduped = `${node.name}__leaf${n}`;
  node.name = deduped;
  seenNames.add(deduped);
  report.dedup.push({ from: mapped, to: deduped });
});
check("bone-name dedup recorded", true, `${report.dedup.length} leaf bones renamed`);

// Collect embedded textures BEFORE stripping (material -> slot -> blob).
const matTex = collectMaterialTextures(avatar);
const textureSlotCount = [...matTex.values()].reduce(
  (n, slots) => n + Object.keys(slots).length, 0);
check("embedded textures recovered", textureSlotCount >= 10, `${textureSlotCount} material slots`);

stripTextures(avatar);

// ---------------------------------------------------------------------------
// 3. Export + inject textures
// ---------------------------------------------------------------------------

const glbRaw = await exportGlbBinary(avatar);
const glbTex = await injectGlbTextures(Buffer.from(glbRaw), matTex);
report.rawGlb = { bytes: glbTex.length, sha256: sha256Buffer(glbTex) };

// ---------------------------------------------------------------------------
// 4. Fidelity gate on the produced GLB JSON
// ---------------------------------------------------------------------------

const { json } = readGlb(glbTex);

const meshDefs = json.meshes ?? [];
// GLTFExporter leaves mesh.name unset; the AvatarSDK mesh names live on the
// scene nodes that reference each mesh.
const meshNames = (json.nodes ?? [])
  .filter((n) => n.mesh !== undefined)
  .map((n) => n.name);
check("mesh count = 9", meshDefs.length === 9, meshNames);
check(
  "mesh names match AvatarSDK set",
  EXPECTED.meshNames.every((n) => meshNames.includes(n)),
  meshNames.filter((n) => !EXPECTED.meshNames.includes(n)),
);

// Vertex totals from POSITION accessors.
let totalVerts = 0;
for (const mesh of meshDefs) {
  for (const prim of mesh.primitives ?? []) {
    const acc = json.accessors?.[prim.attributes?.POSITION];
    if (acc?.count) totalVerts += acc.count;
  }
}
check("total vertices = 169998", totalVerts === EXPECTED.totalVertices, totalVerts);

// Morph target sets + names.
let morphSets = 0;
const allTargetNames = new Set();
for (const mesh of meshDefs) {
  const names = mesh.extras?.targetNames ?? [];
  for (const prim of mesh.primitives ?? []) {
    morphSets += (prim.targets ?? []).length;
  }
  names.forEach((n) => allTargetNames.add(n));
}
check("morph target sets >= 290", morphSets >= 290, morphSets);
const missingPhonemes = EXPECTED.phonemes.filter((p) => !allTargetNames.has(p));
check("15 phoneme visemes present", missingPhonemes.length === 0, missingPhonemes);
const arkitSample = ["jawOpen", "eyeBlinkLeft", "mouthSmileLeft"];
const missingArkit = arkitSample.filter((p) => !allTargetNames.has(p));
check("ARKit morphs preserved", missingArkit.length === 0, missingArkit);

check("embedded images = 13", (json.images ?? []).length === EXPECTED.imageCount, (json.images ?? []).length);
const skinJoints = (json.skins ?? []).reduce((n, s) => n + (s.joints?.length ?? 0), 0);
check("skins present with joints", (json.skins ?? []).length === 9 && skinJoints > 0, { skins: json.skins?.length, skinJoints });
check("no source animations exported", (json.animations ?? []).length === 0, (json.animations ?? []).length);

// Skeleton names for bake coverage checks.
const skeletonNames = (json.nodes ?? []).map((n) => n.name).filter(Boolean).sort();

// ---------------------------------------------------------------------------
// 5. Emit artifacts
// ---------------------------------------------------------------------------

mkdirSync(V2_OUT_DIR, { recursive: true });
writeFileSync(path.join(V2_OUT_DIR, RAW_GLB_NAME), glbTex);
writeFileSync(
  path.join(V2_OUT_DIR, "skeleton-names.json"),
  JSON.stringify({ generatedAt: report.generatedAt, source: CHARACTER_FBX, names: skeletonNames }, null, 1),
);

report.fidelity = {
  pass: report.checks.every((c) => c.pass),
  meshNames,
  totalVertices: totalVerts,
  morphTargetSets: morphSets,
  uniqueMorphNames: allTargetNames.size,
  imageCount: (json.images ?? []).length,
  skinCount: (json.skins ?? []).length,
  skinJoints,
  nodeCount: (json.nodes ?? []).length,
};
writeFileSync(
  path.join(V2_OUT_DIR, "conversion-report.json"),
  JSON.stringify(report, null, 1),
);

if (!report.fidelity.pass) {
  console.error("FIDELITY GATE FAILED — see conversion-report.json");
  process.exit(1);
}
console.log(`wrote ${path.relative(process.cwd(), path.join(V2_OUT_DIR, RAW_GLB_NAME))} (${(glbTex.length / 1048576).toFixed(1)} MB)`);
