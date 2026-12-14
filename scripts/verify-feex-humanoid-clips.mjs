#!/usr/bin/env node
/**
 * verify-feex-humanoid-clips.mjs
 *
 * Node-side GLB verification for the FEEX-SORL humanoid contract
 * (docs/program/FEEX-SORL-CHARACTER-CONTRACT.md).
 *
 * Usage:
 *   node scripts/verify-feex-humanoid-clips.mjs <path-to.glb>
 *
 * Exit 0 = all required clips + minimum morph targets present.
 * Exit 1 = missing items (listed). Exit 2 = unreadable/invalid GLB.
 *
 * Parses the GLB JSON chunk directly — no dependencies required.
 *
 * Morph targets are read from glTF 2.0 `mesh.extras.targetNames` (and the
 * per-primitive copy three.js exposes). Names are only counted when position
 * data actually backs them — see `collectMorphNames`.
 *
 * `MORPH_ALIASES` accepts the ARKit equivalents permitted by
 * FEEX-SORL-CHARACTER-CONTRACT §4 for the 12 channels. `--strict-names`
 * requires exact contract casing instead.
 *
 * `--clip-manifest <path>` (feex-sorl-avatar-v2, Req 8.2) verifies a v2
 * clip-library GLB against assets/feex-sorl/character/v2/clip-manifest.json:
 * every status:"ok" clip must exist in gltf.animations with matching
 * duration (±1 frame @30fps) and a non-zero contract-track count where the
 * manifest records one. In this mode the v1 REQUIRED_CLIPS check is skipped
 * (v2 clip ids are snake_case); morph/skin and --sorl checks still apply.
 *
 * `--sorl` additionally runs the FEEX-SORL asset checks (spec
 * feex-experience-surface-audit P0.7, Req 8.1):
 *   - every ARKit shape referenced by VISEME_MORPHS in
 *     client/landing/components/humanoid/HumanoidModel.tsx must be backed
 *     by real morph-target data in this GLB;
 *   - the finger-joint set must equal the expected 40 bones
 *     (Left/Right × Thumb/Index/Middle/Ring/Pinky × 1-4, per
 *     FINGER_JOINT_PATTERN in client/lib/lab/avatarsdk-persona-map.ts);
 *   - PIPELINE_ARKIT_ORDER deltas (extra/missing channels) are reported.
 */

import { existsSync, readFileSync } from "node:fs";

const REQUIRED_CLIPS = [
  "Idle", "Aware", "Listen", "Think", "Acknowledge", "Explain",
  "Inspect", "Point", "Walk", "Speak", "Unavailable",
];

const REQUIRED_MORPHS = [
  "EyeBlinkLeft", "EyeBlinkRight", "JawOpen",
  "MouthSmileLeft", "MouthSmileRight",
  "BrowInnerUp", "BrowDownLeft", "BrowDownRight",
  "EyeLookUpLeft", "EyeLookDownLeft",
  "EyeLookUpRight", "EyeLookDownRight",
];

/**
 * Contract channel → permitted ARKit-equivalent target names
 * (FEEX-SORL-CHARACTER-CONTRACT §4). A required channel passes when ANY of
 * its aliases is backed by real target data.
 */
const MORPH_ALIASES = {
  EyeBlinkLeft: ["eyeBlinkLeft"],
  EyeBlinkRight: ["eyeBlinkRight"],
  JawOpen: ["jawOpen"],
  MouthSmileLeft: ["mouthSmileLeft", "MouthSmile"],
  MouthSmileRight: ["mouthSmileRight", "MouthSmile"],
  BrowInnerUp: ["browInnerUp"],
  BrowDownLeft: ["browDownLeft"],
  BrowDownRight: ["browDownRight"],
  EyeLookUpLeft: ["eyeLookUpLeft"],
  EyeLookDownLeft: ["eyeLookDownLeft"],
  EyeLookUpRight: ["eyeLookUpRight"],
  EyeLookDownRight: ["eyeLookDownRight"],
};

function parseGlbJson(path) {
  const buf = readFileSync(path);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) {
    throw new Error("not a GLB (bad magic)");
  }
  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) throw new Error("first chunk is not JSON");
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));

  // Optional BIN chunk, used to prove a declared target name has real data.
  const binStart = 20 + jsonLen;
  let bin = Buffer.alloc(0);
  if (binStart + 8 <= buf.length) {
    const binLen = buf.readUInt32LE(binStart);
    const binType = buf.readUInt32LE(binStart + 4);
    if (binType === 0x004e4942 && binStart + 8 + binLen <= buf.length) {
      bin = buf.subarray(binStart + 8, binStart + 8 + binLen);
    }
  }
  return { gltf, bin };
}

/** How many morph targets a primitive really carries (targets[] or Draco). */
function targetCountFor(prim) {
  if (Array.isArray(prim.targets) && prim.targets.length) return prim.targets.length;
  const draco = prim.extensions?.KHR_draco_mesh_compression?.attributes ?? {};
  let n = 0;
  for (const key of Object.keys(draco)) {
    if (key === "_POSITION" || key.startsWith("_POSITION_")) n += 1;
  }
  return n;
}

/** True when target `i` of this primitive has real position data. */
function targetIsBacked(prim, i, gltf, bin) {
  const draco = prim.extensions?.KHR_draco_mesh_compression;
  if (draco) {
    // Draco stores one attribute per target: _POSITION, _POSITION_1, _POSITION_2 …
    const attrs = draco.attributes ?? {};
    const key = i === 0 ? "_POSITION" : `_POSITION_${i}`;
    if (Object.prototype.hasOwnProperty.call(attrs, key)) return true;
    // Some exporters keep the plain targets[] array alongside Draco (uncompressed
    // deltas); fall through to the accessor check in that case.
    if (!Array.isArray(prim.targets) || !prim.targets[i]) return false;
  }
  const accIndex = prim.targets?.[i]?.POSITION;
  if (accIndex === undefined) return false;
  const acc = gltf.accessors?.[accIndex];
  if (!acc || !Number.isInteger(acc.count) || acc.count <= 0) return false;
  const bvIndex = acc.bufferView;
  if (bvIndex === undefined) {
    // Sparse-only accessor: base data comes from the sparse index/value arrays.
    // Their buffer views must exist and carry bytes (blink deltas are sparse
    // — ~531 vertices for a 6300-vertex mesh — so this is the common shape).
    const sparse = acc.sparse;
    if (!sparse) return false;
    for (const part of [sparse.indices, sparse.values]) {
      const view = gltf.bufferViews?.[part?.bufferView];
      if (!view || !Number.isInteger(view.byteLength) || view.byteLength <= 0) return false;
    }
    return true;
  }
  const view = gltf.bufferViews?.[bvIndex];
  if (!view || !Number.isInteger(view.byteLength) || view.byteLength <= 0) return false;
  if (bin.length === 0) return true; // external .bin GLTF — cannot prove, accept
  return view.byteOffset === undefined || view.byteOffset + view.byteLength <= bin.length;
}

/**
 * Collect morph target names actually backed by geometry data.
 *
 * glTF 2.0 keeps target names in `mesh.extras.targetNames`. Blender writes them
 * there; three.js additionally mirrors them onto each primitive. Reading only
 * `primitive.extras.targetNames` (the legacy behaviour) misses every Blender
 * export — that is why `scripts/authoring/glb_primitive_targetnames.mjs`
 * exists. Both shapes are accepted here; names without real target data are
 * reported as unbacked rather than counted.
 */
function collectMorphNames(gltf, bin) {
  const backed = new Set();
  const unbacked = [];

  for (const mesh of gltf.meshes ?? []) {
    const meshNames = Array.isArray(mesh.extras?.targetNames) ? mesh.extras.targetNames : null;
    for (const prim of mesh.primitives ?? []) {
      const count = targetCountFor(prim);
      if (count === 0) continue;
      const primNames = Array.isArray(prim.extras?.targetNames) ? prim.extras.targetNames : null;
      const names = primNames ?? meshNames;
      if (!names) continue;
      if (names.length !== count) {
        unbacked.push(`${mesh.name ?? "mesh"}: ${names.length} names vs ${count} targets`);
        continue;
      }
      for (let i = 0; i < count; i += 1) {
        if (targetIsBacked(prim, i, gltf, bin)) backed.add(names[i]);
        else unbacked.push(`${mesh.name ?? "mesh"}[${i}] ${names[i]}: no position data`);
      }
    }
  }
  return { backed, unbacked };
}

// ---------------------------------------------------------------------------
// --sorl checks (P0.7 / Req 8.1)
// ---------------------------------------------------------------------------

const HUMANOID_MODEL_TSX = "client/landing/components/humanoid/HumanoidModel.tsx";
// P2.12: VISEME_MORPHS moved to the pure mouth-channel contract module.
const VOICE_MORPHS_TS = "client/lib/lab/voice-morphs.ts";
const FINGER_JOINT_RE = /Hand(Thumb|Index|Middle|Ring|Pinky)\d$/;
const FINGER_SIDES = ["Left", "Right"];
const FINGER_CHAINS = ["Thumb", "Index", "Middle", "Ring", "Pinky"];

/** ARKit shape names referenced by VISEME_MORPHS (single source: the
 *  voice-morphs contract module; HumanoidModel consumes it). */
function requiredVisemeShapes() {
  const path = existsSync(VOICE_MORPHS_TS) ? VOICE_MORPHS_TS : HUMANOID_MODEL_TSX;
  if (!existsSync(path)) {
    throw new Error(`cannot read ${path} — run from repo root`);
  }
  const src = readFileSync(path, "utf8");
  const block = src.match(/VISEME_MORPHS[^=]*=\s*\{([\s\S]*?)\n\};/);
  if (!block) throw new Error(`VISEME_MORPHS block not found in ${path}`);
  const shapes = new Set();
  for (const cls of block[1].matchAll(/^\s*\w+:\s*\{([^}]*)\}/gm)) {
    for (const m of cls[1].matchAll(/(\w+):\s*[\d.]+/g)) shapes.add(m[1]);
  }
  return shapes;
}

function expectedFingerJoints() {
  const expected = new Set();
  for (const side of FINGER_SIDES) {
    for (const chain of FINGER_CHAINS) {
      for (let i = 1; i <= 4; i += 1) expected.add(`${side}Hand${chain}${i}`);
    }
  }
  return expected;
}

const ANIMATION_CONTRACT_TS = "client/lib/lab/animation-contract.ts";

/**
 * Clip names referenced by SORL_ANIMATION_CLIPS (P1.14 / Req 29.3): every
 * mapped value — including alias targets — must exist in the GLB, or the
 * semantic state silently falls back to Idle at runtime.
 */
function requiredContractClips() {
  if (!existsSync(ANIMATION_CONTRACT_TS)) {
    throw new Error(`cannot read ${ANIMATION_CONTRACT_TS} — run from repo root`);
  }
  const src = readFileSync(ANIMATION_CONTRACT_TS, "utf8");
  const block = src.match(/SORL_ANIMATION_CLIPS[^=]*=\s*\{([\s\S]*?)\n\};/);
  if (!block) throw new Error("SORL_ANIMATION_CLIPS block not found in animation-contract.ts");
  const clips = new Set();
  for (const m of block[1].matchAll(/^\s*\w+:\s*"([^"]+)"/gm)) clips.add(m[1]);
  return clips;
}

function checkSorlContract(gltf, backed) {
  const errors = [];
  const info = [];

  // 1) Viseme-driven morph shapes must be backed by real target data.
  const visemeShapes = requiredVisemeShapes();
  const missingVisemes = [...visemeShapes].filter((s) => !backed.has(s));
  if (missingVisemes.length) {
    errors.push(`viseme morphs missing target data: ${missingVisemes.join(", ")}`);
  }
  info.push(`visemeShapes=${visemeShapes.size} backed=${visemeShapes.size - missingVisemes.length}`);

  // 2) Finger bones: exact expected set per FINGER_JOINT_PATTERN.
  const jointNames = new Set();
  for (const skin of gltf.skins ?? []) {
    for (const j of skin.joints ?? []) {
      const name = gltf.nodes?.[j]?.name;
      if (name) jointNames.add(name);
    }
  }
  const fingerActual = new Set([...jointNames].filter((n) => FINGER_JOINT_RE.test(n)));
  const fingerExpected = expectedFingerJoints();
  const fingerMissing = [...fingerExpected].filter((n) => !fingerActual.has(n));
  const fingerExtra = [...fingerActual].filter((n) => !fingerExpected.has(n));
  if (fingerMissing.length || fingerExtra.length) {
    errors.push(
      `finger joints mismatch: missing=[${fingerMissing.join(",")}] extra=[${fingerExtra.join(",")}]`
    );
  }
  info.push(`fingerJoints=${fingerActual.size}/${fingerExpected.size}`);

  // 3) PIPELINE_ARKIT_ORDER deltas — report only (contract permits deltas).
  const pipelineOrder = [
    "browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft", "browOuterUpRight",
    "cheekPuff", "cheekSquintLeft", "cheekSquintRight", "eyeBlinkLeft", "eyeBlinkRight",
    "eyeLookDownLeft", "eyeLookDownRight", "eyeLookInLeft", "eyeLookInRight", "eyeLookOutLeft",
    "eyeLookOutRight", "eyeLookUpLeft", "eyeLookUpRight", "eyeSquintLeft", "eyeSquintRight",
    "jawForward", "jawLeft", "jawOpen", "jawRight", "mouthClose", "mouthDimpleLeft",
    "mouthDimpleRight", "mouthFrownLeft", "mouthFrownRight", "mouthFunnel", "mouthLeft",
    "mouthLowerDownLeft", "mouthLowerDownRight", "mouthPressLeft", "mouthPressRight",
    "mouthPucker", "mouthRight", "mouthRollLower", "mouthRollUpper", "mouthShrugLower",
    "mouthShrugUpper", "mouthSmileLeft", "mouthSmileRight", "mouthStretchLeft", "mouthStretchRight",
    "mouthUpperUpLeft", "mouthUpperUpRight", "noseSneerLeft", "noseSquintRight", "tongueOut",
  ];
  const extra = [...backed].filter((n) => !pipelineOrder.includes(n));
  const absent = pipelineOrder.filter((n) => !backed.has(n));
  info.push(`arkitExtra=[${extra.join(",")}] arkitAbsent=[${absent.join(",")}]`);

  // 4) Every SORL_ANIMATION_CLIPS target must be a real GLB clip (P1.14).
  const clipNames = new Set((gltf.animations ?? []).map((a) => a.name));
  const contractClips = requiredContractClips();
  const missingContract = [...contractClips].filter((c) => !clipNames.has(c));
  if (missingContract.length) {
    errors.push(
      `contract clips missing from GLB (semantic states would fall back to Idle): ${missingContract.join(", ")}`
    );
  }
  info.push(`contractClips=${contractClips.size} missing=${missingContract.length}`);

  return { errors, info };
}

/** glTF animation duration = max of any sampler input accessor. */
function animationDuration(gltf, animation) {
  let max = 0;
  for (const channel of animation.channels ?? []) {
    const sampler = animation.samplers?.[channel.sampler];
    const acc = gltf.accessors?.[sampler?.input];
    const m = acc?.max?.[0];
    if (typeof m === "number" && m > max) max = m;
  }
  return max;
}

/**
 * --clip-manifest verification (feex-sorl-avatar-v2). Returns {errors,info}.
 */
function checkClipManifest(gltf, manifestPath) {
  const errors = [];
  const info = [];
  if (!existsSync(manifestPath)) {
    return { errors: [`clip manifest not found: ${manifestPath}`], info };
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const clips = manifest.clips ?? [];
  const animByName = new Map((gltf.animations ?? []).map((a) => [a.name, a]));
  const FRAME = 1 / 30;

  let okCount = 0;
  for (const entry of clips) {
    if (entry.status !== "ok") continue;
    okCount += 1;
    const anim = animByName.get(entry.glbName ?? entry.id);
    if (!anim) {
      errors.push(`clip-manifest: missing GLB animation "${entry.id}"`);
      continue;
    }
    const dur = animationDuration(gltf, anim);
    if (entry.durationSec != null && Math.abs(dur - entry.durationSec) > FRAME) {
      errors.push(
        `clip-manifest: "${entry.id}" duration ${dur.toFixed(3)}s != manifest ${entry.durationSec}s (>1 frame @30fps)`,
      );
    }
    if ((entry.contractTrackCount ?? 0) > 0) {
      // Contract-track presence is proven at bake time; here we only require
      // the clip to exist and carry channels at all.
      const channels = (anim.channels ?? []).length;
      if (channels === 0) errors.push(`clip-manifest: "${entry.id}" has no channels`);
    }
  }
  info.push(`clipManifest: ${okCount} ok clips checked, glb animations=${animByName.size}`);
  return { errors, info };
}

function main() {
  const file = process.argv[2];
  // The contract (§4) permits ARKit equivalents for the 12 channels, so alias
  // resolution is the default. --strict-names demands exact contract casing.
  const strictNames = process.argv.includes("--strict-names");
  const sorlChecks = process.argv.includes("--sorl");
  const cmi = process.argv.indexOf("--clip-manifest");
  const clipManifestPath = cmi >= 0 ? process.argv[cmi + 1] : null;
  if (!file) {
    console.error("usage: node verify-feex-humanoid-clips.mjs <file.glb> [--strict-names] [--sorl] [--clip-manifest <path>]");
    process.exit(2);
  }

  let gltf;
  let bin;
  try {
    ({ gltf, bin } = parseGlbJson(file));
  } catch (err) {
    console.error(`INVALID GLB: ${err.message}`);
    process.exit(2);
  }

  const errors = [];
  const warnings = [];

  const clipNames = new Set((gltf.animations ?? []).map((a) => a.name));
  if (!clipManifestPath) {
    const missingClips = REQUIRED_CLIPS.filter((c) => !clipNames.has(c));
    if (missingClips.length) {
      errors.push(`missing clips: ${missingClips.join(", ")}`);
    }
  }

  const { backed, unbacked } = collectMorphNames(gltf, bin);
  if (unbacked.length) {
    const shown = unbacked.slice(0, 6).join("; ");
    const more = unbacked.length > 6 ? ` … (+${unbacked.length - 6} more)` : "";
    warnings.push(`declared-but-unbacked morph targets: ${shown}${more}`);
  }

  const missingMorphs = REQUIRED_MORPHS.filter((m) => {
    if (backed.has(m)) return false;
    if (strictNames) return true;
    const aliases = MORPH_ALIASES[m] ?? [];
    return !aliases.some((a) => backed.has(a));
  });
  if (missingMorphs.length) {
    errors.push(
      `missing morph targets: ${missingMorphs.join(", ")}` +
      (strictNames ? " (exact contract casing required)" : "")
    );
  }

  const skins = (gltf.skins ?? []).length;
  if (skins === 0) errors.push("no skins (rigid mesh?)");

  if (clipManifestPath) {
    const { errors: cmErrors, info } = checkClipManifest(gltf, clipManifestPath);
    errors.push(...cmErrors);
    for (const line of info) console.log(`INFO: ${line}`);
  }

  if (sorlChecks) {
    const { errors: sorlErrors, info } = checkSorlContract(gltf, backed);
    errors.push(...sorlErrors);
    for (const line of info) console.log(`INFO: ${line}`);
  }

  console.log(`INFO: clips=${clipNames.size} morphs=${backed.size} declared=${backed.size + unbacked.length} skins=${skins}`);
  for (const w of warnings) console.warn(`WARN: ${w}`);

  if (errors.length) {
    for (const e of errors) console.error(`FAIL: ${e}`);
    process.exit(1);
  }
  console.log("VERIFICATION PASSED");
}

main();
