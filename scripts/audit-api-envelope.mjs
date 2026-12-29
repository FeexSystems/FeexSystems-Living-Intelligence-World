#!/usr/bin/env node
/**
 * API envelope audit harness (api-envelope-migration §3.3, Req 29/30/34).
 *
 * Modes:
 *   (default)              scan all server/routes/*.ts, print per-file counts
 *   --file <path>          scan one file (repeatable)
 *   --check                reconcile the tasks.md disposition register:
 *                          every route file present exactly once, valid
 *                          disposition grammar, `migrate` rows have zero
 *                          nonconforming sites. Exit 1 on violation.
 *   --write-tasks          regenerate json_sites/nonenvelope_sites columns
 *                          in the tasks.md register from live scans.
 *   --consumers <prefix>   list client/e2e/scripts/workers files referencing
 *                          a route mount prefix (consumer enumeration aid).
 *
 * Register grammar (tasks.md §Disposition register):
 *   | file | disposition | json_sites | nonenvelope_sites | exempt_endpoints | consumers | commit |
 *   disposition := pending | migrate | exempt:<category>:<reason> | partial:<n>-<kind>
 */

import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanRouteFile, countByKind, nonconformingSites } from "./lib/envelope-scanner.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROUTES_DIR = path.join(ROOT, "server", "routes");
const ACTIVE_TASKS_MD = path.join(ROOT, ".claude", "specs", "api-envelope-migration", "tasks.md");
const ARCHIVED_TASKS_MD = path.join(ROOT, ".claude", "specs", "archive", "api-envelope-migration", "tasks.md");
const TASKS_MD = existsSync(ACTIVE_TASKS_MD) ? ACTIVE_TASKS_MD : ARCHIVED_TASKS_MD;
const CONSUMER_DIRS = ["client", "e2e", "scripts", "workers", "shared"];

const args = process.argv.slice(2);
const mode = args.includes("--check") ? "check"
  : args.includes("--write-tasks") ? "write-tasks"
    : args.includes("--consumers") ? "consumers"
      : "scan";

function routeFiles() {
  return readdirSync(ROUTES_DIR)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .filter((f) => {
      const p = path.join(ROUTES_DIR, f);
      return !p.includes(`${path.sep}__tests__${path.sep}`);
    })
    .sort();
}

function scanAll() {
  const out = new Map();
  for (const f of routeFiles()) {
    const res = scanRouteFile(path.join(ROUTES_DIR, f));
    out.set(f, res);
  }
  return out;
}

// ── Register parsing ────────────────────────────────────────────────────────

const DISPOSITION_RE = /^(pending|migrate|exempt:[a-z-]+:.+|partial:\d+-[a-z-]+)$/;

export function parseRegisterText(md) {
  const rows = new Map(); // file -> { disposition, jsonSites, nonenvelope, exemptEndpoints, consumers, commit, lineIdx }
  const counts = new Map(); // file -> total occurrences before deduplication
  const lines = md.split("\n");
  lines.forEach((line, i) => {
    const m = line.match(/^\|\s*([\w./-]+\.ts)\s*\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|/);
    if (!m) return;
    const [, file, disposition, jsonSites, nonenvelope, exemptEndpoints, consumers, commit] = m;
    const key = path.basename(file.trim());
    counts.set(key, (counts.get(key) || 0) + 1);
    if (!rows.has(key)) {
      rows.set(key, {
        file: key,
        disposition: disposition.trim(),
        jsonSites: jsonSites.trim(),
        nonenvelope: nonenvelope.trim(),
        exemptEndpoints: exemptEndpoints.trim(),
        consumers: consumers.trim(),
        commit: commit.trim(),
        lineIdx: i,
      });
    }
  });
  return { rows, counts, lines };
}

function parseRegister() {
  return parseRegisterText(readFileSync(TASKS_MD, "utf-8"));
}

// ── Modes ───────────────────────────────────────────────────────────────────

function modeScan() {
  const files = args.includes("--file")
    ? args.flatMap((a, i) => (a === "--file" ? [args[i + 1]] : [])).filter(Boolean)
    : null;
  const targets = files ?? routeFiles();
  let violations = 0;
  for (const f of targets) {
    const p = path.isAbsolute(f) ? f : path.join(ROUTES_DIR, f);
    const name = path.basename(p);
    const res = scanRouteFile(p);
    const counts = countByKind(res);
    const nonconf = nonconformingSites(res).length;
    const jsonSites = res.sites.filter((s) => s.kind !== "stream" && s.kind !== "non-json").length;
    console.log(
      `${name.padEnd(38)} json=${String(jsonSites).padStart(3)} ` +
      `nonenvelope=${String(nonconf).padStart(3)} ` +
      `kinds=${JSON.stringify(counts)}`,
    );
    if (nonconf > 0 && args.includes("--verbose")) {
      for (const s of nonconformingSites(res)) {
        console.log(`    :${s.line} ${s.kind} ${s.snippet}`);
      }
    }
    violations += nonconf;
  }
  console.log(`\nTotal non-envelope sites: ${violations}`);
  return violations;
}

function modeCheck() {
  const { rows, counts } = parseRegister();
  const files = routeFiles();
  const errors = [];

  // 1. Every route file appears exactly once.
  for (const f of files) {
    if (!rows.has(f)) errors.push(`MISSING register row: ${f}`);
  }
  for (const [file, n] of counts) {
    if (n > 1) errors.push(`DUPLICATE register row: ${file} (${n}x)`);
    if (!files.includes(file)) errors.push(`STALE register row (no such route file): ${file}`);
  }

  // 2. Disposition grammar + migrate files must have zero nonconforming sites.
  const scans = scanAll();
  for (const f of files) {
    const row = rows.get(f);
    if (!row) continue;
    if (!DISPOSITION_RE.test(row.disposition)) {
      errors.push(`BAD disposition grammar: ${f} → "${row.disposition}"`);
      continue;
    }
    if (row.disposition === "migrate") {
      const nonconf = nonconformingSites(scans.get(f)).length;
      if (nonconf > 0) {
        errors.push(`MIGRATE file still has ${nonconf} non-envelope site(s): ${f}`);
      }
    }
  }

  if (errors.length) {
    console.error("audit:envelope --check FAILED:");
    for (const e of errors) console.error(`  ✗ ${e}`);
    process.exit(1);
  }
  console.log(`audit:envelope --check OK — ${files.length} route files reconciled.`);
}

function modeWriteTasks() {
  const { rows, lines } = parseRegister();
  const scans = scanAll();
  let updated = 0;
  for (const [file, row] of rows) {
    const scan = scans.get(file);
    if (!scan) continue;
    const counts = countByKind(scan);
    const jsonSites = scan.sites.filter((s) => s.kind !== "stream" && s.kind !== "non-json").length;
    const nonconf = nonconformingSites(scan).length;
    const line = lines[row.lineIdx];
    const cells = line.split("|");
    // cells: ['', ' file ', ' disposition ', ' json ', ' nonenv ', ' exempt ', ' consumers ', ' commit ', '']
    if (cells.length >= 9) {
      cells[3] = ` ${jsonSites} `;
      cells[4] = ` ${nonconf} `;
      lines[row.lineIdx] = cells.join("|");
      updated++;
    }
    row.jsonSites = String(jsonSites);
    row.nonenvelope = String(nonconf);
  }
  writeFileSync(TASKS_MD, lines.join("\n"));
  console.log(`audit:envelope --write-tasks: refreshed counts for ${updated} register rows.`);
}

function modeConsumers() {
  const idx = args.indexOf("--consumers");
  const prefix = args[idx + 1];
  if (!prefix) {
    console.error("usage: --consumers <route-path-prefix>  e.g. /api/omni/tasks");
    process.exit(2);
  }
  const needle = prefix.replace(/\/+$/, "");
  // SPA clients call paths without the `/api` mount prefix (apiClient adds it).
  const needles = [needle];
  if (needle.startsWith("/api/")) needles.push(needle.slice(4));
  const hits = new Map(); // file -> Set<needle>
  const exts = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs"]);
  const skip = new Set(["node_modules", "dist", ".git", "coverage"]);

  function walk(dir) {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(ent.name)) continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (exts.has(path.extname(ent.name))) {
        try {
          const text = readFileSync(p, "utf-8");
          for (const n of needles) {
            if (text.includes(n)) {
              const rel = path.relative(ROOT, p);
              if (!hits.has(rel)) hits.set(rel, new Set());
              hits.get(rel).add(n);
            }
          }
        } catch { /* unreadable */ }
      }
    }
  }
  for (const d of CONSUMER_DIRS) {
    const abs = path.join(ROOT, d);
    if (existsSync(abs)) walk(abs);
  }
  console.log(`Consumers referencing "${needle}" (also tried ${needles.slice(1).join(", ") || "n/a"}):`);
  for (const [h, ns] of [...hits.entries()].sort()) {
    console.log(`  ${h}  [${[...ns].join(", ")}]`);
  }
  console.log(`(${hits.size} file(s))`);
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (mode === "check") modeCheck();
  else if (mode === "write-tasks") modeWriteTasks();
  else if (mode === "consumers") modeConsumers();
  else modeScan();
}
