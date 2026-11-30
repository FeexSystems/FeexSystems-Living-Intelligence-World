#!/usr/bin/env node
/**
 * analyze_clip_poses.mjs — data-level pose audit for a rigged GLB.
 *
 * Samples every animation clip at fixed normalised times, reconstructs
 * world-space joint positions via FK, and compares them against the
 * skinning BIND pose (inverse bind matrices — node TRS defaults are NOT
 * the bind pose on this asset; verified: arms/head deviate ~1.4 m).
 *
 * Metrics per clip:
 *   handLift   — animated hand height above hips minus bind-pose lift
 *                (positive = hands held higher than bind pose)
 *   armDevDeg  — max angle between bind and animated upperarm→forearm
 *                segment direction
 *   selDevDeg  — same for forearm→hand
 *
 * Usage: node scripts/authoring/analyze_clip_poses.mjs <file.glb> [--json]
 */
import * as THREE from "three";
import { readFileSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: analyze_clip_poses.mjs <file.glb> [--json]");
  process.exit(1);
}
const asJson = process.argv.includes("--json");

const buf = readFileSync(file);
const jsonLen = buf.readUInt32LE(12);
const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
const binStart = 20 + jsonLen + 8;
const bin = buf.subarray(binStart);

const CT_SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readAccessor(idx) {
  const acc = gltf.accessors[idx];
  const bv = gltf.bufferViews[acc.bufferView];
  const offset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const n = TYPE_N[acc.type];
  const comp = CT_SIZE[acc.componentType];
  const out = [];
  for (let i = 0; i < acc.count; i++) {
    const row = [];
    for (let c = 0; c < n; c++) {
      const p = offset + (i * n + c) * comp;
      switch (acc.componentType) {
        case 5126: row.push(bin.readFloatLE(p)); break;
        case 5123: row.push(bin.readUInt16LE(p)); break;
        case 5125: row.push(bin.readUInt32LE(p)); break;
        case 5121: row.push(bin.readUInt8(p)); break;
        case 5120: row.push(bin.readInt8(p)); break;
        case 5122: row.push(bin.readInt16LE(p)); break;
      }
    }
    out.push(row);
  }
  return out;
}

const nodes = gltf.nodes;
const nameToIdx = new Map(nodes.map((n, i) => [n.name, i]).filter(([n]) => n));

const parent = new Array(nodes.length).fill(-1);
nodes.forEach((n, i) => (n.children ?? []).forEach((c) => (parent[c] = i)));

const order = [];
const seen = new Set();
(function dfs(i) {
  if (seen.has(i)) return;
  seen.add(i);
  order.push(i);
  (nodes[i].children ?? []).forEach(dfs);
})(0);
nodes.forEach((_, i) => { if (!seen.has(i)) order.push(i); });

// ---- bind pose from inverse bind matrices ---------------------------------
const skin = gltf.skins?.[0];
const bindWorld = new Map(); // nodeIdx -> Matrix4 (mesh space ≈ world; hips diff = 0)
if (skin?.inverseBindMatrices !== undefined) {
  const ibm = readAccessor(skin.inverseBindMatrices);
  skin.joints.forEach((jointIdx, k) => {
    bindWorld.set(jointIdx, new THREE.Matrix4().fromArray(ibm[k].flat()).invert());
  });
}

// ---- animation sampling ----------------------------------------------------
const trackCache = new Map(); // sampler object -> {times, out}
function samplerData(sampler) {
  if (!trackCache.has(sampler)) {
    const inAcc = readAccessor(sampler.input);
    const outAcc = readAccessor(sampler.output);
    trackCache.set(sampler, { times: inAcc.map((r) => r[0]), out: outAcc });
  }
  return trackCache.get(sampler);
}

function sampleTrack(sampler, t, isQuat) {
  const { times, out } = samplerData(sampler);
  if (times.length === 0) return null;
  if (times.length === 1 || t <= times[0]) return out[0];
  if (t >= times[times.length - 1]) return out[out.length - 1];
  let lo = 0, hi = times.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid; else hi = mid;
  }
  const t0 = times[lo], t1 = times[hi];
  const k0 = out[lo], k1 = out[hi];
  if (t1 === t0) return k0;
  const f = (t - t0) / (t1 - t0);
  if (isQuat) {
    const q0 = new THREE.Quaternion(...k0);
    const q1 = new THREE.Quaternion(...k1);
    if (q0.dot(q1) < 0) q1.set(-q1.x, -q1.y, -q1.z, -q1.w);
    q0.slerp(q1, f).normalize();
    return [q0.x, q0.y, q0.z, q0.w];
  }
  return k0.map((v, i) => v + (k1[i] - v) * f);
}

function defaultTRS(i) {
  const n = nodes[i];
  return {
    t: n.translation ? [...n.translation] : [0, 0, 0],
    r: n.rotation ? [...n.rotation] : [0, 0, 0, 1],
    s: n.scale ? [...n.scale] : [1, 1, 1],
  };
}

const worldM = nodes.map(() => new THREE.Matrix4());
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpM = new THREE.Matrix4();

function poseAt(anim, t) {
  const pose = new Map();
  for (const ch of anim.channels) {
    const nodeIdx = ch.target.node;
    if (!pose.has(nodeIdx)) pose.set(nodeIdx, defaultTRS(nodeIdx));
    const p = pose.get(nodeIdx);
    const sampled = sampleTrack(anim.samplers[ch.sampler], t, ch.target.path === "rotation");
    if (!sampled) continue;
    if (ch.target.path === "translation") p.t = sampled;
    else if (ch.target.path === "rotation") p.r = sampled;
    else if (ch.target.path === "scale") p.s = sampled;
  }
  for (const i of order) {
    const d = pose.get(i) ?? defaultTRS(i);
    tmpQ.set(d.r[0], d.r[1], d.r[2], d.r[3]).normalize();
    tmpV.set(d.t[0], d.t[1], d.t[2]);
    tmpS.set(d.s[0], d.s[1], d.s[2]);
    tmpM.compose(tmpV, tmpQ, tmpS);
    const pi = parent[i];
    worldM[i] = pi >= 0 ? worldM[pi].clone().multiply(tmpM) : tmpM.clone();
  }
}

const worldPos = (i) => new THREE.Vector3().setFromMatrixPosition(worldM[i]);

// ---- bones of interest ------------------------------------------------------
const SIDES = ["L", "R"];
const boneIdx = {};
for (const b of ["hips", "head", "upperarm_L", "forearm_L", "hand_L", "upperarm_R", "forearm_R", "hand_R"]) {
  boneIdx[b] = nameToIdx.get(b);
}
const bindPos = {}, bindDir = {};
for (const side of SIDES) {
  const u = boneIdx[`upperarm_${side}`], f = boneIdx[`forearm_${side}`], h = boneIdx[`hand_${side}`];
  if (u === undefined || f === undefined || h === undefined) continue;
  const bu = bindWorld.get(u), bf = bindWorld.get(f), bh = bindWorld.get(h);
  if (!bu || !bf || !bh) continue;
  const pu = new THREE.Vector3().setFromMatrixPosition(bu);
  const pf = new THREE.Vector3().setFromMatrixPosition(bf);
  const ph = new THREE.Vector3().setFromMatrixPosition(bh);
  bindPos[`upperarm_${side}`] = pu; bindPos[`forearm_${side}`] = pf; bindPos[`hand_${side}`] = ph;
  bindDir[`ua_${side}`] = new THREE.Vector3().subVectors(pf, pu).normalize();
  bindDir[`fh_${side}`] = new THREE.Vector3().subVectors(ph, pf).normalize();
}
const hipsBindY = bindWorld.get(boneIdx.hips)
  ? new THREE.Vector3().setFromMatrixPosition(bindWorld.get(boneIdx.hips)).y
  : null;
const bindHandLift = {};
for (const side of SIDES) {
  if (bindPos[`hand_${side}`] && hipsBindY != null) {
    bindHandLift[side] = bindPos[`hand_${side}`].y - hipsBindY;
  }
}

// ---- per-clip metrics --------------------------------------------------------
const results = [];
for (const anim of gltf.animations ?? []) {
  const maxT = Math.max(
    ...anim.samplers.map((s) => gltf.accessors[s.input].max?.[0] ?? 0)
  );
  const times = [0.1, 0.3, 0.5, 0.7, 0.9].map((f) => f * maxT);
  let maxHandLift = -Infinity, maxArmDev = 0, maxSelDev = 0;
  const lifts = { L: -Infinity, R: -Infinity };
  for (const t of times) {
    poseAt(anim, t);
    const hipY = boneIdx.hips !== undefined ? worldPos(boneIdx.hips).y : 0;
    for (const side of SIDES) {
      const h = boneIdx[`hand_${side}`];
      if (h !== undefined) {
        const lift = worldPos(h).y - hipY - (bindHandLift[side] ?? 0);
        lifts[side] = Math.max(lifts[side], lift);
        maxHandLift = Math.max(maxHandLift, lift);
      }
      const u = boneIdx[`upperarm_${side}`], f = boneIdx[`forearm_${side}`], hd = boneIdx[`hand_${side}`];
      if (u === undefined || f === undefined || hd === undefined) continue;
      const pu = worldPos(u), pf = worldPos(f), ph = worldPos(hd);
      const dUa = new THREE.Vector3().subVectors(pf, pu).normalize();
      const dFh = new THREE.Vector3().subVectors(ph, pf).normalize();
      if (bindDir[`ua_${side}`]) maxArmDev = Math.max(maxArmDev, THREE.MathUtils.radToDeg(bindDir[`ua_${side}`].angleTo(dUa)));
      if (bindDir[`fh_${side}`]) maxSelDev = Math.max(maxSelDev, THREE.MathUtils.radToDeg(bindDir[`fh_${side}`].angleTo(dFh)));
    }
  }
  results.push({
    clip: anim.name ?? "unnamed",
    duration: +maxT.toFixed(3),
    handLiftL: +lifts.L.toFixed(3),
    handLiftR: +lifts.R.toFixed(3),
    armDevDeg: +maxArmDev.toFixed(1),
    selDevDeg: +maxSelDev.toFixed(1),
  });
}

const flags = (r) =>
  r.armDevDeg > 120 || r.handLiftL > 0.45 || r.handLiftR > 0.45 ? " <-- CHECK" : "";

if (asJson) {
  console.log(JSON.stringify({ bindHandLift, clips: results }, null, 2));
} else {
  console.log(`file: ${file}`);
  console.log(`bind hand lift above hips: L=${bindHandLift.L?.toFixed(3)} R=${bindHandLift.R?.toFixed(3)}`);
  console.log("clip            dur(s)  liftL   liftR   armDev  selDev  flag");
  for (const r of results) {
    console.log(
      `${r.clip.padEnd(14)} ${String(r.duration).padStart(6)}  ${String(r.handLiftL).padStart(6)}  ${String(r.handLiftR).padStart(6)}  ${String(r.armDevDeg).padStart(6)}  ${String(r.selDevDeg).padStart(6)}${flags(r)}`
    );
  }
}
