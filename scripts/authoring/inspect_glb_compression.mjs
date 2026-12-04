// One-off diagnostic: report geometry compression state of a GLB.
// Usage: node scripts/authoring/inspect_glb_compression.mjs <file.glb>
import { readFileSync } from "node:fs";

const path = process.argv[2];
const buf = readFileSync(path);
if (buf.readUInt32LE(0) !== 0x46546c67) {
  console.error("not a GLB");
  process.exit(2);
}
let off = 12;
let json = null;
while (off < buf.length) {
  const len = buf.readUInt32LE(off);
  const type = buf.readUInt32LE(off + 4);
  const data = buf.subarray(off + 8, off + 8 + len);
  if (type === 0x4e4f534a) json = JSON.parse(data.toString("utf8"));
  off += 8 + len;
  if (json && type === 0x004e4942) break;
}

const exts = json.extensionsUsed ?? [];
const prims = (json.meshes ?? []).flatMap((m) => m.primitives ?? []);
const draco = prims.filter((p) => p.extensions?.KHR_draco_mesh_compression);
const meshopt = prims.filter((p) => p.extensions?.EXT_meshopt_compression);
const plain = prims.filter(
  (p) => !p.extensions?.KHR_draco_mesh_compression && !p.extensions?.EXT_meshopt_compression
);
const morphNames = (json.meshes ?? []).flatMap(
  (m) => m.extras?.targetNames ?? (m.primitives ?? []).flatMap((p) => p.extras?.targetNames ?? [])
);
const uniqueMorphs = new Set(morphNames);
const clipNames = (json.animations ?? []).map((a) => a.name);

console.log(`file:            ${path}`);
console.log(`bytes:           ${buf.length}`);
console.log(`extensionsUsed:  ${exts.length ? exts.join(", ") : "(none)"}`);
console.log(`meshes:          ${(json.meshes ?? []).length}`);
console.log(`primitives:      ${prims.length}`);
console.log(`  draco:         ${draco.length}`);
console.log(`  meshopt:       ${meshopt.length}`);
console.log(`  plain:         ${plain.length}`);
console.log(`skins:           ${(json.skins ?? []).length}`);
console.log(`joints:          ${(json.skins ?? []).reduce((n, s) => n + (s.joints?.length ?? 0), 0)}`);
console.log(`morph names:     ${morphNames.length} (${uniqueMorphs.size} unique)`);
console.log(`animations:      ${clipNames.length}`);
