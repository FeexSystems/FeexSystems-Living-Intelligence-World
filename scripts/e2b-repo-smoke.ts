/**
 * E2B Phase 3 live smoke — OPT-IN, never run in CI.
 *
 * Requires E2B_API_KEY. Runs the `repo-read` profile through the real
 * E2BExecutionService against a pinned public commit and prints the
 * normalized result. Always kills the sandbox (adapter `finally`).
 *
 * Usage:
 *   E2B_API_KEY=e2b_... npx tsx scripts/e2b-repo-smoke.ts \
 *     [owner/repo] [40-char-sha]
 *
 * Defaults: octocat/Hello-World @ 7fd1a60b01f91b314f59955a4e4d4e80d8edf11d
 * Exit 0 on succeeded, 1 on failed/timeout, 2 on provider/config errors.
 */

import { e2bExecutionService } from "../server/lib/services/e2b-execution.service";

const apiKey = process.env.E2B_API_KEY;
if (!apiKey) {
  console.error("E2B_API_KEY is not set — refusing to run the live smoke test.");
  process.exit(2);
}

const repo = process.argv[2] ?? "octocat/Hello-World";
const ref = process.argv[3] ?? "7fd1a60b01f91b314f59955a4e4d4e80d8edf11d";

const result = await e2bExecutionService.runProfile("repo-read", {
  params: { repo, ref },
});

console.log(
  JSON.stringify(
    {
      profile: result.profile,
      status: result.status,
      exitCode: result.exitCode,
      sandboxId: result.sandboxId,
      durationMs: result.durationMs,
      truncated: result.truncated,
      outputDigest: result.outputDigest,
      error: result.error,
      stdout: result.stdout,
      stderr: result.stderr,
    },
    null,
    2
  )
);

process.exitCode = result.status === "succeeded" ? 0 : result.status === "provider_error" ? 2 : 1;
