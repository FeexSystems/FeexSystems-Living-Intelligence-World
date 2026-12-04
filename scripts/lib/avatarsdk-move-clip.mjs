/**
 * avatarsdk-move-clip.mjs — inspect AvatarSDK Move / GLB animation payloads.
 *
 * AvatarSDK Move returns a GLB (or ZIP containing one) whose skin joints use
 * the plugin's canonical humanoid naming. Whether those names match the
 * Feex character rig decides if clips bind directly or need retargeting —
 * this module answers that with evidence, not assumption.
 */

import { readFileSync } from "node:fs";

/** Parse the JSON chunk of a GLB buffer. Throws on non-GLB input. */
export function parseGlbJson(buf) {
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) {
    throw new Error("not a GLB (bad magic)");
  }
  const jsonLen = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a) throw new Error("first chunk is not JSON");
  return JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
}

/** All node names in the document (deduplicated, document order). */
export function nodeNames(gltf) {
  const names = [];
  const seen = new Set();
  for (const node of gltf.nodes ?? []) {
    if (node.name && !seen.has(node.name)) {
      seen.add(node.name);
      names.push(node.name);
    }
  }
  return names;
}

/** Joint (bone) names across every skin in the document. */
export function jointNames(gltf) {
  const names = new Set();
  for (const skin of gltf.skins ?? []) {
    for (const j of skin.joints ?? []) {
      const n = gltf.nodes?.[j]?.name;
      if (n) names.add(n);
    }
  }
  return [...names];
}

/**
 * Inspect a GLB for animation content.
 * @returns {{clipNames:string[], durations:(number|null)[], jointCount:number,
 *            nodeCount:number, meshCount:number, skinCount:number}}
 */
export function inspectGlb(buf) {
  const gltf = parseGlbJson(buf);
  const clipNames = (gltf.animations ?? []).map((a) => a.name ?? "(unnamed)");
  const durations = (gltf.animations ?? []).map((a) => {
    // glTF animation duration = max input accessor max; accessors carry `max`.
    let max = 0;
    for (const s of a.samplers ?? []) {
      const acc = gltf.accessors?.[s.input];
      if (acc?.max?.length) max = Math.max(max, acc.max[0]);
    }
    return max > 0 ? max : null;
  });
  return {
    clipNames,
    durations,
    jointCount: jointNames(gltf).length,
    nodeCount: (gltf.nodes ?? []).length,
    meshCount: (gltf.meshes ?? []).length,
    skinCount: (gltf.skins ?? []).length,
  };
}

/**
 * Compare the joint names of an animation-source GLB against a target
 * character GLB. High overlap ⇒ clips likely bind directly; low overlap ⇒
 * retargeting required.
 * @returns {{overlap:number, totalTarget:number, missingSample:string[], extraSample:string[]}}
 */
export function compareRigNames(animBuf, charBuf) {
  const animJoints = new Set(jointNames(parseGlbJson(animBuf)));
  const charJoints = jointNames(parseGlbJson(charBuf));
  const overlap = charJoints.filter((n) => animJoints.has(n)).length;
  const missing = charJoints.filter((n) => !animJoints.has(n));
  const extra = [...animJoints].filter((n) => !charJoints.includes(n));
  return {
    overlap,
    totalTarget: charJoints.length,
    matchRatio: charJoints.length ? overlap / charJoints.length : 0,
    missingSample: missing.slice(0, 12),
    extraSample: extra.slice(0, 12),
  };
}

/**
 * Validate a candidate AvatarSDK Move clip GLB.
 * @returns {{ok:boolean, errors:string[], info:ReturnType<typeof inspectGlb>|null}}
 */
export function validateMoveClip(buf) {
  const errors = [];
  let info;
  try {
    info = inspectGlb(buf);
  } catch (err) {
    return { ok: false, errors: [`invalid GLB: ${err.message}`], info: null };
  }
  if (info.clipNames.length === 0) errors.push("no animations in GLB");
  if (info.skinCount === 0) errors.push("no skins — animation has no rig to bind");
  if (info.jointCount === 0) errors.push("no joint nodes found");
  return { ok: errors.length === 0, errors, info };
}
