/**
 * Opt-in live E2B smoke test.
 *
 * Design/audit: docs/architecture/E2B_EXECUTION_FABRIC.md
 *
 * Runs exactly one `sandbox-inspect` execution against a real E2B sandbox and
 * asserts the normalized result. Nothing here widens the executable surface:
 * the command comes from EXECUTION_PROFILES, never from this script's input.
 *
 * Requirements, both deliberate so a stray invocation never spends credit:
 *   E2B_API_KEY            provisioned server-side (never passed as an argument)
 *   E2B_LIVE_SMOKE=true    explicit acknowledgement that a live sandbox is created
 *
 * Usage:
 *   E2B_LIVE_SMOKE=true npm run smoke:e2b
 *
 * The API key is read from the environment only. It is never logged, echoed,
 * written to disk or forwarded into the sandbox (the adapter creates sandboxes
 * with an explicitly empty environment).
 */

import {
  E2BExecutionService,
  EXECUTION_PROFILES,
  type ExecutionResult,
} from '../server/lib/services/e2b-execution.service';

const PROFILE_ID = 'sandbox-inspect';

function fail(message: string): never {
  console.error(`[e2b-smoke] ${message}`);
  process.exit(1);
}

function assertNoSecret(value: string, key: string, label: string): void {
  if (value.includes(key)) {
    fail(`${label} leaked the E2B API key`);
  }
}

async function main(): Promise<void> {
  const apiKey = process.env.E2B_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    console.error(
      '[e2b-smoke] E2B_API_KEY is not set in this environment.\n' +
        'Provision it as a managed server secret first; do not paste it into the shell history or a source file.',
    );
    process.exit(2);
  }

  if (process.env.E2B_LIVE_SMOKE !== 'true') {
    console.error(
      '[e2b-smoke] Refusing to create a live sandbox without E2B_LIVE_SMOKE=true.',
    );
    process.exit(2);
  }

  const profile = EXECUTION_PROFILES[PROFILE_ID];
  if (!profile) fail(`profile ${PROFILE_ID} is not registered`);

  const service = new E2BExecutionService({
    // Only this script's own opt-in flags are overridden; the rest of the
    // environment (including the key) is read, never rewritten.
    env: {
      ...process.env,
      E2B_EXECUTION_ENABLED: 'true',
      E2B_EXECUTION_MAX_RUNS_PER_HOUR: '1',
      E2B_EXECUTION_MAX_CONCURRENT: '1',
    },
  });

  const status = service.getStatus();
  console.log(
    `[e2b-smoke] readiness: ready=${status.ready} profiles=${status.profiles
      .map((p) => p.id)
      .join(',')}`,
  );
  if (!status.ready) fail(`service is not ready (${status.reason ?? 'unknown'})`);

  console.log(
    `[e2b-smoke] creating one sandbox for profile "${PROFILE_ID}" ` +
      `(sandboxTimeout=${profile.sandboxTimeoutMs}ms, commandTimeout=${profile.commandTimeoutMs}ms)`,
  );

  const startedAt = Date.now();
  const result: ExecutionResult = await service.run(PROFILE_ID, {
    userId: 'smoke-test',
    requestId: 'e2b-live-smoke',
  });
  const wallClockMs = Date.now() - startedAt;

  console.log('[e2b-smoke] result:');
  console.log(`  status:      ${result.status}`);
  console.log(`  exitCode:    ${result.exitCode}`);
  console.log(`  sandboxId:   ${result.sandboxId ?? '(none)'}`);
  console.log(`  taskId:      ${result.taskId}`);
  console.log(`  durationMs:  ${result.durationMs} (wall clock ${wallClockMs}ms)`);
  console.log(`  truncated:   stdout=${result.stdoutTruncated} stderr=${result.stderrTruncated}`);
  if (result.error) console.log(`  error:       ${result.error}`);
  console.log('  stdout:');
  for (const line of result.stdout.split('\n')) console.log(`    ${line}`);
  if (result.stderr.trim()) {
    console.log('  stderr:');
    for (const line of result.stderr.split('\n')) console.log(`    ${line}`);
  }

  // Defensive: the adapter redacts, but the smoke test double-checks its output.
  assertNoSecret(JSON.stringify(result), apiKey, 'execution result');

  if (result.status !== 'succeeded') {
    fail(`expected status "succeeded", got "${result.status}"`);
  }
  if (result.exitCode !== 0) {
    fail(`expected exitCode 0, got ${String(result.exitCode)}`);
  }
  if (!result.stdout.trim()) {
    fail('expected non-empty stdout from the inspection profile');
  }

  console.log('[e2b-smoke] PASS — one live sandbox created, inspected and killed.');
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const apiKey = process.env.E2B_API_KEY;
  fail(`unexpected failure: ${apiKey ? message.split(apiKey).join('[redacted]') : message}`);
});
