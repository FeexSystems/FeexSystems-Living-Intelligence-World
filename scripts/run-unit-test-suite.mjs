#!/usr/bin/env node
/**
 * Unified unit test suite runner (cross-platform, zero extra dependencies).
 *
 * Usage:
 *   node scripts/run-unit-test-suite.mjs [options]
 *   npm run test:unit:suite -- [options]
 *
 * Options:
 *   --skip-audit         Skip the API envelope register preflight check
 *   --filter <pattern>   Run only Vitest files/tests matching <pattern> (repeatable)
 *   --bail               Stop on the first test failure (--bail 1)
 *   --help, -h           Show this help text
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AUDIT_SCRIPT = path.join(ROOT, "scripts", "audit-api-envelope.mjs");
const VITEST_BIN = path.join(ROOT, "node_modules", "vitest", "vitest.mjs");

function parseArgs(argv) {
  const opts = { skipAudit: false, bail: false, filters: [], help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--skip-audit") {
      opts.skipAudit = true;
    } else if (arg === "--bail") {
      opts.bail = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--filter") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        console.error("Error: --filter requires a pattern argument.");
        process.exit(2);
      }
      opts.filters.push(value);
      i += 1;
    } else if (arg.startsWith("--filter=")) {
      const value = arg.slice("--filter=".length);
      if (!value) {
        console.error("Error: --filter requires a non-empty pattern.");
        process.exit(2);
      }
      opts.filters.push(value);
    } else {
      console.error(`Error: Unknown option '${arg}'. Use --help for usage.`);
      process.exit(2);
    }
  }
  return opts;
}

function formatDuration(ms) {
  const totalSeconds = ms / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const mins = Math.floor(totalSeconds / 60);
  const secs = (totalSeconds % 60).toFixed(1);
  return `${mins}m ${secs}s`;
}

function banner(title) {
  const line = "=".repeat(64);
  console.log(`\n${line}\n  ${title}\n${line}`);
}

function runNodeStep(label, scriptPath, scriptArgs) {
  if (!existsSync(scriptPath)) {
    console.error(`Error: Required script not found: ${scriptPath}`);
    return { label, code: 1, durationMs: 0 };
  }
  banner(label);
  const started = Date.now();
  const res = spawnSync(process.execPath, [scriptPath, ...scriptArgs], {
    cwd: ROOT,
    stdio: "inherit",
    env: process.env,
  });
  const durationMs = Date.now() - started;
  if (res.error) {
    console.error(`Error spawning ${label}: ${res.error.message}`);
    return { label, code: 1, durationMs };
  }
  return { label, code: res.status ?? 1, durationMs };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        "Usage: npm run test:unit:suite -- [options]",
        "",
        "Options:",
        "  --skip-audit         Skip API envelope register check",
        "  --filter <pattern>   Run only matching Vitest files/tests (repeatable)",
        "  --bail               Stop on the first test failure (--bail 1)",
        "  --help, -h           Show help",
      ].join("\n"),
    );
    process.exit(0);
  }

  const suiteStarted = Date.now();
  const results = [];

  if (!opts.skipAudit) {
    const auditRes = runNodeStep("Step 1: API envelope register check", AUDIT_SCRIPT, ["--check"]);
    results.push(auditRes);
    if (auditRes.code !== 0) {
      banner("UNIT TEST SUITE FAILED");
      console.log(`  FAIL  ${auditRes.label} (${formatDuration(auditRes.durationMs)})`);
      console.log(`  Total duration: ${formatDuration(Date.now() - suiteStarted)}\n`);
      process.exit(auditRes.code);
    }
  }

  const vitestArgs = ["run", "--project", "unit"];
  if (opts.bail) vitestArgs.push("--bail", "1");
  if (opts.filters.length > 0) vitestArgs.push(...opts.filters);

  const label = opts.skipAudit ? "Step 1: Vitest unit suite" : "Step 2: Vitest unit suite";
  const vitestRes = runNodeStep(label, VITEST_BIN, vitestArgs);
  results.push(vitestRes);

  const totalMs = Date.now() - suiteStarted;
  const failed = results.filter((r) => r.code !== 0);

  banner(failed.length === 0 ? "UNIT TEST SUITE PASSED" : "UNIT TEST SUITE FAILED");
  for (const r of results) {
    const status = r.code === 0 ? "PASS" : "FAIL";
    console.log(`  ${status}  ${r.label} (${formatDuration(r.durationMs)})`);
  }
  console.log(`  Total duration: ${formatDuration(totalMs)}\n`);

  process.exit(failed.length === 0 ? 0 : failed[0].code);
}

main();
