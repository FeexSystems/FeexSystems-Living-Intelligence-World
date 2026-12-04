#!/usr/bin/env node
/**
 * author_explain_aware_clips.mjs — re-author the Explain and Aware clips on the
 * active AvatarSDK contract rig.
 *
 * Why this exists: the shipped Explain clip is a static forward-pitched crouch
 * with both hands pinned at face height, and Aware is a hand-to-mouth gesture.
 * Both name-bind straight into the product (`PRESENTATION_TO_CLIP`), so the fix
 * has to be in the GLB. The repo's Blender authoring scripts are not runnable in
 * this environment, and the clips need to sit on the rig's real Idle base so the
 * arms, fingers, breathing and loop seam stay correct.
 *
 * Method, per frame:
 *   1. sample the rig's Idle clip (all 73 joints: translation/rotation/scale),
 *      phase-mapped so the authored clip's start and end land on Idle phase 0
 *      (seamless loop);
 *   2. add an upper-body layer (chest yaw, head yaw/pitch) as world-space
 *      rotations converted back to local;
 *   3. solve two-bone IK for the gesturing arm(s) toward targets expressed in
 *      the chest frame, so the hand follows breathing and torso rotation;
 *   4. bake all channels at 30 Hz, replacing only the named animations.
 *
 * No dependencies, no Blender: the GLB is parsed, the animation blocks are
 * appended to the BIN chunk and the two animations are swapped by name. Because
 * swapping by name leaves the replaced samplers' accessors unreachable, a
 * garbage-collection pass then drops every accessor no scene, skin, mesh or
 * animation references and repacks the BIN chunk, so repeated authoring does not
 * accumulate orphaned animation blocks.
 *
 * Usage:
 *   node scripts/authoring/author_explain_aware_clips.mjs <in.glb> <out.glb>
 */

import fs from "node:fs";

const [IN, OUT] = process.argv.slice(2);
if (!IN || !OUT) {
  console.error("usage: author_explain_aware_clips.mjs <in.glb> <out.glb>");
  process.exit(2);
}

const FPS = 30;

// ── GLB container ───────────────────────────────────────────────────────────
const src = fs.readFileSync(IN);
// An authored file is marked and refused as input: the base layer is the rig's
// Idle clip and the hand targets are authored against the pristine rest pose, so
// re-baking an already-authored file is not a supported operation. (The replaced
// blocks are garbage-collected below, so --force would not grow the file.)
const FORCE = process.argv.includes("--force");
// pad the source BIN to a 4-byte boundary so appended float data stays aligned
const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB");
const jsonLen = dv.getUint32(12, true);
const json = JSON.parse(src.subarray(20, 20 + jsonLen).toString("utf8"));
if (json.asset?.extras?.feexAuthoredClips && !FORCE) {
  console.error(
    "input already has re-authored Explain/Aware clips; bake from the pre-authored GLB instead",
  );
  process.exit(3);
}
const binChunkLen = dv.getUint32(20 + jsonLen, true);
const bin = Buffer.concat([
  Buffer.from(src.subarray(20 + jsonLen + 8, 20 + jsonLen + 8 + binChunkLen)),
  Buffer.alloc((4 - (binChunkLen % 4)) % 4),
]);

function readAccessor(i) {
  const a = json.accessors[i];
  const bv = json.bufferViews[a.bufferView];
  const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type];
  if (a.componentType !== 5126) throw new Error(`accessor ${i} not float`);
  const off = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const out = new Float64Array(a.count * comps);
  for (let k = 0; k < out.length; k++) out[k] = bin.readFloatLE(off + k * 4);
  return { data: out, comps, count: a.count };
}

// ── quaternion / vector helpers (x, y, z, w) ────────────────────────────────
const qMul = (a, b) => {
  const [x, y, z, w] = a, [X, Y, Z, W] = b;
  return [
    x * W + y * Z - z * Y + w * X,
    y * W + z * X - x * Z + w * Y,
    z * W + x * Y - y * X + w * Z,
    w * W - x * X - y * Y - z * Z,
  ];
};
const qConj = (q) => [-q[0], -q[1], -q[2], q[3]];
const qNorm = (q) => {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
};
const qAxis = (axis, ang) => {
  const h = ang / 2, s = Math.sin(h);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(h)];
};
const qRot = (q, v) => {
  const [x, y, z, w] = q, [vx, vy, vz] = v;
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  return [
    vx + w * tx + y * tz - z * ty,
    vy + w * ty + z * tx - x * tz,
    vz + w * tz + x * ty - y * tx,
  ];
};
const vSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vScale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const vDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vLen = (a) => Math.hypot(a[0], a[1], a[2]);
const vNorm = (a) => {
  const l = vLen(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const vCross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
function qFromTo(from, to) {
  const f = vNorm(from), t = vNorm(to);
  const d = vDot(f, t);
  if (d < -0.999999) {
    // 180°: any perpendicular axis
    const axis = vNorm(vCross(f, [0, 1, 0]));
    return qAxis(vLen(axis) ? axis : [1, 0, 0], Math.PI);
  }
  const c = vCross(f, t);
  return qNorm([c[0], c[1], c[2], 1 + d]);
}
const smoother = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const lerp = (a, b, t) => a + (b - a) * t;
const lerp3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// ── rig ─────────────────────────────────────────────────────────────────────
const nodes = json.nodes;
const nodeName = nodes.map((n) => n.name);
const parent = nodes.map(() => -1);
nodes.forEach((n, i) => (n.children || []).forEach((c) => (parent[c] = i)));
const N = (name) => {
  const i = nodeName.indexOf(name);
  if (i < 0) throw new Error(`missing joint ${name}`);
  return i;
};
const JOINT = ["hips", "spine", "chest", "neck", "head",
  "clavicle_L", "upperarm_L", "forearm_L", "hand_L",
  "clavicle_R", "upperarm_R", "forearm_R", "hand_R"].map(N);

const restT = nodes.map((n) => n.translation || [0, 0, 0]);
const restR = nodes.map((n) => n.rotation || [0, 0, 0, 1]);
const restS = nodes.map((n) => n.scale || [1, 1, 1]);

function buildWorld(local) {
  const world = new Array(nodes.length);
  const depth = (i) => {
    let d = 0;
    while (parent[i] >= 0) { i = parent[i]; d++; }
    return d;
  };
  const order = [...nodes.keys()].sort((a, b) => depth(a) - depth(b));
  for (const i of order) {
    const p = parent[i];
    const pq = p >= 0 ? world[p].q : [0, 0, 0, 1];
    const pp = p >= 0 ? world[p].p : [0, 0, 0];
    const rt = qRot(pq, local[i].t);
    world[i] = { p: vAdd(pp, rt), q: qMul(pq, local[i].r) };
  }
  return world;
}

// world transform of an arbitrary local-rotation override, keeping rest TRS
function restWorld(overrides = new Map()) {
  const local = nodes.map((n, i) => ({
    t: restT[i],
    r: overrides.get(i) ?? restR[i],
  }));
  return buildWorld(local);
}

// ── Idle sampling (the base layer) ──────────────────────────────────────────
const idle = json.animations.find((a) => a.name === "Idle");
if (!idle) throw new Error("Idle clip missing");
const idleChannels = new Map();
let idleDur = 0;
for (const ch of idle.channels) {
  const s = idle.samplers[ch.sampler];
  const input = readAccessor(s.input);
  const output = readAccessor(s.output);
  for (let k = 0; k < input.data.length; k++) idleDur = Math.max(idleDur, input.data[k]);
  const key = `${ch.target.node}:${ch.target.path}`;
  idleChannels.set(key, { t: input.data, v: output.data, comps: output.comps });
}
function sampleIdle(node, path, t) {
  const ch = idleChannels.get(`${node}:${path}`);
  if (!ch) return null;
  const { t: times, v, comps } = ch;
  let k = 0;
  while (k < times.length - 2 && times[k + 1] < t) k++;
  const t0 = times[k], t1 = times[k + 1] ?? t0;
  const u = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
  const out = new Array(comps);
  for (let c = 0; c < comps; c++) out[c] = v[k * comps + c] * (1 - u) + v[(k + 1) * comps + c] * u;
  return out;
}

// ── pose maths ──────────────────────────────────────────────────────────────
function solveArm(world, side, targetWorld, poleWorld, wristRollRad = 0, handBaseLocal = null) {
  const upper = N(`upperarm_${side}`), fore = N(`forearm_${side}`), hand = N(`hand_${side}`);
  const S = world[upper].p;
  // bone lengths come from the rig's own joint offsets
  const L1 = vLen(nodes[fore].translation);
  const L2 = vLen(nodes[hand].translation);
  const d = vSub(targetWorld, S);
  const raw = vLen(d);
  const dist = Math.min(Math.max(raw, Math.abs(L1 - L2) + 1e-3), L1 + L2 - 1e-3);
  const n = vNorm(d);
  const reached = vAdd(S, vScale(n, dist));

  let pole = vSub(poleWorld, S);
  pole = vSub(pole, vScale(n, vDot(pole, n)));
  if (vLen(pole) < 1e-5) pole = vCross(n, [0, 0, 1]);
  pole = vNorm(pole);
  const cosA = (L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const elbow = vAdd(vAdd(S, vScale(n, L1 * cosA)), vScale(pole, L1 * sinA));

  const curU = vNorm(vSub(world[fore].p, S));
  const wantU = vNorm(vSub(elbow, S));
  const qU = qNorm(qMul(qFromTo(curU, wantU), world[upper].q));
  const localU = qNorm(qMul(qConj(world[parent[upper]].q), qU));

  // forearm sits at its rest offset from the shoulder, rotated by the new
  // upper-arm world rotation; then align it at the solved elbow toward the target
  const foreLocalNoRot = qNorm(qMul(qConj(qU), world[fore].q));
  const forePos = vAdd(S, qRot(qU, nodes[fore].translation));
  const handPos0 = vAdd(forePos, qRot(qMul(qU, foreLocalNoRot), nodes[hand].translation));
  const curF = vNorm(vSub(handPos0, forePos));
  const wantF = vNorm(vSub(reached, forePos));
  const qF = qNorm(qMul(qFromTo(curF, wantF), qMul(qU, foreLocalNoRot)));
  const localF = qNorm(qMul(qConj(qU), qF));

  // wrist: keep Idle's hand orientation, then roll about the forearm axis so the
  // palm turns up/forward instead of staying pressed against the body
  const handLocalBase = handBaseLocal ?? restR[hand];
  let localH = handLocalBase;
  if (Math.abs(wristRollRad) > 1e-4) {
    const qRoll = qAxis(wantF, wristRollRad);
    const handWorld = qMul(qF, handLocalBase);
    const rolled = qMul(qRoll, handWorld);
    localH = qNorm(qMul(qConj(qF), rolled));
  }
  return { upper, fore, hand, localU, localF, localH };
}

function rebuildSubtree(local, world, rootIdx) {
  // depth-first refresh for a node and its descendants
  const stack = [rootIdx];
  while (stack.length) {
    const i = stack.pop();
    const p = parent[i];
    const pq = p >= 0 ? world[p].q : [0, 0, 0, 1];
    const pp = p >= 0 ? world[p].p : [0, 0, 0];
    world[i] = { p: vAdd(pp, qRot(pq, local[i].t)), q: qMul(pq, local[i].r) };
    for (const c of nodes[i].children || []) stack.push(c);
  }
}

// ── clip authoring ──────────────────────────────────────────────────────────
const chestIdx = N("chest"), headIdx = N("head");

// gesture targets are authored in the chest frame at Idle phase 0
const idle0Local = nodes.map((n, i) => ({
  t: sampleIdle(i, "translation", 0) ?? restT[i],
  r: sampleIdle(i, "rotation", 0) ?? restR[i],
}));
const idle0 = buildWorld(idle0Local);
const chest0 = idle0[chestIdx];
const toChestFrame = (worldPoint) => qRot(qConj(chest0.q), vSub(worldPoint, chest0.p));

const EXPLAIN = {
  name: "Explain",
  dur: 2.9,
  // wrist targets, world coords at rest height, converted to the chest frame
  right: toChestFrame([-0.105, 1.375, 0.315]),
  left: toChestFrame([0.300, 1.290, 0.268]),
  rightPole: toChestFrame([-0.95, 0.55, -0.55]),
  leftPole: toChestFrame([0.90, 0.55, -0.50]),
  // palm roll about the forearm axis; sign is chosen by looking at the render
  rollR: Number(process.env.ROLL_R ?? 80),
  rollL: Number(process.env.ROLL_L ?? 35),
  chestYaw: [-5.0, 0],
  headYaw: [-3.0, 0],
  headPitch: [4.0, 0],
};
const AWARE = {
  name: "Aware",
  dur: 3.4,
  chestYaw: [1.8, 0.6],
  headYaw: [7.0, 1.5],
  headPitch: [1.6, 0.4],
};

function raiseCurve(t, dur) {
  // 0 → 1 by 0.55 s, hold, back to 0 by the final 0.75 s
  const up = smoother(t / 0.55);
  const down = smoother((dur - t) / 0.75);
  return Math.min(up, down);
}

function authorExplain(t, dur) {
  const baseLocal = [];
  const phase = (t / dur) * idleDur;
  for (let i = 0; i < nodes.length; i++) {
    baseLocal[i] = {
      t: sampleIdle(i, "translation", phase) ?? restT[i],
      r: sampleIdle(i, "rotation", phase) ?? restR[i],
      s: sampleIdle(i, "scale", phase) ?? restS[i],
    };
  }
  const world = buildWorld(baseLocal);
  const r = raiseCurve(t, dur);
  // two conversational beats while the hand is up: forward/back and rise/fall
  const beat = r * Math.sin(t * Math.PI * 2.2 + 0.6) * 0.05;
  const lift = r * Math.sin(t * Math.PI * 4.4 + 1.1) * 0.018;
  const sway = r * Math.sin(t * Math.PI * 1.1) * 0.02;

  // chest yaw, then head yaw/pitch (world-space deltas, converted to local)
  const yaw = qAxis([0, 1, 0], (EXPLAIN.chestYaw[0] * Math.PI) / 180 * r);
  baseLocal[chestIdx].r = qNorm(qMul(qConj(world[parent[chestIdx]].q), qMul(yaw, world[chestIdx].q)));
  rebuildSubtree(baseLocal, world, chestIdx);

  const hy = qAxis([0, 1, 0], (EXPLAIN.headYaw[0] * Math.PI) / 180 * r);
  const hp = qAxis([1, 0, 0], ((EXPLAIN.headPitch[0] + Math.sin(t * Math.PI * 2.2 + 0.6) * 2.5 * r) * Math.PI) / 180);
  baseLocal[headIdx].r = qNorm(qMul(qConj(world[parent[headIdx]].q), qMul(hp, qMul(hy, world[headIdx].q))));
  rebuildSubtree(baseLocal, world, headIdx);

  const chest = world[chestIdx];
  const target = (offset, extra = 0) =>
    vAdd(chest.p, qRot(chest.q, [offset[0] + sway, offset[1] + lift, offset[2] + extra]));
  const pole = (offset) => vAdd(chest.p, qRot(chest.q, offset));

  for (const side of ["R", "L"]) {
    const key = side === "R" ? "right" : "left";
    const wrist = world[N(`hand_${side}`)].p;
    const blend = r;
    const restChest = toChestFrame(wrist);
    const goal = lerp3(restChest, EXPLAIN[key], blend);
    const roll = ((side === "R" ? EXPLAIN.rollR : EXPLAIN.rollL) * Math.PI) / 180;
    const { upper, fore, hand, localU, localF, localH } = solveArm(
      world,
      side,
      target(goal, beat * (side === "R" ? 1 : 0.5)),
      pole(side === "R" ? EXPLAIN.rightPole : EXPLAIN.leftPole),
      roll * blend,
      baseLocal[N(`hand_${side}`)].r,
    );
    baseLocal[upper].r = localU;
    baseLocal[fore].r = localF;
    baseLocal[hand].r = localH;
    rebuildSubtree(baseLocal, world, upper);
  }
  return baseLocal;
}

function authorAware(t, dur) {
  const baseLocal = [];
  const phase = (t / dur) * idleDur;
  for (let i = 0; i < nodes.length; i++) {
    baseLocal[i] = {
      t: sampleIdle(i, "translation", phase) ?? restT[i],
      r: sampleIdle(i, "rotation", phase) ?? restR[i],
      s: sampleIdle(i, "scale", phase) ?? restS[i],
    };
  }
  const world = buildWorld(baseLocal);
  // a slow attend-and-return: 0 at both ends so the clip loops
  const u = t / dur;
  const attend = smoother(Math.min(1, u / 0.3)) * smoother(Math.min(1, (1 - u) / 0.3));

  const yawC = qAxis([0, 1, 0], (AWARE.chestYaw[0] * Math.PI) / 180 * attend);
  baseLocal[chestIdx].r = qNorm(qMul(qConj(world[parent[chestIdx]].q), qMul(yawC, world[chestIdx].q)));
  rebuildSubtree(baseLocal, world, chestIdx);

  const hy = qAxis([0, 1, 0], (AWARE.headYaw[0] * Math.PI) / 180 * attend);
  const hp = qAxis([1, 0, 0], (AWARE.headPitch[0] * Math.PI) / 180 * attend);
  baseLocal[headIdx].r = qNorm(qMul(qConj(world[parent[headIdx]].q), qMul(hp, qMul(hy, world[headIdx].q))));
  rebuildSubtree(baseLocal, world, headIdx);
  return baseLocal;
}

// ── bake into the GLB ───────────────────────────────────────────────────────
const newViews = [];
const newAccessors = [];
let binAppend = [];
let appendLen = bin.length;

function addAccessor(values, type, comps, withMinMax) {
  const buf = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => buf.writeFloatLE(v, i * 4));
  // 4-byte alignment guaranteed by float32 payloads
  newViews.push({ buffer: 0, byteOffset: appendLen, byteLength: buf.length });
  binAppend.push(buf);
  appendLen += buf.length;
  const acc = {
    bufferView: json.bufferViews.length + newViews.length - 1,
    componentType: 5126,
    count: values.length / comps,
    type,
  };
  if (withMinMax) {
    acc.min = [Math.min(...values)];
    acc.max = [Math.max(...values)];
  }
  newAccessors.push(acc);
  return json.accessors.length + newAccessors.length - 1;
}

function bakeClip(spec, author) {
  const frames = Math.round(spec.dur * FPS) + 1;
  const times = [];
  for (let f = 0; f < frames; f++) times.push((f / (frames - 1)) * spec.dur);
  const timeAcc = addAccessor(times, "SCALAR", 1, true);

  const channels = [];
  for (let node = 0; node < nodes.length; node++) {
    // only skin joints are animated in the source clips
    if (!json.skins[0].joints.includes(node)) continue;
    const rot = [];
    const trn = [];
    const scl = [];
    for (let f = 0; f < frames; f++) {
      const local = author(times[f], spec.dur);
      const r = local[node].r, t = local[node].t, s = local[node].s;
      rot.push(r[0], r[1], r[2], r[3]);
      trn.push(t[0], t[1], t[2]);
      scl.push(s[0], s[1], s[2]);
    }
    const rotAcc = addAccessor(rot, "VEC4", 4, false);
    const trnAcc = addAccessor(trn, "VEC3", 3, false);
    const sclAcc = addAccessor(scl, "VEC3", 3, false);
    channels.push(
      { sampler: channels.length, target: { node, path: "rotation" } },
      { sampler: channels.length + 1, target: { node, path: "translation" } },
      { sampler: channels.length + 2, target: { node, path: "scale" } },
    );
    // samplers are appended in the same order as channels
    channels._samplers ??= [];
    channels._samplers.push(
      { input: timeAcc, output: rotAcc, interpolation: "LINEAR" },
      { input: timeAcc, output: trnAcc, interpolation: "LINEAR" },
      { input: timeAcc, output: sclAcc, interpolation: "LINEAR" },
    );
  }
  return { name: spec.name, channels, samplers: channels._samplers };
}

// The author() call above is per-node-per-frame; memoise frames so the rig is
// solved once per frame instead of once per node.
const frameCache = new Map();
function cached(author, dur) {
  return (t) => {
    const key = `${author.name}:${t.toFixed(5)}`;
    if (!frameCache.has(key)) frameCache.set(key, author(t, dur));
    return frameCache.get(key);
  };
}

const explain = bakeClip(EXPLAIN, cached(authorExplain, EXPLAIN.dur));
const aware = bakeClip(AWARE, cached(authorAware, AWARE.dur));

json.asset.extras = {
  ...(json.asset.extras || {}),
  feexAuthoredClips: {
    clips: [explain.name, aware.name],
    tool: "scripts/authoring/author_explain_aware_clips.mjs",
    fps: FPS,
    authoredOn: new Date().toISOString().slice(0, 10),
  },
};

// append the new buffer data
json.buffers[0].byteLength = appendLen;
const newBin = Buffer.concat([bin, ...binAppend]);
json.bufferViews.push(...newViews);
json.accessors.push(...newAccessors);

for (const clip of [explain, aware]) {
  const idx = json.animations.findIndex((a) => a.name === clip.name);
  if (idx < 0) throw new Error(`animation ${clip.name} not found`);
  json.animations[idx] = { name: clip.name, channels: clip.channels, samplers: clip.samplers };
}

// ── garbage collection of the replaced blocks ───────────────────────────────
// Swapping animations by name leaves the old samplers' accessors unreachable
// from every scene, mesh, skin and animation, but their bytes still ship. This
// pass drops those accessors, repacks the BIN chunk and rewrites the references.
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const COMPONENT_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

function pruneUnreachableAccessors(json, bin) {
  const isIndex = (v) => typeof v === "number" && Number.isInteger(v) && v >= 0;
  const accRefs = new Set();
  const directViews = new Set(); // bufferViews referenced by images / Draco payloads

  // walk the document, but not the accessor definitions themselves: their
  // bufferView fields describe dead data too, so they are collected below,
  // only for the accessors that survive
  const scan = (node) => {
    if (!node || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      if (key === "accessors") continue;
      if (key === "bufferView" && isIndex(value)) directViews.add(value);
      else if (
        (key === "input" || key === "output" || key === "indices" ||
          key === "inverseBindMatrices") && isIndex(value)
      ) accRefs.add(value);
      if (value && typeof value === "object") scan(value);
    }
  };
  scan(json);
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives || []) {
      for (const v of Object.values(prim.attributes || {})) if (isIndex(v)) accRefs.add(v);
      for (const t of prim.targets || []) {
        for (const v of Object.values(t || {})) if (isIndex(v)) accRefs.add(v);
      }
    }
  }

  const kept = [...accRefs].sort((a, b) => a - b);
  const byView = new Map();
  for (const i of kept) {
    const acc = json.accessors[i];
    // sparse accessors may have no base bufferView (their base is implicit zeros),
    // but the sparse payload views are still live and must be kept whole
    if (acc.sparse) {
      directViews.add(acc.sparse.indices.bufferView);
      directViews.add(acc.sparse.values.bufferView);
    }
    if (acc.bufferView === undefined) continue; // Draco placeholder accessors
    if (!byView.has(acc.bufferView)) byView.set(acc.bufferView, []);
    byView.get(acc.bufferView).push(i);
  }

  const span = (acc) => {
    const view = json.bufferViews[acc.bufferView];
    const elem = COMPONENTS[acc.type] * COMPONENT_BYTES[acc.componentType];
    const stride = view.byteStride || elem;
    const start = (view.byteOffset || 0) + (acc.byteOffset || 0);
    return { start, end: start + (acc.count - 1) * stride + elem };
  };

  const outViews = [];
  const outSegments = []; // { sourceStart, length, accessors: [{ index, byteOffset }] }
  const placement = new Map(); // accessor index -> new view index
  const viewRemap = new Map(); // old view index -> new view index (views kept whole)

  for (let v = 0; v < json.bufferViews.length; v++) {
    const view = json.bufferViews[v];
    const live = byView.get(v) || [];
    const atomic = directViews.has(v) || view.byteStride !== undefined;
    if (!live.length && !directViews.has(v)) continue; // whole view is dead
    if (atomic) {
      // interleaved vertex data and compressed/image payloads cannot be split
      outViews.push({
        ...(view.target !== undefined ? { target: view.target } : {}),
        ...(view.byteStride !== undefined ? { byteStride: view.byteStride } : {}),
        byteLength: view.byteLength,
      });
      outSegments.push({
        sourceStart: view.byteOffset || 0,
        length: view.byteLength,
        accessors: live.map((index) => ({ index, byteOffset: json.accessors[index].byteOffset || 0 })),
      });
      viewRemap.set(v, outViews.length - 1);
      for (const index of live) placement.set(index, outViews.length - 1);
      continue;
    }
    // plain packed view: keep only the byte runs the surviving accessors cover
    const spans = live.map((index) => ({ index, ...span(json.accessors[index]) }))
      .sort((a, b) => a.start - b.start);
    const runs = [];
    for (const s of spans) {
      const last = runs[runs.length - 1];
      if (last && s.start <= last.end) {
        last.end = Math.max(last.end, s.end);
        last.items.push(s);
      } else runs.push({ start: s.start, end: s.end, items: [s] });
    }
    for (const run of runs) {
      outViews.push({ ...(view.target !== undefined ? { target: view.target } : {}), byteLength: run.end - run.start });
      outSegments.push({
        sourceStart: run.start,
        length: run.end - run.start,
        accessors: run.items.map((s) => ({ index: s.index, byteOffset: s.start - run.start })),
      });
      for (const s of run.items) placement.set(s.index, outViews.length - 1);
    }
  }

  // lay the segments out with 4-byte alignment, then point the accessors at them
  const chunks = [];
  let cursor = 0;
  outSegments.forEach((seg, i) => {
    const pad = (4 - (cursor % 4)) % 4;
    if (pad) {
      chunks.push(Buffer.alloc(pad));
      cursor += pad;
    }
    outViews[i].buffer = 0;
    outViews[i].byteOffset = cursor;
    outSegments[i].newStart = cursor;
    for (const ref of seg.accessors) {
      const acc = json.accessors[ref.index];
      acc.byteOffset = ref.byteOffset;
      if (ref.byteOffset === 0) delete acc.byteOffset;
    }
    chunks.push(bin.subarray(seg.sourceStart, seg.sourceStart + seg.length));
    cursor += seg.length;
  });

  // views kept whole are still referenced by index from images and Draco payloads
  const fixViews = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) fixViews(item);
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "bufferView" && isIndex(value)) {
        if (!viewRemap.has(value)) throw new Error(`bufferView ${value} was pruned but is still referenced`);
        node[key] = viewRemap.get(value);
      } else if (value && typeof value === "object") fixViews(value);
    }
  };
  for (const [key, value] of Object.entries(json)) {
    if (key === "accessors") continue; // accessor views are remapped through `placement`
    if (value && typeof value === "object") fixViews(value);
  }

  // remap accessor indices: drop nothing until every reference has been rewritten
  const remap = new Map();
  kept.forEach((oldIndex, newIndex) => remap.set(oldIndex, newIndex));
  const fix = (node) => {
    if (!node || typeof node !== "object") return;
    // arrays are walked by index: bakeClip hangs its sampler list off the
    // channels array, so a key walk would remap the same accessors twice
    if (Array.isArray(node)) {
      for (const item of node) fix(item);
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (
        (key === "input" || key === "output" || key === "indices" ||
          key === "inverseBindMatrices") && isIndex(value)
      ) node[key] = remap.get(value);
      else if (value && typeof value === "object") fix(value);
    }
  };
  for (const [key, value] of Object.entries(json)) {
    if (key === "accessors") continue;
    if (key === "indices" && isIndex(value)) json[key] = remap.get(value);
    else if (value && typeof value === "object") fix(value);
  }
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives || []) {
      for (const k of Object.keys(prim.attributes || {})) prim.attributes[k] = remap.get(prim.attributes[k]);
      for (const target of prim.targets || []) {
        for (const k of Object.keys(target || {})) target[k] = remap.get(target[k]);
      }
    }
  }

  const deadAccessors = json.accessors.length - kept.length;
  const deadBytes = bin.length - cursor;
  json.accessors = kept.map((i) => json.accessors[i]);
  for (const [index, viewIndex] of placement) json.accessors[remap.get(index)].bufferView = viewIndex;
  for (const acc of json.accessors) {
    if (!acc.sparse) continue;
    acc.sparse.indices.bufferView = viewRemap.get(acc.sparse.indices.bufferView);
    acc.sparse.values.bufferView = viewRemap.get(acc.sparse.values.bufferView);
  }
  json.bufferViews = outViews;
  json.buffers[0] = { ...json.buffers[0], byteLength: cursor };

  const out = { bin: Buffer.concat(chunks, cursor), deadAccessors, deadBytes, views: outViews.length };
  validateGlb(json, out.bin);
  return out;
}

// refuse to write anything a loader would choke on: every reference resolves, and
// every accessor sits inside its bufferView at a legal alignment
function validateGlb(json, bin) {
  const check = (v, max, label) => {
    if (!Number.isInteger(v) || v < 0 || v >= max) throw new Error(`${label}: reference ${v} out of range`);
  };
  for (let i = 0; i < json.accessors.length; i++) {
    const acc = json.accessors[i];
    if (acc.bufferView === undefined) continue;
    check(acc.bufferView, json.bufferViews.length, `accessor ${i} bufferView`);
    const view = json.bufferViews[acc.bufferView];
    const bytes = COMPONENT_BYTES[acc.componentType];
    const elem = COMPONENTS[acc.type] * bytes;
    const stride = view.byteStride || elem;
    const start = (view.byteOffset || 0) + (acc.byteOffset || 0);
    if (start % bytes !== 0) throw new Error(`accessor ${i} is not ${bytes}-byte aligned`);
    if ((acc.byteOffset || 0) + (acc.count - 1) * stride + elem > view.byteLength) {
      throw new Error(`accessor ${i} overruns bufferView ${acc.bufferView}`);
    }
    if (start + (acc.count - 1) * stride + elem > bin.length) throw new Error(`accessor ${i} overruns the BIN chunk`);
  }
  for (const acc of json.accessors) {
    if (acc.sparse) {
      check(acc.sparse.indices.bufferView, json.bufferViews.length, "sparse indices bufferView");
      check(acc.sparse.values.bufferView, json.bufferViews.length, "sparse values bufferView");
    }
  }
  for (const anim of json.animations || []) {
    for (const ch of anim.channels) check(ch.sampler, anim.samplers.length, `${anim.name} channel sampler`);
    for (const s of anim.samplers) {
      check(s.input, json.accessors.length, `${anim.name} sampler input`);
      check(s.output, json.accessors.length, `${anim.name} sampler output`);
    }
  }
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives || []) {
      for (const v of Object.values(prim.attributes || {})) check(v, json.accessors.length, "mesh attribute");
      for (const t of prim.targets || []) {
        for (const v of Object.values(t || {})) check(v, json.accessors.length, "mesh morph target");
      }
      const draco = prim.extensions?.KHR_draco_mesh_compression;
      if (draco) check(draco.bufferView, json.bufferViews.length, "draco bufferView");
    }
  }
  for (const image of json.images || []) {
    if (image.bufferView !== undefined) check(image.bufferView, json.bufferViews.length, "image bufferView");
  }
  for (const view of json.bufferViews) {
    if ((view.byteOffset || 0) + view.byteLength > bin.length) throw new Error("bufferView overruns the BIN chunk");
  }
}

const gc = pruneUnreachableAccessors(json, newBin);
const outBin = gc.bin;

// ── write GLB ───────────────────────────────────────────────────────────────
let jsonStr = JSON.stringify(json);
while (Buffer.byteLength(jsonStr) % 4 !== 0) jsonStr += " ";
const jsonBuf = Buffer.from(jsonStr, "utf8");
const binPad = (4 - (outBin.length % 4)) % 4;
const binOut = Buffer.concat([outBin, Buffer.alloc(binPad)]);
const total = 12 + 8 + jsonBuf.length + 8 + binOut.length;
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(total, 8);
const jsonHeader = Buffer.alloc(8);
jsonHeader.writeUInt32LE(jsonBuf.length, 0);
jsonHeader.writeUInt32LE(0x4e4f534a, 4);
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(binOut.length, 0);
binHeader.writeUInt32LE(0x004e4942, 4);

fs.writeFileSync(OUT, Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binOut]));
console.log(`wrote ${OUT} (${total} bytes)`);
console.log(`Explain ${EXPLAIN.dur}s, Aware ${AWARE.dur}s, ${FPS} fps`);
console.log(
  `pruned ${gc.deadAccessors} unreachable accessors / ${gc.deadBytes} bytes of replaced clip data ` +
    `(${json.bufferViews.length} bufferViews after repack)`,
);
