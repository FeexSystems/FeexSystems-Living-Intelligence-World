#!/usr/bin/env node
/**
 * extract-upkg.mjs — inspect/extract a .unitypackage without Unity.
 *
 * Usage:
 *   node scripts/authoring/extract-upkg.mjs <package.unitypackage> --list
 *   node scripts/authoring/extract-upkg.mjs <package.unitypackage> --extract <outdir> [--filter <substr>]
 *   node scripts/authoring/extract-upkg.mjs <package.unitypackage> --cat <guid> [--out <file>]
 *
 * --list     prints "GUID  size  pathname" for every asset entry.
 * --extract  writes each matching asset's payload to <outdir>/<pathname>
 *            (or <outdir>/<guid> when pathname is absent). --filter matches
 *            against the pathname substring (case-insensitive).
 * --cat      prints one asset's payload to stdout, or writes it with --out.
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { listPackageAssets, readTarEntries } from "../lib/unitypackage.mjs";

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i];
    if (t.startsWith("--")) {
      const key = t.slice(2);
      if (["list", "help"].includes(key)) args[key] = true;
      else args[key] = argv[++i];
    } else args._.push(t);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const pkg = args._[0];

if (!pkg || args.help) {
  console.error("usage: extract-upkg.mjs <package.unitypackage> --list|--extract <outdir> [--filter s]|--cat <guid> [--out f]");
  process.exit(2);
}

const buf = readFileSync(pkg);

if (args.list) {
  const assets = listPackageAssets(buf);
  for (const a of assets) {
    console.log(`${a.guid}  ${String(a.assetSize).padStart(9)}  ${a.pathname ?? "(no pathname)"}`);
  }
  console.log(`\n${assets.length} assets`);
  process.exit(0);
}

if (args.extract) {
  const outdir = args.extract;
  const filter = (args.filter ?? "").toLowerCase();
  const entries = readTarEntries(buf);
  const byGuid = new Map();
  for (const e of entries) {
    const [guid, ...rest] = e.name.split("/");
    if (!guid || rest.length === 0) continue;
    const file = rest.join("/");
    if (!byGuid.has(guid)) byGuid.set(guid, {});
    const rec = byGuid.get(guid);
    if (file === "asset" && e.data) rec.data = e.data;
    if (file === "pathname" && e.data) {
      rec.pathname = e.data.toString("utf8").replace(/\0+$/, "").trim();
    }
  }
  const payloads = [...byGuid.entries()]
    .filter(([, rec]) => rec.data)
    .map(([guid, rec]) => ({ pathname: rec.pathname ?? null, data: rec.data }));
  let written = 0;
  for (const { pathname, data } of payloads) {
    if (filter && !(pathname ?? "").toLowerCase().includes(filter)) continue;
    const rel = pathname ?? `unknown-${written}`;
    // Strip the leading "Assets/" so output mirrors project-relative paths.
    const dest = path.join(outdir, rel.replace(/^Assets\//, ""));
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, data);
    written += 1;
  }
  console.log(`extracted ${written} assets -> ${outdir}`);
  process.exit(0);
}

if (args.cat) {
  const guid = args.cat;
  const entries = readTarEntries(buf);
  const prefix = `${guid}/`;
  let payload;
  for (const e of entries) {
    if (e.name === `${prefix}asset`) payload = e.data;
  }
  if (!payload) {
    console.error(`no asset payload for guid '${guid}'`);
    process.exit(1);
  }
  if (args.out) {
    writeFileSync(args.out, payload);
    console.log(`wrote ${payload.length} bytes -> ${args.out}`);
  } else {
    process.stdout.write(payload);
  }
  process.exit(0);
}

console.error("missing mode: --list | --extract | --cat");
process.exit(2);
