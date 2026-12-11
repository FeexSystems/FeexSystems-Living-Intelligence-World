/**
 * Firecracker live sandbox test — gated on FIRECRACKER_ENABLED=1 (REQ-FC-01..09).
 *
 * Runs ONLY in the `live` Vitest project (`npm run validate:firecracker` or
 * `npx vitest --run --project live`). Never collected by `npm test`.
 *
 * Host prerequisites (documented in docs/INFRA-LIVE-VALIDATION.md):
 *   - Linux with /dev/kvm (KVM-enabled)
 *   - firecracker binary (FIRECRACKER_BIN, default `firecracker`)
 *   - guest kernel+agent image at FIRECRACKER_KERNEL_IMAGE
 *   - prepared ephemeral ext4 rootfs at FIRECRACKER_ROOTFS
 *
 * NOTE (open risk, design §Risks): no guest rootfs/kernel build exists in this
 * repo. A live PASS therefore requires a host-provisioned FIRECRACKER_KERNEL_IMAGE
 * + FIRECRACKER_ROOTFS; the first milestone may be boot-only if the guest agent
 * init is not yet built.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import {
  SandboxManager,
  SandboxUnavailableError,
  type SandboxResult,
} from '../../sandbox/sandbox-manager';

const ENABLED = process.env.FIRECRACKER_ENABLED === '1';
const IS_LINUX = process.platform === 'linux';
const MAX_TIMEOUT_MS = Number(process.env.FIRECRACKER_MAX_TIMEOUT_MS) || 120_000;

const EVIDENCE_DIR = join(process.cwd(), 'artifacts', 'validation', 'firecracker');

function writeLiveEvidence(payload: Record<string, unknown>): string {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const file = join(EVIDENCE_DIR, `live-${ts}.json`);
  writeFileSync(file, JSON.stringify(payload, null, 2));
  return file;
}

function gitSha(): string {
  try {
    return execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function truncate(s: string, max = 8192): string {
  return s.length > max ? `${s.slice(0, max)}…[truncated ${s.length - max} chars]` : s;
}

// REQ-FC-04 contract check needs no hardware — kept in its own describe so it
// runs even on hosts where the KVM-gated suite below fails fast.
describe.skipIf(!ENABLED)('Firecracker config contract', () => {
  it('fromEnv() throws SandboxUnavailableError when FIRECRACKER_KERNEL_IMAGE is unset', () => {
    const savedKernel = process.env.FIRECRACKER_KERNEL_IMAGE;
    const savedEnabled = process.env.FIRECRACKER_ENABLED;
    delete process.env.FIRECRACKER_KERNEL_IMAGE;
    process.env.FIRECRACKER_ENABLED = '1';
    try {
      expect(() => SandboxManager.fromEnv()).toThrow(SandboxUnavailableError);
      expect(() => SandboxManager.fromEnv()).toThrow(/FIRECRACKER_KERNEL_IMAGE is required/);
    } finally {
      if (savedKernel === undefined) delete process.env.FIRECRACKER_KERNEL_IMAGE;
      else process.env.FIRECRACKER_KERNEL_IMAGE = savedKernel;
      process.env.FIRECRACKER_ENABLED = savedEnabled;
    }
  });
});

describe.skipIf(!ENABLED)('Firecracker live sandbox (FIRECRACKER_ENABLED=1)', () => {
  beforeAll(() => {
    if (!IS_LINUX) {
      throw new Error(
        'FIRECRACKER_ENABLED=1 on a non-Linux host: Firecracker requires /dev/kvm. ' +
          'Unset the flag to SKIP, or run on a Linux KVM host.'
      );
    }
    try {
      accessSync('/dev/kvm', constants.R_OK | constants.W_OK);
    } catch {
      throw new Error(
        'FIRECRACKER_ENABLED=1 but /dev/kvm is not accessible — this host lacks KVM. ' +
          'Check the kvm module and /dev/kvm permissions, or unset the flag to SKIP.'
      );
    }
    const bin = process.env.FIRECRACKER_BIN || 'firecracker';
    const probe = spawnSync(bin, ['--version'], { encoding: 'utf8' });
    if (probe.error || probe.status !== 0) {
      throw new Error(
        `FIRECRACKER_ENABLED=1 but firecracker binary "${bin}" is not executable ` +
          `(FIRECRACKER_BIN). Install Firecracker or fix the path.`
      );
    }
  });

  it('boots a microVM and completes a code-exec job end-to-end', async () => {
    const rootfs = process.env.FIRECRACKER_ROOTFS;
    if (!rootfs) {
      throw new Error('FIRECRACKER_ROOTFS is required when FIRECRACKER_ENABLED=1');
    }
    if (!existsSync(rootfs)) {
      throw new Error(`FIRECRACKER_ROOTFS does not exist: ${rootfs}`);
    }
    const kernel = process.env.FIRECRACKER_KERNEL_IMAGE;
    if (!kernel) {
      throw new Error('FIRECRACKER_KERNEL_IMAGE is required when FIRECRACKER_ENABLED=1');
    }

    const manager = SandboxManager.fromEnv();
    expect(manager).not.toBeNull();
    const mgr = manager!;

    const jobTimeoutMs = Number(process.env.FIRECRACKER_JOB_TIMEOUT_MS) || 30_000;
    const bootStart = Date.now();
    let result: SandboxResult | null = null;
    let runError: unknown = null;

    try {
      result = await mgr.run({
        kind: 'code-exec',
        rootfsPath: rootfs,
        command: ['sh', '-c', 'echo feex-sandbox-ok'],
        timeoutMs: jobTimeoutMs,
        vcpuCount: 1,
        memSizeMib: 512,
        // no tapDevice — air-gapped code-exec (REQ-FC-06)
      });
    } catch (e) {
      runError = e;
    }
    const bootLatencyMs = Date.now() - bootStart;

    // ── REQ-FC-06: assert on SandboxResult fields, not just "no throw" ──────
    expect(runError).toBeNull();
    expect(result).not.toBeNull();
    const res = result!;
    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain('feex-sandbox-ok');
    expect(res.kind).toBe('code-exec');
    expect(res.jobId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    // REQ-FC-07: duration bounded by max timeout + teardown slack.
    expect(res.durationMs).toBeLessThanOrEqual(MAX_TIMEOUT_MS + 10_000);

    // ── REQ-FC-08: cleanup verification ────────────────────────────────────
    // Manager work dirs are mkdtemp('fc-<jobId>-') under os.tmpdir(); the
    // finally-block removes them unconditionally. Verify no leftovers.
    const leftovers = readdirSync(tmpdir()).filter((d) => d.startsWith(`fc-${res.jobId}-`));
    expect(leftovers).toEqual([]);
    if (IS_LINUX) {
      const pgrep = spawnSync('pgrep', ['-f', 'firecracker.*api.sock'], { encoding: 'utf8' });
      expect(pgrep.status === 0 ? pgrep.stdout.trim() : '').toBe('');
    }

    // ── REQ-FC-09: structured evidence ─────────────────────────────────────
    const evidencePath = writeLiveEvidence({
      procedure: 'firecracker-live',
      version: 1,
      timestamp: new Date().toISOString(),
      gitSha: gitSha(),
      platform: `${process.platform}-${process.arch}`,
      env: {
        FIRECRACKER_ENABLED: process.env.FIRECRACKER_ENABLED,
        FIRECRACKER_BIN: process.env.FIRECRACKER_BIN ?? 'firecracker (default)',
        FIRECRACKER_KERNEL_IMAGE: kernel ? '<set>' : '<unset>',
        FIRECRACKER_ROOTFS: rootfs,
        FIRECRACKER_JOB_TIMEOUT_MS: String(jobTimeoutMs),
        FIRECRACKER_MAX_TIMEOUT_MS: String(MAX_TIMEOUT_MS),
        FIRECRACKER_GUEST_IP: process.env.FIRECRACKER_GUEST_IP ?? '<default>',
        FIRECRACKER_AGENT_PORT: process.env.FIRECRACKER_AGENT_PORT ?? '<default>',
      },
      bootLatencyMs,
      result: {
        ok: res.ok,
        jobId: res.jobId,
        kind: res.kind,
        exitCode: res.exitCode,
        durationMs: res.durationMs,
        stdout: truncate(res.stdout),
        stderr: truncate(res.stderr),
        error: res.error,
      },
      tmpLeftovers: leftovers,
    });
    console.log(`[firecracker-live] evidence -> ${evidencePath}`);
  }, 180_000);
});
