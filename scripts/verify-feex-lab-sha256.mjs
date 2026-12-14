#!/usr/bin/env node
/**
 * verify-feex-lab-sha256.mjs
 *
 * Digest↔bytes verifier for `LAB_ASSET_SHA256` in
 * `client/lib/lab/lab-manifest.ts` (spec feex-experience-surface-audit,
 * Req 3.2 / design C5). For every registered digest it resolves the asset's
 * real file — `public/` + `LAB_ASSET_FILES[].src` for zone props, explicit
 * paths for character/intermediate entries — hashes the bytes with
 * node:crypto sha256, and fails on missing files, mismatches, or
 * placeholder digests (all-zero / repeated-digit patterns).
 *
 * Usage:
 *   node scripts/verify-feex-lab-sha256.mjs
 *
 * Exit 0 = every registered digest matches its file bytes.
 * Exit 1 = violations. Exit 2 = manifest unreadable / parse failure.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const MANIFEST_TS = "client/lib/lab/lab-manifest.ts";

/** Non-LAB_ASSET_FILES digest keys → repo-relative file path. */
const EXTRA_PATHS = {
  "feex-character-avatarsdk-animated": "public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb",
  "feex-character-contract": "public/models/feex-sorl/character/feex-character-contract.glb",
  "feex-sovereign-synthetic": "public/models/feex-sovereign-synthetic.glb",
  // Retarget intermediates moved out of public/ 2026-12-01; digests still pin
  // the inspected bytes under docs/assets/feex-sorl/source/.
  "feex-sorl-humanoid-bay-avatar": "docs/assets/feex-sorl/source/feex-sorl-humanoid-bay-avatar.glb",
  "feex-sorl-humanoid-bay-avatar-contract": "docs/assets/feex-sorl/source/feex-sorl-humanoid-bay-avatar-contract.glb",
  // feex-sorl-avatar-v2: dormant candidate — canonical bytes live under
  // assets/ (not yet promoted to public/; promotion copies bytes unchanged).
  "feex-character-avatarsdk-v2": "assets/feex-sorl/character/v2/feex-character-avatarsdk-v2.glb",
};

const PLACEHOLDER_RE = /^(.)\1{63}$/; // 64 identical hex chars (e.g. "0".repeat(64))

function extractBlock(src, constName) {
  const start = src.indexOf(`export const ${constName}`);
  if (start === -1) return null;
  const open = src.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return null;
}

function parseSha256(src) {
  const block = extractBlock(src, "LAB_ASSET_SHA256");
  if (!block) return null;
  const out = new Map();
  for (const m of block.matchAll(/"([^"]+)"\s*:\s*"([0-9a-fA-F]{64})"/g)) {
    out.set(m[1], m[2].toLowerCase());
  }
  return out;
}

function parseAssetFiles(src) {
  const block = extractBlock(src, "LAB_ASSET_FILES");
  if (!block) return new Map();
  const out = new Map();
  for (const m of block.matchAll(/"([^"]+)"\s*:\s*\{\s*src:\s*"([^"]+)"/g)) {
    out.set(m[1], m[2]);
  }
  return out;
}

const src = readFileSync(MANIFEST_TS, "utf8");
const digests = parseSha256(src);
if (!digests || digests.size === 0) {
  console.error(`FAIL: could not parse LAB_ASSET_SHA256 from ${MANIFEST_TS}`);
  process.exit(2);
}
const assetFiles = parseAssetFiles(src);

const errors = [];
const fail = (msg) => errors.push(msg);
let checked = 0;

for (const [id, expected] of digests) {
  if (PLACEHOLDER_RE.test(expected)) {
    fail(`${id}: placeholder digest ${expected.slice(0, 12)}… rejected`);
    continue;
  }

  let rel;
  const served = assetFiles.get(id);
  if (served) {
    rel = `public${served}`; // LAB_ASSET_FILES srcs are "/models/..." URLs
  } else if (EXTRA_PATHS[id]) {
    rel = EXTRA_PATHS[id];
  } else {
    fail(`${id}: digest registered but no file mapping (add to EXTRA_PATHS or LAB_ASSET_FILES)`);
    continue;
  }

  const abs = resolve(process.cwd(), rel);
  if (!existsSync(abs)) {
    fail(`${id}: file missing at ${rel}`);
    continue;
  }
  const actual = createHash("sha256").update(readFileSync(abs)).digest("hex");
  if (actual !== expected) {
    fail(`${id}: sha256 mismatch — manifest ${expected.slice(0, 12)}… vs bytes ${actual.slice(0, 12)}… (${rel})`);
    continue;
  }
  checked += 1;
}

if (errors.length) {
  for (const e of errors) console.error(`FAIL: ${e}`);
  console.error(`SHA256 VERIFICATION FAILED: ${errors.length} violation(s), ${checked}/${digests.size} matched`);
  process.exit(1);
}

console.log(`SHA256 VERIFIED: ${checked}/${digests.size} registered digest(s) match file bytes`);
