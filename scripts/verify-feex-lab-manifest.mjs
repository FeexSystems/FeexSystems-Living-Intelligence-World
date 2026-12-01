#!/usr/bin/env node
/**
 * verify-feex-lab-manifest.mjs
 *
 * Schema-checks the FEEX-SORL asset manifest that actually exists in this
 * repository — `docs/assets/feex-sorl/asset-manifest.json` — and re-checks its
 * on-disk claims.
 *
 * Retargeted 2026-12-01 (audit F6/R5). The previous version demanded
 * `version` / `assets[].path` / `zones[]`, a shape nothing in the repository
 * writes, so it could only ever fail; the Tripo generator and this document
 * both use `manifestVersion` / `assets[].id` / `zones{}`. The checker now
 * follows that shape and, beyond schema, verifies the claims a manifest makes:
 * a declared `path` must be a relative path inside the served or documented
 * asset roots AND must exist on disk, and a declared `inspection.sizeMb` must
 * agree with the file's real size.
 *
 * Usage:
 *   node scripts/verify-feex-lab-manifest.mjs [manifest.json]
 *
 * Defaults to docs/assets/feex-sorl/asset-manifest.json.
 * Exit 0 = valid. Exit 1 = violations. Exit 2 = bad args / unreadable file.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve, isAbsolute, normalize } from "node:path";

const DEFAULT_MANIFEST = "docs/assets/feex-sorl/asset-manifest.json";

/** Zone ids from client/lib/lab/lab-zones.ts — the registry the lab loads. */
const VALID_ZONE_IDS = new Set([
  "command-centre",
  "humanoid-bay",
  "robotics-sim",
  "ai-research",
  "bio-research",
  "engineering-workshop",
  "observation-gallery",
]);

/** Where a manifest asset may legitimately live. */
const ALLOWED_ASSET_ROOTS = ["public/", "docs/assets/"];

const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const ASSET_ID_RE = /^sorl-[a-z0-9-]+$/;
/** Decimal-MB tolerance for inspection.sizeMb vs real bytes. */
const SIZE_TOLERANCE_MB = 0.06;

const file = process.argv[2] ?? DEFAULT_MANIFEST;
if (process.argv[2]?.startsWith("-")) {
  console.error("usage: verify-feex-lab-manifest.mjs [manifest.json]");
  process.exit(2);
}

let manifest;
try {
  manifest = JSON.parse(readFileSync(file, "utf8"));
} catch (e) {
  console.error(`INVALID OR UNREADABLE MANIFEST (${file}): ${e.message}`);
  process.exit(2);
}

const errors = [];
const fail = (msg) => errors.push(msg);

// --- top-level shape -------------------------------------------------------
if (typeof manifest.manifestVersion !== "string" || !SEMVER_RE.test(manifest.manifestVersion)) {
  fail(`manifestVersion must be a semver string, got ${JSON.stringify(manifest.manifestVersion)}`);
}
if (typeof manifest.project !== "string" || !manifest.project.trim()) {
  fail("project must be a non-empty string");
}
if (!manifest.exportConvention || typeof manifest.exportConvention !== "object") {
  fail("exportConvention must be an object");
} else if (typeof manifest.exportConvention.format !== "string") {
  fail("exportConvention.format must be a string");
}
if (!manifest.runtime || typeof manifest.runtime !== "object") {
  fail("runtime must be an object");
} else {
  for (const key of ["loader", "sceneAuthority", "zoneRegistry"]) {
    if (typeof manifest.runtime[key] !== "string" || !manifest.runtime[key].trim()) {
      fail(`runtime.${key} must be a non-empty string`);
    }
  }
  // The disclosure is a product invariant, not decoration: the lab must keep
  // saying it is simulated and that nothing actuates physically.
  const disclosure = manifest.runtime.disclosure;
  if (typeof disclosure !== "string") {
    fail("runtime.disclosure must be a string");
  } else {
    if (!/SIMULATED/i.test(disclosure)) fail("runtime.disclosure must state SIMULATED");
    if (!/NO PHYSICAL ACTUATION/i.test(disclosure)) {
      fail("runtime.disclosure must state NO PHYSICAL ACTUATION");
    }
  }
}

// --- zones -----------------------------------------------------------------
const declaredZones = new Set();
if (!manifest.zones || typeof manifest.zones !== "object" || Array.isArray(manifest.zones)) {
  fail("zones must be an object with existing[] / proposedNew[]");
} else {
  for (const group of ["existing", "proposedNew"]) {
    const list = manifest.zones[group];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      fail(`zones.${group} must be an array`);
      continue;
    }
    for (const id of list) {
      if (!VALID_ZONE_IDS.has(id)) fail(`zones.${group}: unknown zone id ${JSON.stringify(id)}`);
      else if (declaredZones.has(id)) fail(`zones.${group}: duplicate zone id ${id}`);
      else declaredZones.add(id);
    }
  }
  if (declaredZones.size === 0) fail("zones declares no zones");
}

// --- assets ----------------------------------------------------------------
const seenIds = new Set();
const zonesUsed = new Set();
const assets = manifest.assets;
if (!Array.isArray(assets) || assets.length === 0) {
  fail("assets must be a non-empty array");
} else {
  assets.forEach((asset, i) => {
    const at = `assets[${i}]`;
    if (!asset || typeof asset !== "object") {
      fail(`${at} must be an object`);
      return;
    }
    const id = asset.id;
    if (typeof id !== "string" || !ASSET_ID_RE.test(id)) {
      fail(`${at}.id must match ${ASSET_ID_RE}, got ${JSON.stringify(id)}`);
    } else if (seenIds.has(id)) {
      fail(`${at}.id duplicate: ${id}`);
    } else {
      seenIds.add(id);
    }
    if (typeof asset.zone !== "string" || !VALID_ZONE_IDS.has(asset.zone)) {
      fail(`${at} (${id ?? "?"}): unknown zone ${JSON.stringify(asset.zone)}`);
    } else {
      zonesUsed.add(asset.zone);
      if (declaredZones.size && !declaredZones.has(asset.zone)) {
        fail(`${at} (${id ?? "?"}): zone ${asset.zone} is not declared in zones`);
      }
    }
    for (const key of ["name", "category", "status"]) {
      if (typeof asset[key] !== "string" || !asset[key].trim()) {
        fail(`${at} (${id ?? "?"}): ${key} must be a non-empty string`);
      }
    }
    if (asset.priority !== undefined && typeof asset.priority !== "number") {
      fail(`${at} (${id ?? "?"}): priority must be a number`);
    }

    if (asset.path === undefined) return;
    const path = asset.path;
    if (typeof path !== "string" || !path.trim()) {
      fail(`${at} (${id ?? "?"}): path must be a non-empty string when present`);
      return;
    }
    if (isAbsolute(path) || path.includes("\\")) {
      fail(`${at} (${id ?? "?"}): path must be a POSIX relative path, got ${path}`);
      return;
    }
    if (normalize(path).startsWith("..") || path.split("/").includes("..")) {
      fail(`${at} (${id ?? "?"}): path must not traverse out of the repository: ${path}`);
      return;
    }
    if (!ALLOWED_ASSET_ROOTS.some((root) => path.startsWith(root))) {
      fail(`${at} (${id ?? "?"}): path must live under ${ALLOWED_ASSET_ROOTS.join(" or ")}, got ${path}`);
      return;
    }
    if (!path.toLowerCase().endsWith(".glb")) {
      fail(`${at} (${id ?? "?"}): path must point at a .glb, got ${path}`);
      return;
    }
    const abs = resolve(process.cwd(), path);
    if (!existsSync(abs)) {
      fail(`${at} (${id ?? "?"}): declared path does not exist: ${path}`);
      return;
    }
    const bytes = statSync(abs).size;
    if (bytes === 0) fail(`${at} (${id ?? "?"}): declared file is empty: ${path}`);
    const sizeMb = asset.inspection?.sizeMb;
    if (typeof sizeMb === "number") {
      const actualMb = bytes / 1e6;
      if (Math.abs(actualMb - sizeMb) > SIZE_TOLERANCE_MB) {
        fail(
          `${at} (${id ?? "?"}): inspection.sizeMb ${sizeMb} disagrees with ${actualMb.toFixed(2)} MB on disk`,
        );
      }
    }
  });
}

// --- zone coverage ---------------------------------------------------------
for (const zoneId of declaredZones) {
  if (!zonesUsed.has(zoneId)) fail(`zone ${zoneId} is declared but has no asset`);
}
for (const zoneId of zonesUsed) {
  if (!declaredZones.has(zoneId)) fail(`zone ${zoneId} is used by an asset but not declared`);
}

if (errors.length) {
  for (const e of errors) console.error(`FAIL: ${e}`);
  console.error(`MANIFEST INVALID: ${errors.length} violation(s)`);
  process.exit(1);
}

const withPaths = assets.filter((a) => a.path);
console.log(
  `MANIFEST VALID: ${assets.length} asset(s), ${declaredZones.size} zone(s), ` +
    `${withPaths.length} with a verified on-disk path`,
);
