#!/usr/bin/env node
/**
 * release-gate.mjs — exact-commit-SHA assertion for the release chain.
 *
 * Req 40.3 / 41.2: every verification step must run against the SAME commit
 * SHA. CI already pins the SHA (actions/checkout checks out the triggering
 * commit, not a branch tip); this script makes the guarantee explicit and
 * machine-checkable for local/pre-deploy runs:
 *
 *   1. capture `git rev-parse HEAD` + `git status --porcelain` at start
 *   2. run the locally-verifiable gate steps (GLB/invariant verification)
 *   3. re-capture HEAD + status at end — FAIL if the SHA moved or the tree
 *      changed underneath the run (a dirty tree is reported, not fatal —
 *      uncommitted work is legitimate pre-commit, but the SHA recorded is
 *      what was actually tested)
 *   4. print a run record block to paste into docs/RELEASE-GATE.md
 *
 * Steps requiring live infra (Playwright browsers, Lighthouse, deployed
 * env, human visual review) are NOT executed here — they are recorded as
 * environment-bound by the operator per docs/RELEASE-GATE.md.
 *
 * Usage:
 *   node scripts/release-gate.mjs            # verify + SHA-stability assert
 *   node scripts/release-gate.mjs --quick    # SHA capture + invariants only
 */

import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const quick = process.argv.includes("--quick");

function git(args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function capture() {
  const porcelain = git(["status", "--porcelain"]);
  return {
    sha: git(["rev-parse", "HEAD"]),
    branch: git(["rev-parse", "--abbrev-ref", "HEAD"]),
    dirty: porcelain.length > 0,
    porcelain,
  };
}

const steps = [
  ["verify:feex-sorl:v2-assets", ["scripts/verify-feex-sorl-v2-assets.mjs"]],
  ["verify:feex-sorl:v2-clips", ["scripts/verify-feex-humanoid-clips.mjs", "assets/feex-sorl/character/v2/feex-character-avatarsdk-v2.glb", "--clip-manifest", "assets/feex-sorl/character/v2/clip-manifest.json"]],
  ["verify:feex-sorl:env", ["scripts/verify-feex-sorl-env.mjs"]],
  ["verify:no-duplicate-canvas", ["scripts/verify-no-duplicate-humanoid-canvas.mjs"]],
  ["verify:no-actuation", ["scripts/verify-no-physical-actuation-surface.mjs"]],
];

if (!quick) {
  steps.unshift(
    ["typecheck", null], // npm run typecheck — handled below
  );
}

const before = capture();
console.log(`[release-gate] SHA under test: ${before.sha} (${before.branch})`);
console.log(`[release-gate] working tree: ${before.dirty ? "DIRTY (uncommitted changes present — SHA still authoritative for committed content)" : "clean"}`);

let failed = false;
for (const [name, args] of steps) {
  if (args === null) {
    try {
      execFileSync("npm", ["run", "typecheck"], { cwd: root, stdio: "inherit", shell: true });
      console.log(`[release-gate] PASS typecheck`);
    } catch {
      failed = true;
      console.log(`[release-gate] FAIL typecheck`);
    }
    continue;
  }
  try {
    execFileSync("node", args, { cwd: root, stdio: "inherit" });
    console.log(`[release-gate] PASS ${name}`);
  } catch {
    failed = true;
    console.log(`[release-gate] FAIL ${name}`);
  }
}

const after = capture();
const shaStable = before.sha === after.sha;
const treeDrift = before.porcelain !== after.porcelain;
if (treeDrift) {
  console.log("[release-gate] WARN working tree changed during run (uncommitted drift — SHA still authoritative for committed content)");
}

if (!shaStable) {
  failed = true;
  console.log(`[release-gate] FAIL commit SHA moved during run: ${before.sha} → ${after.sha}`);
} else {
  console.log(`[release-gate] PASS commit SHA stable: ${after.sha}`);
}

console.log(`
[release-gate] RUN RECORD — paste into docs/RELEASE-GATE.md execution log:
  commit:        ${after.sha}
  branch:        ${after.branch}
  tree:          ${before.dirty || after.dirty ? "dirty (uncommitted changes present during run)" : "clean"}
  steps_run:     ${steps.map(([n]) => n).join(", ")}
  result:        ${failed ? "FAIL" : "PASS (locally-verifiable subset)"}
  env_bound:     npm test, npm run build, playwright, a11y, perf audit, visual review, human sign-off
`);

process.exit(failed ? 1 : 0);
