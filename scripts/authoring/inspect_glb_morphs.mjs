// Per-mesh morph target name breakdown for a GLB.
import { readFileSync } from "node:fs";

const buf = readFileSync(process.argv[2]);
const jsonLen = buf.readUInt32LE(12);
const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));

const all = new Set();
for (const mesh of gltf.meshes ?? []) {
  const names = mesh.extras?.targetNames;
  if (!names) continue;
  const uniq = new Set(names);
  console.log(`${mesh.name ?? "(unnamed)"}: ${names.length} entries, ${uniq.size} unique`);
  for (const n of names) all.add(n);
}
console.log(`TOTAL: ${all.size} unique ARKit channels`);
console.log(`CLIPS (${(gltf.animations ?? []).length}): ${(gltf.animations ?? []).map((a) => a.name).join(", ")}`);
