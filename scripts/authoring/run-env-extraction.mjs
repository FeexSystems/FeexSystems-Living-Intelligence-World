/**
 * run-env-extraction.mjs — Phase 2 driver for feex-sorl-env-assets /
 * feex-sorl-env-fit.
 *
 * Runs the pinned Blender 5.3.1 preflight, then executes
 * extract_feex_sorl_env.py once per donor .blend (whitelist extraction is
 * per-donor; the map's `donor` key selects which assets each run emits).
 *
 *   node scripts/authoring/run-env-extraction.mjs [--norm-manifest <path>]
 *
 * Before the Blender runs it emits staging/lab-contract.json — the zone
 * footprint contract generated from scripts/authoring/lib/lab-keepouts.mjs
 * (single source; the Python extractor cannot import TS). The canonical
 * env-normalization-manifest.json is passed via --norm; --norm-manifest
 * overrides it for candidate manifests during feex-sorl-env-fit Phase 2/3.
 *
 * Outputs land in gitignored assets/feex-sorl/env/staging/<donor>/.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { preflightBlender, BLENDER_BIN } from "./blender-preflight.mjs";
import { LAB_ZONES } from "./lib/lab-keepouts.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const INCOMING = path.join(ROOT, "assets", "feex-sorl", "env", "incoming");
const STAGING = path.join(ROOT, "assets", "feex-sorl", "env", "staging");
const MAP = path.join(HERE, "env-extraction-map.json");
const SCRIPT = path.join(HERE, "extract_feex_sorl_env.py");
const DEFAULT_NORM = path.join(HERE, "env-normalization-manifest.json");

const args = process.argv.slice(2);
const nmi = args.indexOf("--norm-manifest");
const NORM = nmi >= 0 ? path.resolve(args[nmi + 1]) : DEFAULT_NORM;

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

// Zone contract for the Python normalization stage (inscribe-uniform-xz
// needs zone footprint dims; generated from the canonical keep-outs module).
mkdirSync(STAGING, { recursive: true });
const CONTRACT = path.join(STAGING, "lab-contract.json");
writeFileSync(
  CONTRACT,
  JSON.stringify(
    {
      spec: ".claude/specs/feex-sorl-env-fit",
      generatedFrom: "scripts/authoring/lib/lab-keepouts.mjs",
      zones: LAB_ZONES.map((z) => ({
        id: z.id,
        name: z.name,
        center: z.center,
        size: z.size,
        faceDeg: z.faceDeg,
      })),
    },
    null,
    1,
  ),
);
console.log(`zone contract -> ${CONTRACT}`);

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
      "--norm", NORM,
      "--contract", CONTRACT,
    ], { stdio: "inherit", timeout: 30 * 60 * 1000 });
  } catch (err) {
    console.error(`env extraction FAILED for donor ${key}: ${err.message}`);
    failed = true;
  }
}

process.exit(failed ? 1 : 0);
