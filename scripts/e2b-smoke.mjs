#!/usr/bin/env node
/**
 * E2B Phase 1 live smoke test — OPT-IN, never run in CI.
 *
 * Requires E2B_API_KEY in the environment. Creates one sandbox, runs the
 * fixed read-only probe (`uname -a && node --version && pwd`), prints the
 * normalized result, and always kills the sandbox.
 *
 * Usage:  E2B_API_KEY=e2b_... node scripts/e2b-smoke.mjs
 * Exit 0 on succeeded/failed command completion, 2 on provider/config errors.
 */

import { Sandbox } from "e2b";

const COMMAND = "uname -a && node --version && pwd";
const TIMEOUT_MS = 30_000;

const apiKey = process.env.E2B_API_KEY;
if (!apiKey) {
  console.error("E2B_API_KEY is not set — refusing to run the live smoke test.");
  process.exit(2);
}

const started = Date.now();
let sandbox;
try {
  sandbox = await Sandbox.create({
    apiKey,
    timeoutMs: TIMEOUT_MS + 30_000,
    metadata: { app: "feex-foundry", profile: "sandbox-smoke", task: "manual-smoke" },
  });
  console.log(`sandbox created: ${sandbox.sandboxId}`);

  const result = await sandbox.commands.run(COMMAND, { timeoutMs: TIMEOUT_MS });
  console.log(JSON.stringify({
    status: result.exitCode === 0 ? "succeeded" : "failed",
    exitCode: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr,
    durationMs: Date.now() - started,
  }, null, 2));
  process.exitCode = result.exitCode === 0 ? 0 : 1;
} catch (err) {
  console.error(JSON.stringify({
    status: "provider_error",
    error: err instanceof Error ? err.message : String(err),
    durationMs: Date.now() - started,
  }, null, 2));
  process.exitCode = 2;
} finally {
  if (sandbox) {
    try { await sandbox.kill(); console.log("sandbox killed"); }
    catch { console.error("warning: sandbox.kill() failed — check for leaked sandbox"); }
  }
}
