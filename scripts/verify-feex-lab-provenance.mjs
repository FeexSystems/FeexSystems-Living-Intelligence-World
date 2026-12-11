#!/usr/bin/env node
/**
 * verify-feex-lab-provenance.mjs
 *
 * Recomputes SHA-256 for every asset listed in a provenance manifest
 * and verifies the recorded digest matches. Provenance manifests are
 * written by export_feex_sorl_glb.py / build_feex_humanoid_web_export.py
 * as <asset>.manifest.json sidecars.
 *
 * Usage:
 *   node scripts/verify-feex-lab-provenance.mjs <manifest.json> [...more.json]
 *   node scripts/verify-feex-lab-provenance.mjs --lab-manifest
 *
 * `--lab-manifest` validates the LAB_ASSET_PROVENANCE registry inside
 * client/lib/lab/lab-manifest.ts (spec feex-experience-surface-audit, Req 3):
 * every expected asset id has an entry, all seven fields are present, values
 * are string|null with no placeholders, and morphVerification uses the
 * verified|partial|failed enum.
 *
 * Exit 0 = all digests match / manifest provenance valid.
 * Exit 1 = mismatch/missing/violation. Exit 2 = bad args.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const LAB_MANIFEST_TS = "client/lib/lab/lab-manifest.ts";
const PROVENANCE_FIELDS = [
  "retargetScript",
  "retargetScriptVersion",
  "blenderVersion",
  "visualReviewAt",
  "morphVerification",
  "license",
  "terms",
];
const MORPH_VERIFICATION_VALUES = new Set(["verified", "partial", "failed"]);
const PLACEHOLDER_VALUES = new Set(["", "TBD", "TODO", "unknown", "N/A"]);

function extractBlock(src, constName) {
  const start = src.indexOf(`export const ${constName}`);
  if (start === -1) return null;
  const open = src.indexOf("{", start);
  if (open === -1) return null;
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

function verifyLabManifest() {
  const errors = [];
  const fail = (msg) => errors.push(msg);

  let src;
  try {
    src = readFileSync(LAB_MANIFEST_TS, "utf8");
  } catch (e) {
    console.error(`FAIL: cannot read ${LAB_MANIFEST_TS}: ${e.message}`);
    process.exit(2);
  }

  const provBlock = extractBlock(src, "LAB_ASSET_PROVENANCE");
  if (!provBlock) {
    console.error(`FAIL: LAB_ASSET_PROVENANCE not found in ${LAB_MANIFEST_TS}`);
    process.exit(1);
  }

  const entries = new Map();
  for (const m of provBlock.matchAll(/"([^"]+)"\s*:\s*\{([^}]*)\}/g)) {
    const fields = {};
    for (const fm of m[2].matchAll(/(\w+):\s*(null|"((?:[^"\\]|\\.)*)")/g)) {
      fields[fm[1]] = fm[2] === "null" ? null : fm[3];
    }
    entries.set(m[1], fields);
  }
  if (entries.size === 0) {
    fail("LAB_ASSET_PROVENANCE parsed zero entries");
  }

  for (const [id, fields] of entries) {
    for (const key of PROVENANCE_FIELDS) {
      if (!(key in fields)) {
        fail(`${id}: missing provenance field "${key}"`);
        continue;
      }
      const v = fields[key];
      if (v !== null) {
        if (PLACEHOLDER_VALUES.has(v)) {
          fail(`${id}.${key}: placeholder value ${JSON.stringify(v)} — use null + comment`);
        }
        if (key === "morphVerification" && !MORPH_VERIFICATION_VALUES.has(v)) {
          fail(`${id}.morphVerification: ${JSON.stringify(v)} not in {verified,partial,failed}`);
        }
        if (key === "visualReviewAt" && !/^\d{4}-\d{2}-\d{2}/.test(v)) {
          fail(`${id}.visualReviewAt: expected ISO date, got ${JSON.stringify(v)}`);
        }
      }
    }
  }

  // Coverage: every LAB_ASSET_FILES id + LAB_CHARACTER_ASSETS id + "humanoid"
  // must have a provenance entry.
  const expected = new Set(["humanoid"]);
  const filesBlock = extractBlock(src, "LAB_ASSET_FILES");
  if (filesBlock) {
    for (const m of filesBlock.matchAll(/"([a-z0-9-]+)"\s*:\s*\{\s*src:/g)) expected.add(m[1]);
  } else {
    fail("LAB_ASSET_FILES not found — cannot verify provenance coverage");
  }
  const charsStart = src.indexOf("export const LAB_CHARACTER_ASSETS");
  const charsEnd = src.indexOf("export const LAB_ASSETS", charsStart);
  if (charsStart !== -1 && charsEnd !== -1) {
    for (const m of src.slice(charsStart, charsEnd).matchAll(/id:\s*"([^"]+)"/g)) expected.add(m[1]);
  } else {
    fail("LAB_CHARACTER_ASSETS not found — cannot verify provenance coverage");
  }
  for (const id of expected) {
    if (!entries.has(id)) fail(`missing provenance entry for asset id "${id}"`);
  }

  if (errors.length) {
    for (const e of errors) console.error(`FAIL: ${e}`);
    console.error(`LAB MANIFEST PROVENANCE INVALID: ${errors.length} violation(s)`);
    process.exit(1);
  }
  console.log(`LAB MANIFEST PROVENANCE VALID: ${entries.size} entr(ies), ${expected.size} expected id(s) covered`);
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--lab-manifest") {
  verifyLabManifest();
  process.exit(0);
}

const files = args;
if (!files.length) {
  console.error("usage: verify-feex-lab-provenance.mjs <manifest.json> [...] | --lab-manifest");
  process.exit(2);
}

let failures = 0;
for (const mf of files) {
  const manifest = JSON.parse(readFileSync(mf, "utf8"));
  const assetName = manifest.asset;
  const expected = manifest.sha256;
  if (!assetName || !expected) {
    console.error(`FAIL: ${mf} missing asset/sha256`);
    failures++;
    continue;
  }
  const assetPath = join(dirname(mf), assetName);
  if (!existsSync(assetPath)) {
    console.error(`FAIL: asset missing for ${mf}: ${assetPath}`);
    failures++;
    continue;
  }
  const actual = createHash("sha256").update(readFileSync(assetPath)).digest("hex");
  if (actual !== expected) {
    console.error(`FAIL: provenance mismatch ${assetName}\n  recorded ${expected}\n  actual   ${actual}`);
    failures++;
    continue;
  }
  console.log(`OK: ${assetName} sha256 verified`);
}

if (failures) {
  console.error(`PROVENANCE FAILED: ${failures} problem(s)`);
  process.exit(1);
}
console.log("PROVENANCE VERIFIED");
