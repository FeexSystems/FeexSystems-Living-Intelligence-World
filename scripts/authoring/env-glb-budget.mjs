#!/usr/bin/env node
/**
 * env-glb-budget.mjs — Phase 3 budget gate for feex-sorl env GLBs.
 *
 * Reads optimized GLBs under staging/optimized/, parses bytes + triangle
 * counts, checks every asset against its env-extraction-map budgets
 * (per-kind caps) and the <=10 MB total env payload budget, then copies
 * ONLY within-budget GLBs (+ .manifest.json sidecars) to
 * public/models/feex-sorl/env/. Over-budget assets stay in staging with
 * the failure recorded — never promoted (Req 6.1-6.2).
 *
 * Writes assets/feex-sorl/env/env-budget-report.json (tracked evidence).
 *
 *   node scripts/authoring/env-glb-budget.mjs
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path, { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const STAGING = join(ROOT, "assets", "feex-sorl", "env", "staging");
const OPT = join(STAGING, "optimized");
const PUBLIC_ENV = join(ROOT, "public", "models", "feex-sorl", "env");
const MAP_PATH = join(HERE, "env-extraction-map.json");
const REPORT_PATH = join(ROOT, "assets", "feex-sorl", "env", "env-budget-report.json");

// Design budgets (bytes / triangles) — mirror of design.md §Performance.
const KIND_BUDGETS = {
  "zone-shell": { maxTriangles: 120000, maxBytes: 2 * 1024 * 1024 },
  "corridor-module": { maxTriangles: 8000, maxBytes: 350 * 1024 },
  "prop": { maxTriangles: 20000, maxBytes: 600 * 1024 },
};
const TOTAL_ENV_MAX_BYTES = 10 * 1024 * 1024;

function parseGlbTris(path) {
  const buf = readFileSync(path);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) {
    throw new Error("not a GLB");
  }
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString("utf8"));
  let tris = 0;
  const modes = { 4: 1, 5: 3, 6: 1 };
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const idx = prim.indices;
      const pos = prim.attributes?.POSITION;
      const ic = idx != null
        ? json.accessors[idx]?.count ?? 0
        : json.accessors[pos]?.count ?? 0;
      tris += Math.floor(ic / 3) * (modes[prim.mode ?? 4] ?? 1);
    }
  }
  return tris;
}

function* walkGlb(dir) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walkGlb(p);
    else if (e.name.endsWith(".glb")) yield p;
  }
}

const map = JSON.parse(readFileSync(MAP_PATH, "utf8"));
const assetByOutput = new Map(map.assets.map((a) => [a.output, a]));

const report = {
  generated: new Date().toISOString(),
  budgets: { kind: KIND_BUDGETS, totalEnvMaxBytes: TOTAL_ENV_MAX_BYTES },
  assets: [],
  promotedBytes: 0,
  promotedTris: 0,
  ok: true,
};

for (const glbPath of walkGlb(OPT)) {
  const rel = relative(OPT, glbPath).replace(/\\/g, "/");
  // optimized tree mirrors map `output` paths: env/<sub>/<name>.glb
  const mapKey = rel;
  const asset = assetByOutput.get(mapKey);
  const bytes = statSync(glbPath).size;
  let tris = null;
  let issues = [];
  try {
    tris = parseGlbTris(glbPath);
  } catch (e) {
    issues.push(`glb parse: ${e.message}`);
  }
  if (!asset) issues.push(`no extraction-map entry for ${mapKey}`);
  const kindBudget = asset ? KIND_BUDGETS[asset.kind] : null;
  const assetMaxTris = asset?.maxTriangles ?? kindBudget?.maxTriangles;
  const assetMaxBytes = asset?.maxBytes ?? kindBudget?.maxBytes;
  if (tris != null && assetMaxTris != null && tris > assetMaxTris) {
    issues.push(`tris ${tris} > ${assetMaxTris}`);
  }
  if (bytes > (assetMaxBytes ?? Infinity)) {
    issues.push(`bytes ${bytes} > ${assetMaxBytes}`);
  }

  const entry = {
    assetId: asset?.id ?? rel,
    output: mapKey,
    bytes,
    tris,
    status: issues.length ? "over-budget" : "ok",
    issues,
    promoted: false,
  };
  report.assets.push(entry);

  if (!issues.length) {
    const dest = join(PUBLIC_ENV, rel.replace(/^env\//, ""));
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(glbPath, dest);
    const sidecar = glbPath + ".manifest.json";
    if (existsSync(sidecar)) copyFileSync(sidecar, dest + ".manifest.json");
    entry.promoted = true;
    entry.dest = relative(ROOT, dest).replace(/\\/g, "/");
    report.promotedBytes += bytes;
    report.promotedTris += tris ?? 0;
  } else {
    report.ok = false;
  }
}

if (report.promotedBytes > TOTAL_ENV_MAX_BYTES) {
  report.ok = false;
  report.issues = [`total env payload ${report.promotedBytes} > ${TOTAL_ENV_MAX_BYTES}`];
}

mkdirSync(dirname(REPORT_PATH), { recursive: true });
writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));

for (const a of report.assets) {
  console.log(
    `${a.status === "ok" ? "OK  " : "HOLD"} ${a.assetId}  ` +
    `${(a.bytes / 1024).toFixed(0)}KB tris=${a.tris}` +
    `${a.promoted ? " -> public/" : ""}` +
    `${a.issues.length ? "  -> " + a.issues.join("; ") : ""}`,
  );
}
console.log(
  `env budget: ${report.promotedBytes}B / ${(TOTAL_ENV_MAX_BYTES / 1048576).toFixed(0)}MB, ` +
  `${report.promotedTris} tris promoted -> ${relative(ROOT, REPORT_PATH)}`,
);
process.exit(report.ok ? 0 : 1);
