/**
 * sorl-v2-common.mjs — shared helpers for the feex-sorl-avatar-v2 pipeline.
 *
 * Productizes the .temp/fbx-inspect prototype (spec
 * .claude/specs/feex-sorl-avatar-v2): Node shims for three.js loaders,
 * FBX→GLB conversion, GLB texture injection, sha256/manifest guards, and
 * bone-name remapping for clip tracks.
 *
 * Node ESM only; no new runtime deps (three + its example loaders).
 */

import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import sharp from "sharp";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { PropertyBinding } from "three";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const INCOMING_DIR = path.join(REPO_ROOT, "assets/feex-sorl/character/incoming");
export const V2_OUT_DIR = path.join(REPO_ROOT, "assets/feex-sorl/character/v2");
export const SORL_V2_MAPS = JSON.parse(
  readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "sorl-v2-maps.json"), "utf8"),
);

// ---------------------------------------------------------------------------
// Node shims (install once per process; idempotent)
// ---------------------------------------------------------------------------

let shimsInstalled = false;

export function installNodeShims() {
  if (shimsInstalled) return;
  shimsInstalled = true;

  const blobMap = new Map();
  let blobSeq = 0;

  if (typeof globalThis.self === "undefined") globalThis.self = globalThis;
  if (typeof globalThis.window === "undefined") {
    globalThis.window = {
      innerWidth: 1920,
      innerHeight: 1080,
      URL: {
        createObjectURL: (blob) => {
          const url = `blob:sorl-v2-${blobSeq++}`;
          blobMap.set(url, blob);
          return url;
        },
        revokeObjectURL: () => { },
      },
    };
  }
  globalThis.__sorlV2BlobMap = blobMap;

  if (typeof globalThis.FileReader === "undefined") {
    globalThis.FileReader = class FileReader {
      readAsArrayBuffer(blob) {
        blob.arrayBuffer()
          .then((b) => { this.result = b; this.onloadend?.(); })
          .catch((e) => { this.onerror?.(e); });
      }
      readAsDataURL(blob) {
        blob.arrayBuffer()
          .then((b) => {
            this.result = `data:${blob.type || "application/octet-stream"};base64,${Buffer.from(b).toString("base64")}`;
            this.onloadend?.();
          })
          .catch((e) => { this.onerror?.(e); });
      }
    };
  }

  // FBXLoader resolves embedded textures through TextureLoader.load(url);
  // return a texture tagged with its blob URL so callers can recover the
  // embedded PNG bytes via __sorlV2BlobMap.
  THREE.TextureLoader.prototype.load = function (url) {
    const texture = new THREE.Texture();
    texture.userData.blobUrl = url;
    return texture;
  };
}

// ---------------------------------------------------------------------------
// Source loading + manifest guards
// ---------------------------------------------------------------------------

export function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

export function sha256Buffer(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

export function loadIncomingManifest(dir = INCOMING_DIR) {
  const manifestPath = path.join(dir, "incoming-manifest.json");
  if (!existsSync(manifestPath)) {
    throw new Error(`incoming manifest missing: ${manifestPath}`);
  }
  return JSON.parse(readFileSync(manifestPath, "utf8"));
}

/** Fail-closed: file must be listed in the manifest with a matching sha256.
 *  `allowParseError` skips the recorded-parseError rejection — used by the
 *  clip baker for files routed through the fbx2gltf fallback (e.g.
 *  left turn 90.fbx). */
export function assertListedSource(fileName, { dir = INCOMING_DIR, manifest, allowParseError = false } = {}) {
  const m = manifest ?? loadIncomingManifest(dir);
  const entry = (m.files ?? []).find((f) => f.file === fileName);
  if (!entry) {
    throw new Error(`source not listed in incoming-manifest.json: ${fileName}`);
  }
  if (entry.parseError && !allowParseError) {
    throw new Error(`source ${fileName} has recorded parseError: ${entry.parseError}`);
  }
  const actual = sha256File(path.join(dir, fileName));
  if (actual !== entry.sha256) {
    throw new Error(
      `sha256 mismatch for ${fileName}: manifest=${entry.sha256} actual=${actual}`,
    );
  }
  return entry;
}

// ---------------------------------------------------------------------------
// FBX / GLB loading
// ---------------------------------------------------------------------------

/** Parse an FBX file into a THREE.Group (animations on group.animations). */
export function loadFbx(filePath) {
  installNodeShims();
  const buf = readFileSync(filePath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new FBXLoader().parse(ab, path.dirname(filePath) + "/");
}

/** Parse a GLB buffer into { json, bin }. */
export function readGlb(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error("not a GLB (bad magic)");
  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) throw new Error("GLB JSON chunk missing");
  const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString("utf8"));
  const binStart = 20 + jsonLen;
  let bin = Buffer.alloc(0);
  if (binStart + 8 <= buf.length) {
    const binLen = buf.readUInt32LE(binStart);
    const binType = buf.readUInt32LE(binStart + 4);
    if (binType === 0x004e4942) bin = buf.slice(binStart + 8, binStart + 8 + binLen);
  }
  return { json, bin };
}

/** Pack { json, bin } back into a GLB buffer (4-byte aligned chunks). */
export function writeGlb(json, bin) {
  const jsonStr = JSON.stringify(json);
  const jsonPad = (4 - (jsonStr.length % 4)) % 4;
  const jsonChunk = Buffer.concat([Buffer.from(jsonStr, "utf8"), Buffer.alloc(jsonPad, 0x20)]);
  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonChunk.length, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4);

  const binPad = (4 - (bin.length % 4)) % 4;
  const binChunk = Buffer.concat([bin, Buffer.alloc(binPad)]);
  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binChunk.length, 0);
  binHdr.writeUInt32LE(0x004e4942, 4);

  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(total, 8);
  return Buffer.concat([head, jsonHdr, jsonChunk, binHdr, binChunk]);
}

/** Export a THREE.Object3D (with optional animations) to a GLB ArrayBuffer. */
export function exportGlbBinary(object, { animations, binary = true } = {}) {
  installNodeShims();
  return new Promise((resolve, reject) => {
    new GLTFExporter().parse(
      object,
      (result) => resolve(result),
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
      { binary, ...(animations ? { animations } : {}) },
    );
  });
}

// ---------------------------------------------------------------------------
// Embedded texture recovery + GLB injection
// ---------------------------------------------------------------------------

/**
 * Walk the parsed scene and record, per material name, which PBR slots hold
 * which embedded texture blobs. Returns Map<materialName, Record<slot,
 * {texName, blob}>> where slot ∈ baseColor|normal|mr|metallic|ao|emissive.
 */
export function collectMaterialTextures(root) {
  installNodeShims();
  const blobMap = globalThis.__sorlV2BlobMap;
  const matTex = new Map();
  const slotKeys = [
    ["baseColor", "map"],
    ["normal", "normalMap"],
    ["mr", "roughnessMap"],
    ["metallic", "metalnessMap"],
    ["ao", "aoMap"],
    ["emissive", "emissiveMap"],
  ];
  root.traverse((node) => {
    if (!node.material) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      const key = material.name || material.type;
      if (matTex.has(key)) continue;
      const slots = {};
      for (const [slot, prop] of slotKeys) {
        const tex = material[prop];
        const blobUrl = tex?.userData?.blobUrl;
        if (tex && blobUrl) {
          slots[slot] = { texName: tex.name || blobUrl, blob: blobMap.get(blobUrl) };
        }
      }
      matTex.set(key, slots);
    }
  });
  return matTex;
}

/** Strip texture references so GLTFExporter doesn't need a DOM canvas. */
export function stripTextures(root) {
  root.traverse((node) => {
    if (!node.material) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      for (const key of Object.keys(material)) {
        if (material[key]?.isTexture) material[key] = null;
      }
    }
  });
}

/**
 * Inject embedded PNG textures into an exported GLB buffer.
 * matTex: output of collectMaterialTextures. Returns a new GLB Buffer.
 */
export async function injectGlbTextures(glbBuffer, matTex) {
  const { json, bin } = readGlb(glbBuffer);
  json.bufferViews = json.bufferViews ?? [];

  const images = [];
  const textures = [];
  const texIndexByBlob = new Map();
  const uniqueBlobs = [...new Set(
    [...matTex.values()].flatMap((slots) => Object.values(slots).map((s) => s.blob)).filter(Boolean),
  )];

  let binOut = Buffer.from(bin);
  for (const blob of uniqueBlobs) {
    // FBX-embedded PNGs are stored bottom-up (FBX/D3D convention); glTF expects
    // top-down. Without this flip every injected texture renders vertically
    // mirrored (verified against vendor avatar.glb, 2026-12-15).
    const png = await sharp(Buffer.from(await blob.arrayBuffer()))
      .flip()
      .png()
      .toBuffer();
    const offset = binOut.length;
    binOut = Buffer.concat([binOut, png, Buffer.alloc((4 - (binOut.length % 4)) % 4)]);
    const byteOffset = offset; // bufferView offsets are relative to BIN chunk start
    images.push({ bufferView: json.bufferViews.length, mimeType: "image/png" });
    json.bufferViews.push({ buffer: 0, byteOffset, byteLength: png.length });
    textures.push({ source: images.length - 1 });
    texIndexByBlob.set(blob, textures.length - 1);
  }
  json.images = images;
  json.textures = textures;

  const SLOT_TO_GLTF = {
    baseColor: "baseColorTexture",
    normal: "normalTexture",
    mr: "metallicRoughnessTexture",
    metallic: "metallicRoughnessTexture",
    ao: "occlusionTexture",
    emissive: "emissiveTexture",
  };
  for (const material of json.materials ?? []) {
    const slots = matTex.get(material.name);
    if (!slots) continue;
    const pbr = (material.pbrMetallicRoughness ??= {});
    for (const [slot, info] of Object.entries(slots)) {
      const texIndex = texIndexByBlob.get(info.blob);
      if (texIndex == null) continue;
      const gltfSlot = SLOT_TO_GLTF[slot];
      if (slot === "baseColor" || slot === "mr" || slot === "metallic") {
        pbr[gltfSlot] = { index: texIndex };
      } else {
        material[gltfSlot] = { index: texIndex };
      }
    }
  }
  if (json.buffers?.[0]) json.buffers[0].byteLength = binOut.length;
  return writeGlb(json, binOut);
}

// ---------------------------------------------------------------------------
// Bone-name remap for clips and skeletons
// ---------------------------------------------------------------------------

/**
 * AvatarSDK bone name → contract bone name.
 * CONTRACT[name] is a string → rename; null or missing → keep original name
 * (auxiliary bones: fingers, Spine1, Neck1/2, eyes, toes).
 */
export function mapBoneName(name, contractMap = SORL_V2_MAPS.contractBoneMap) {
  if (!Object.prototype.hasOwnProperty.call(contractMap, name)) return name;
  return contractMap[name] ?? name;
}

function renameTrackNodeName(trackName, mapFn) {
  // Validate parseability first; throws on unparseable names (fail-closed).
  const parsed = PropertyBinding.parseTrackName(trackName);
  const mappedNode = mapFn(parsed.nodeName);
  const objectPart = parsed.objectName ? `.${parsed.objectName}` : "";
  const indexPart = parsed.propertyIndex !== undefined ? `[${parsed.propertyIndex}]` : "";
  return `${mappedNode}${objectPart}.${parsed.propertyName}${indexPart}`;
}

/**
 * Return a new AnimationClip whose track node names are rewritten through
 * mapFn. Throws if any track name is unparseable.
 */
export function rewriteClipTracks(clip, mapFn = mapBoneName) {
  const newTracks = clip.tracks.map((track) => {
    const newName = renameTrackNodeName(track.name, mapFn);
    if (newName === track.name) return track;
    const copy = track.clone();
    copy.name = newName;
    return copy;
  });
  return new THREE.AnimationClip(clip.name, clip.duration, newTracks, clip.blendMode);
}

/**
 * Rename every node in `root` through mapBoneName, deduping collisions.
 * avatar.fbx carries ~20 leaf/end bones sharing their parent's name
 * (Head×5, Neck×2, …); DFS preorder visits the canonical parent-side bone
 * first, so the first occurrence keeps the mapped contract name and later
 * duplicates get `<original>__leaf<N>` (unanimated, provenance-preserving).
 * Returns { renamed: string[], deduped: {from,to}[] }.
 */
export function renameSceneBones(root, contractMap = SORL_V2_MAPS.contractBoneMap) {
  const seen = new Set();
  const leafCounters = new Map();
  const renamed = [];
  const deduped = [];
  root.traverse((node) => {
    if (!node.name) return;
    const mapped = mapBoneName(node.name, contractMap);
    if (!seen.has(mapped)) {
      if (mapped !== node.name) renamed.push({ from: node.name, to: mapped });
      node.name = mapped;
      seen.add(mapped);
      return;
    }
    const n = (leafCounters.get(mapped) ?? 0) + 1;
    leafCounters.set(mapped, n);
    const next = `${node.name}__leaf${n}`;
    node.name = next;
    seen.add(next);
    deduped.push({ from: mapped, to: next });
  });
  return { renamed, deduped };
}

/** Select animation takes: drop stray takes, require exactly one candidate. */
export function selectClipTake(animations, strayTakes = SORL_V2_MAPS.strayTakes) {
  const candidates = (animations ?? []).filter((c) => !strayTakes.includes(c.name));
  return candidates;
}
