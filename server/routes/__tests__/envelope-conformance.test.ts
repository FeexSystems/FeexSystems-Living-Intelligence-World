/**
 * Envelope conformance guard (api-envelope-migration §3.3, Req 29/32).
 *
 * For every route file whose tasks.md register disposition is `migrate`,
 * asserts zero `bare-json` / `bare-send` / `inline-envelope` response sites.
 * Files dispositioned `exempt:*`, `partial:*`, or `pending` are skipped —
 * `pending` rows are audited during their wave's S1 step.
 *
 * The scanner is the same module used by `npm run audit:envelope` —
 * scripts/lib/envelope-scanner.mjs — so this test and the CLI can never
 * disagree about what counts as a violation.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error — plain .mjs module, no type declarations
import { scanRouteFile, nonconformingSites } from "../../../scripts/lib/envelope-scanner.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROUTES_DIR = path.resolve(HERE, "..");
const ROOT = path.resolve(ROUTES_DIR, "..", "..");
const ACTIVE_TASKS_MD = path.join(ROOT, ".claude", "specs", "api-envelope-migration", "tasks.md");
const ARCHIVED_TASKS_MD = path.join(ROOT, ".claude", "specs", "archive", "api-envelope-migration", "tasks.md");
const TASKS_MD = existsSync(ACTIVE_TASKS_MD) ? ACTIVE_TASKS_MD : ARCHIVED_TASKS_MD;

function routeFiles(): string[] {
  return readdirSync(ROUTES_DIR)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .sort();
}

function migrateFiles(): string[] {
  const md = readFileSync(TASKS_MD, "utf-8");
  const out: string[] = [];
  for (const line of md.split("\n")) {
    const m = line.match(/^\|\s*([\w./-]+\.ts)\s*\|\s*migrate\s*\|/);
    if (m) out.push(m[1]);
  }
  return out;
}

describe("API envelope conformance", () => {
  it("register covers every route file exactly once", () => {
    const md = readFileSync(TASKS_MD, "utf-8");
    const registered = new Set<string>();
    for (const line of md.split("\n")) {
      const m = line.match(/^\|\s*([\w./-]+\.ts)\s*\|\s*([^|]+)\|/);
      if (m) {
        expect(
          registered.has(m[1]),
          `duplicate register row for ${m[1]}`,
        ).toBe(false);
        registered.add(m[1]);
      }
    }
    for (const f of routeFiles()) {
      expect(registered.has(f), `missing register row for ${f}`).toBe(true);
    }
  });

  it("every `migrate` file has zero non-envelope response sites", () => {
    const files = migrateFiles();
    // Once the migration completes this list must be non-empty and fully green.
    // During waves it grows file-by-file as each commit flips a row to `migrate`.
    const violations: string[] = [];
    for (const f of files) {
      const scan = scanRouteFile(path.join(ROUTES_DIR, f));
      for (const site of nonconformingSites(scan)) {
        violations.push(`${f}:${site.line} ${site.kind} ${site.snippet}`);
      }
    }
    expect(
      violations,
      `non-envelope sites in migrate-dispositioned files:\n${violations.join("\n")}`,
    ).toEqual([]);
  });
});
