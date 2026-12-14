#!/usr/bin/env node
/**
 * check-modules-frozen.mjs — freeze `server/modules/` while ADR-001 is undecided.
 *
 * `server/modules/` is a 147-file modular-monolith scaffold that is UNMOUNTED at
 * runtime: nothing imports it (see docs/adr/ADR-001-server-module-topology.md).
 * The live HTTP surface is `server/routes/`, mounted from server/index.ts.
 *
 * The risk this guard addresses: a contributor adds a feature to
 * `server/modules/<domain>/`, sees no traffic reach it, gets no error, and
 * cannot tell why. The scaffold is kept only until a human owner decides
 * between deleting it (Option A) and completing the migration (Option B).
 *
 * This guard does NOT prejudge that decision. It only stops the dead tree from
 * GROWING, which is the one action that is wrong under both options.
 *
 * Baseline: the file count at the time ADR-001 was written. New files fail.
 * Deletions (moving toward Option A) always pass. Updating the baseline is a
 * deliberate act that should reference ADR-001.
 *
 * Usage: node scripts/check-modules-frozen.mjs [--update]
 * Exit:  0 pass, 1 failure
 */
import { readdirSync, statSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const modulesDir = resolve(root, 'server/modules');
const baselineFile = resolve(root, 'scripts/.modules-frozen-baseline.json');

/** Recursively collect .ts files under a directory. */
function collect(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collect(full));
    else if (entry.name.endsWith('.ts')) out.push(full.slice(root.length + 1).replace(/\\/g, '/'));
  }
  return out;
}

const current = collect(modulesDir).sort();

if (process.argv.includes('--update')) {
  writeFileSync(
    baselineFile,
    JSON.stringify(
      {
        note:
          'Frozen by ADR-001 (docs/adr/ADR-001-server-module-topology.md). ' +
          'server/modules/ is unmounted at runtime. Only update this baseline ' +
          'when ADR-001 resolves — to 0 on deletion, or remove this guard on migration.',
        count: current.length,
        files: current,
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  console.log(`modules-frozen baseline updated: ${current.length} files`);
  process.exit(0);
}

if (!existsSync(baselineFile)) {
  console.error(
    'modules-frozen: baseline missing.\n' +
      '  Run: node scripts/check-modules-frozen.mjs --update'
  );
  process.exit(1);
}

let baseline;
try {
  baseline = JSON.parse(readFileSync(baselineFile, 'utf8'));
} catch (err) {
  console.error(`modules-frozen: baseline is not valid JSON — ${err.message}`);
  process.exit(1);
}

const known = new Set(baseline.files ?? []);
const added = current.filter((f) => !known.has(f));

if (added.length > 0) {
  console.error(
    'modules-frozen: FAIL — new files were added to the unmounted `server/modules/` tree.\n\n' +
      'That tree is NOT mounted at runtime (nothing imports it). Code added there will\n' +
      'never serve traffic. Add the feature to `server/routes/` + `server/lib/services/`\n' +
      'instead — see docs/adr/ADR-001-server-module-topology.md.\n\n' +
      'New files:\n' +
      added.map((f) => `  + ${f}`).join('\n')
  );
  process.exit(1);
}

const removed = (baseline.files ?? []).filter((f) => !current.includes(f));
const shrinkage = removed.length > 0 ? ` (${removed.length} file(s) removed since baseline)` : '';

console.log(
  `modules-frozen: OK — ${current.length}/${baseline.count ?? current.length} files, ` +
    `no new additions${shrinkage}`
);
process.exit(0);