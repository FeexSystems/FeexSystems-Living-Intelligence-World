#!/usr/bin/env node
/**
 * ingest-avatarsdk-move-clip.mjs — validate and stage an AvatarSDK Move
 * animation GLB for the FEEX-SORL lab.
 *
 * Usage:
 *   node scripts/authoring/ingest-avatarsdk-move-clip.mjs <clip.glb|clip.zip>
 *       [--character <rig.glb>] [--name <ClipName>] [--install]
 *
 * Default mode is a dry-run report: clip names, durations, joint counts and
 * rig-name overlap vs the active character GLB (answers "does this need
 * retargeting?"). --install copies the GLB into
 * assets/feex-sorl/character/incoming/ — NEVER into public/ — plus a
 * provenance sidecar. Promotion into the contract is a separate reviewed step.
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { validateMoveClip, compareRigNames } from "../lib/avatarsdk-move-clip.mjs";
import { extractGlbFromZip } from "../lib/zip.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_CHARACTER = path.join(
  REPO_ROOT,
  "public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb"
);
const INCOMING_DIR = path.join(REPO_ROOT, "assets/feex-sorl/character/incoming");

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i];
    if (t.startsWith("--")) {
      const key = t.slice(2);
      if (["install", "help"].includes(key)) args[key] = true;
      else args[key] = argv[++i];
    } else args._.push(t);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const input = args._[0];

if (!input || args.help) {
  console.error("usage: ingest-avatarsdk-move-clip.mjs <clip.glb|clip.zip> [--character rig.glb] [--name Name] [--install]");
  process.exit(2);
}

let buf = readFileSync(input);
if (buf.length > 1 && buf[0] === 0x50 && buf[1] === 0x4b) {
  const glb = extractGlbFromZip(buf);
  if (!glb) {
    console.error("ZIP contains no .glb entry");
    process.exit(1);
  }
  buf = glb;
  console.log("info: extracted .glb from ZIP container");
}

const verdict = validateMoveClip(buf);
if (!verdict.ok) {
  for (const e of verdict.errors) console.error(`FAIL: ${e}`);
  process.exit(1);
}

const info = verdict.info;
console.log(`clips: ${info.clipNames.length}`);
info.clipNames.forEach((c, i) => {
  const d = info.durations[i];
  console.log(`  - ${c}${d != null ? ` (${d.toFixed(2)}s)` : ""}`);
});
console.log(`joints=${info.jointCount} nodes=${info.nodeCount} meshes=${info.meshCount} skins=${info.skinCount}`);

const characterPath = args.character ?? DEFAULT_CHARACTER;
try {
  const rig = compareRigNames(buf, readFileSync(characterPath));
  console.log(
    `rig overlap vs ${path.basename(characterPath)}: ${rig.overlap}/${rig.totalTarget} joints (${(rig.matchRatio * 100).toFixed(0)}%)`
  );
  if (rig.matchRatio < 0.9) {
    console.log(`  retarget likely required; missing e.g.: ${rig.missingSample.join(", ")}`);
  } else {
    console.log("  joint naming is compatible — clip should bind directly");
  }
} catch {
  console.log("rig comparison skipped (character GLB unreadable)");
}

if (!args.install) {
  console.log("\ndry-run only — re-run with --install to stage into assets/feex-sorl/character/incoming/");
  process.exit(0);
}

const name = (args.name ?? path.basename(input).replace(/\.(glb|zip)$/i, "")).replace(/[^A-Za-z0-9_-]/g, "-");
mkdirSync(INCOMING_DIR, { recursive: true });
const dest = path.join(INCOMING_DIR, `${name}.glb`);
writeFileSync(dest, buf);
const provenance = {
  sourceFile: path.basename(input),
  sha256: createHash("sha256").update(buf).digest("hex"),
  sizeBytes: buf.length,
  clipNames: info.clipNames,
  durations: info.durations,
  jointCount: info.jointCount,
  importedAt: new Date().toISOString(),
  note: "AvatarSDK Move candidate clip — staged for review; NOT in the public manifest",
};
writeFileSync(path.join(INCOMING_DIR, `${name}.provenance.json`), JSON.stringify(provenance, null, 2) + "\n");
console.log(`staged -> ${path.relative(REPO_ROOT, dest)}`);
console.log(`provenance -> ${path.relative(REPO_ROOT, path.join(INCOMING_DIR, `${name}.provenance.json`))}`);
