#!/usr/bin/env node
/**
 * run-env-glb-pipeline.mjs — Phase 3 driver for feex-sorl-env-assets.
 *
 *   1. Blender headless export: staged .blend -> raw GLBs
 *      (staging/glb/env/**) + .manifest.json sidecars
 *   2. gltf-transform optimize --compress meshopt --texture-compress webp
 *      -> staging/optimized/env/**
 *   3. env-glb-budget.mjs: per-asset + total budget gate; within-budget
 *      GLBs promoted to public/models/feex-sorl/env/, over-budget held
 *      in staging; env-budget-report.json written.
 *
 *   node scripts/authoring/run-env-glb-pipeline.mjs
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path, { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { preflightBlender, BLENDER_BIN } from "./blender-preflight.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const STAGING = join(ROOT, "assets", "feex-sorl", "env", "staging");
const GLB_OUT = join(STAGING, "glb");
const OPT_OUT = join(STAGING, "optimized");
const MAP = join(HERE, "env-extraction-map.json");
const EXPORT_PY = join(HERE, "export_feex_sorl_env_glb.py");
const OPTIMIZE = join(HERE, "optimize_feex_assets.mjs");
const BUDGET = join(HERE, "env-glb-budget.mjs");

function* walkGlb(dir) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walkGlb(p);
    else if (e.name.endsWith(".glb")) yield p;
  }
}

function run(cmd, args, label, { shell = false } = {}) {
  console.log(`\n=== ${label} ===`);
  execFileSync(cmd, args, { stdio: "inherit", shell });
}

const pre = preflightBlender();
if (!pre.ok) {
  console.error(`env glb pipeline FAILED at preflight: ${pre.error}`);
  process.exit(1);
}
console.log(`env glb pipeline: ${pre.version}`);

// 1. Blender export (single headless process walks all staged blends)
run(BLENDER_BIN, [
  "-b",
  "--python", EXPORT_PY,
  "--",
  "--map", MAP,
  "--staging", STAGING,
  "--glb-out", GLB_OUT,
], "blender export staged->glb");

// 2. Build optimize manifest: meshopt + webp for every raw env GLB
const manifest = { inputs: [] };
for (const glb of walkGlb(join(GLB_OUT, "env"))) {
  const rel = relative(GLB_OUT, glb);
  manifest.inputs.push({
    path: glb,
    output: join(OPT_OUT, rel),
    compress: "meshopt",
    instance: false, // env GLBs must never emit EXT_mesh_gpu_instancing
  });
}
if (!manifest.inputs.length) {
  console.error("no raw GLBs to optimize — run extraction first");
  process.exit(1);
}
const manifestPath = join(STAGING, "optimize-manifest.json");
mkdirSync(dirname(manifestPath), { recursive: true });
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
console.log(`optimize manifest: ${manifest.inputs.length} GLBs -> ${manifestPath}`);

run("npx", ["gltf-transform", "--version"], "gltf-transform check", { shell: process.platform === "win32" });
run(process.execPath, [OPTIMIZE, "--manifest", manifestPath], "optimize meshopt+webp");

// 3. Budget gate + promote within-budget GLBs to public/
run(process.execPath, [BUDGET], "env budget gate + promote");

console.log("\nenv glb pipeline complete");
