import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";

function* walk(dir) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (p.endsWith(".glb")) yield p;
  }
}

function glbJson(path) {
  const buf = readFileSync(path);
  if (buf.readUInt32LE(0) !== 0x46546c67) return null;
  const jsonLen = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
}

for (const p of walk("public/models/feex-sorl")) {
  try {
    const j = glbJson(p);
    if (!j) continue;
    const anims = (j.animations || []).map((a) => a.name || "?");
    const meshes = (j.meshes || []).length;
    const skins = (j.skins || []).length;
    const rel = p.split(sep).join("/");
    console.log(`${rel}  meshes=${meshes} skins=${skins} anims=${anims.length} [${anims.slice(0, 8).join(",")}]`);
  } catch (e) {
    console.log(p, "ERR", e.message);
  }
}
