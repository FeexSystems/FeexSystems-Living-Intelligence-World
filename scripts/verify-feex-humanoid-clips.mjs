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
 */

import { readFileSync } from "node:fs";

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

function main() {
  const file = process.argv[2];
  // The contract (§4) permits ARKit equivalents for the 12 channels, so alias
  // resolution is the default. --strict-names demands exact contract casing.
  const strictNames = process.argv.includes("--strict-names");
  if (!file) {
    console.error("usage: node verify-feex-humanoid-clips.mjs <file.glb> [--strict-names]");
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
  const missingClips = REQUIRED_CLIPS.filter((c) => !clipNames.has(c));
  if (missingClips.length) {
    errors.push(`missing clips: ${missingClips.join(", ")}`);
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

  console.log(`INFO: clips=${clipNames.size} morphs=${backed.size} declared=${backed.size + unbacked.length} skins=${skins}`);
  for (const w of warnings) console.warn(`WARN: ${w}`);

  if (errors.length) {
    for (const e of errors) console.error(`FAIL: ${e}`);
    process.exit(1);
  }
  console.log("VERIFICATION PASSED");
}

main();
