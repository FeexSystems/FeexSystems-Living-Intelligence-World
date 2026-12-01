#!/usr/bin/env node
// Conflict-resolution helper for package.json on top of the recent main merge.
// Keeps both the upstream skills:validate script and the verify:feex-sorl gate.
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";

const repoRoot = resolve(process.argv[2] || process.cwd());
const pkgPath = join(repoRoot, "package.json");

if (!statSync(pkgPath).isFile) {
  console.error("package.json not found at", pkgPath);
  process.exit(1);
}

let pkg; try { pkg = JSON.parse(readFileSync(pkgPath, "utf8")); } catch (error) { console.error("package.json is not yet valid JSON:", error.message); process.exit(2); }
const scripts = pkg.scripts || {};

if (scripts["skills:validate"]) {
  console.log("Already resolved: skills:validate present");
  process.exit(0);
}

scripts["skills:validate"] = "node scripts/validate-agent-skill-sources.mjs";
scripts["verify:feex-sorl"] =
  "npm run verify:feex-sorl:manifest && npm run verify:feex-sorl:inventory && npm run verify:feex-sorl:clips && npm run verify:feex-sorl:invariants";
scripts["verify:feex-sorl:manifest"] =
  "node scripts/verify-feex-lab-manifest.mjs docs/assets/feex-sorl/asset-manifest.json";
scripts["verify:feex-sorl:inventory"] = "node scripts/mine-feex-sorl-assets.mjs --check";
scripts["verify:feex-sorl:clips"] =
  "node scripts/verify-feex-humanoid-clips.mjs public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb";
scripts["verify:feex-sorl:invariants"] =
  "node scripts/verify-no-duplicate-humanoid-canvas.mjs && node scripts/verify-no-physical-actuation-surface.mjs";

pkg.scripts = scripts;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
console.log("package.json resolved: kept skills:validate + added verify:feex-sorl gate");
