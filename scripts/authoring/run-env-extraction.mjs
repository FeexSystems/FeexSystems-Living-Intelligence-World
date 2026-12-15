/**
 * run-env-extraction.mjs — Phase 2 driver for feex-sorl-env-assets.
 *
 * Runs the pinned Blender 5.3.1 preflight, then executes
 * extract_feex_sorl_env.py once per donor .blend (whitelist extraction is
 * per-donor; the map's `donor` key selects which assets each run emits).
 *
 *   node scripts/authoring/run-env-extraction.mjs
 *
 * Outputs land in gitignored assets/feex-sorl/env/staging/<donor>/.
 */

import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { preflightBlender, BLENDER_BIN } from "./blender-preflight.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const INCOMING = path.join(ROOT, "assets", "feex-sorl", "env", "incoming");
const STAGING = path.join(ROOT, "assets", "feex-sorl", "env", "staging");
const MAP = path.join(HERE, "env-extraction-map.json");
const SCRIPT = path.join(HERE, "extract_feex_sorl_env.py");

const DONORS = [
  ["space-corridor", "space-corridor.blend"],
  ["space-corridor-v2", "space-corridor-volume-2.blend"],
  ["sciroom2", "sciroom2.blend"],
  ["office-building", "office-building.blend"],
  ["gamerhacker-room", "gamerhacker-room.blend"],
];

const pre = preflightBlender();
if (!pre.ok) {
  console.error(`env extraction FAILED at preflight: ${pre.error}`);
  process.exit(1);
}
console.log(`env extraction: ${pre.version}`);

let failed = false;
for (const [key, file] of DONORS) {
  const blend = path.join(INCOMING, file);
  const out = path.join(STAGING, key);
  console.log(`\n=== donor ${key} (${file}) ===`);
  try {
    execFileSync(BLENDER_BIN, [
      "-b", blend,
      "--python", SCRIPT,
      "--",
      "--map", MAP,
      "--donor", key,
      "--out", out,
    ], { stdio: "inherit", timeout: 30 * 60 * 1000 });
  } catch (err) {
    console.error(`env extraction FAILED for donor ${key}: ${err.message}`);
    failed = true;
  }
}

process.exit(failed ? 1 : 0);
