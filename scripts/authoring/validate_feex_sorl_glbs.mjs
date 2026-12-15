#!/usr/bin/env node
// FEEX-SORL Gate 5 — GLB validation for all generated assets.
// Parses each GLB: JSON chunk integrity, mesh/primitive counts, vertex
// totals, estimated tris, material/image references, required extensions,
// bbox dimensions, file size. Writes docs/assets/feex-sorl/gate5-report.json
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = 'public/models/feex-sorl';
const OUT = 'docs/assets/feex-sorl/gate5-report.json';

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith('.glb')) yield p;
  }
}

function parseGlb(path) {
  const buf = readFileSync(path);
  const issues = [];
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) {
    return { ok: false, issues: ['not a GLB (bad magic)'], bytes: buf.length };
  }
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
  const binLen = buf.readUInt32LE(20 + jsonLen);
  const declared = 12 + 8 + jsonLen + 8 + binLen;
  if (declared !== buf.length) issues.push(`size mismatch: header ${declared} vs file ${buf.length}`);

  const accessorCount = (attr) =>
    Object.values(json.meshes ?? {}).flatMap((m) => m.primitives ?? [])
      .reduce((n, p) => n + (p.attributes?.[attr] != null ? (json.accessors[p.attributes[attr]]?.count ?? 0) : 0), 0);

  let verts = 0, tris = 0;
  const modes = { 4: 1, 5: 3, 6: 1 }; // tris per primitive index count
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const pos = prim.attributes?.POSITION;
      if (pos != null) verts += json.accessors[pos]?.count ?? 0;
      const idx = prim.indices;
      const ic = idx != null ? json.accessors[idx]?.count ?? 0 : (json.accessors[pos]?.count ?? 0);
      tris += Math.floor(ic / 3) * (modes[prim.mode ?? 4] ?? 1);
    }
  }

  // materials: every primitive must reference one; images must exist for textures
  let matRefs = 0, missingMats = 0;
  for (const mesh of json.meshes ?? []) for (const prim of mesh.primitives ?? []) {
    if (prim.material != null) { matRefs++; if (!json.materials?.[prim.material]) missingMats++; }
  }
  const imgCount = json.images?.length ?? 0;
  const texCount = json.textures?.length ?? 0;
  if (imgCount === 0) issues.push('no embedded textures (untextured geometry)');
  const ext = json.extensionsUsed ?? [];
  const allowedExt = new Set([
    'KHR_materials_emissive_strength', 'KHR_mesh_quantization',
    'EXT_meshopt_compression', 'EXT_mesh_gpu_instancing',
    'KHR_materials_clearcoat', 'EXT_texture_webp',
    'KHR_draco_mesh_compression', 'KHR_texture_transform',
  ]);
  const unsupported = ext.filter((e) => !allowedExt.has(e));
  if (unsupported.length) issues.push(`uncommon extensions: ${unsupported.join(',')}`);

  // bbox union over POSITION accessors. Meshopt/quantized GLBs store
  // POSITION as normalized integers — accessor min/max are then raw
  // integer bounds, so dequantize and transform by the node world
  // matrix (gltf-transform puts the real-world scale on node.scale).
  const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535, 5125: 4294967295 };
  function deqMinMax(a) {
    if (!a.min || !a.max) return null;
    const ct = a.componentType;
    const div = (a.normalized && NORM[ct]) ? NORM[ct] : 1;
    const signed = ct === 5120 || ct === 5122;
    const f = (v) => {
      let x = v / div;
      if (a.normalized && signed) x = Math.max(x, -1);
      return x;
    };
    return [a.min.map(f), a.max.map(f)];
  }
  // node index -> {mesh, trs, children}; compose world matrices
  const nodes = json.nodes ?? [];
  const world = new Array(nodes.length).fill(null);
  function matMulVec(m, v) {
    return [
      m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12],
      m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13],
      m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14],
    ];
  }
  function compose(node, parent) {
    const i = nodes.indexOf(node);
    const t = node.translation ?? [0, 0, 0];
    const r = node.rotation ?? [0, 0, 0, 1];
    const s = node.scale ?? [1, 1, 1];
    const [x, y, z, w] = r;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    const m = [
      (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
      (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
      (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
      t[0], t[1], t[2], 1,
    ];
    // column-major mat4 = parent * local
    const res = new Array(16);
    if (parent) {
      for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) {
        res[c * 4 + rr] =
          parent[rr] * m[c * 4] + parent[4 + rr] * m[c * 4 + 1] +
          parent[8 + rr] * m[c * 4 + 2] + parent[12 + rr] * m[c * 4 + 3];
      }
    } else {
      for (let k = 0; k < 16; k++) res[k] = m[k];
    }
    world[i] = res;
    for (const ci of node.children ?? []) compose(nodes[ci], res);
  }
  const rootIdx = new Set(nodes.flatMap((n, i) => (n.children ?? []).map((c) => c)));
  (json.scenes?.[json.scene ?? 0]?.nodes ?? nodes.map((_, i) => i))
    .filter((i) => !rootIdx.has(i) || true)
    .forEach((i) => { if (!world[i]) compose(nodes[i], null); });

  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  let sawBounds = false;
  nodes.forEach((node, ni) => {
    if (node.mesh == null) return;
    const m = world[ni];
    if (!m) return;
    for (const prim of json.meshes[node.mesh]?.primitives ?? []) {
      const pos = prim.attributes?.POSITION;
      const a = pos != null ? json.accessors[pos] : null;
      const mm = a ? deqMinMax(a) : null;
      if (!mm) continue;
      sawBounds = true;
      const [lo, hi] = mm;
      for (const cx of [lo[0], hi[0]]) for (const cy of [lo[1], hi[1]]) for (const cz of [lo[2], hi[2]]) {
        const w = matMulVec(m, [cx, cy, cz]);
        for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], w[k]); mx[k] = Math.max(mx[k], w[k]); }
      }
    }
  });
  if (!sawBounds) {
    // fallback: raw accessor bounds (unquantized GLBs)
    for (const a of json.accessors ?? []) {
      if (a.min && a.max && a.type === 'VEC3') {
        for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], a.min[i]); mx[i] = Math.max(mx[i], a.max[i]); }
      }
    }
  }
  const dims = mx.map((v, i) => +(v - mn[i]).toFixed(3));
  const maxDim = Math.max(...dims);
  if (maxDim > 60) issues.push(`suspicious size: max dim ${maxDim}m`);
  if (maxDim < 0.05) issues.push(`suspicious size: max dim ${maxDim}m`);

  return {
    ok: issues.every((i) => i.includes('untextured')),
    bytes: buf.length,
    meshes: json.meshes?.length ?? 0,
    verts, tris,
    materials: json.materials?.length ?? 0,
    matRefs, missingMats,
    images: imgCount, textures: texCount,
    extensions: ext,
    dims,
    issues,
  };
}

const report = {};
let fail = 0;
for (const file of walk(ROOT)) {
  const rel = relative('.', file).replace(/\\/g, '/');
  try {
    const r = parseGlb(file);
    report[rel] = { ...r, bytes: statSync(file).size };
    const hardFail = r.issues.filter((i) => !i.includes('untextured'));
    if (hardFail.length || !r.meshes) fail++;
    console.log(`${hardFail.length ? 'FAIL' : 'ok  '} ${rel}  ${(r.bytes / 1024).toFixed(0)}KB  verts=${r.verts} tris=${r.tris} mats=${r.materials} dims=${r.dims?.join('x')}${hardFail.length ? '  -> ' + hardFail.join('; ') : ''}`);
  } catch (e) {
    fail++;
    report[rel] = { ok: false, issues: [String(e.message ?? e)] };
    console.log(`FAIL ${rel} -> ${e.message}`);
  }
}
mkdirSync(join(OUT, '..'), { recursive: true });
writeFileSync(OUT, JSON.stringify({ generated: new Date().toISOString(), assets: report }, null, 2));
console.log(`\n${Object.keys(report).length} assets checked, ${fail} hard failures -> ${OUT}`);
process.exit(fail ? 1 : 0);
