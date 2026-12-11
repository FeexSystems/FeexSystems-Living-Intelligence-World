import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SandboxManager,
  SandboxUnavailableError,
  isPublicIp,
  type SpawnedProcess,
} from './sandbox-manager';
import type { FirecrackerClient } from './firecracker';
import type { ExecResult } from './egress-firewall';

// ── isPublicIp admission checks (REQ-SEC-060) ────────────────────────────────

describe('isPublicIp', () => {
  it('rejects private/loopback/link-local/CGNAT/multicast v4', () => {
    for (const ip of [
      '10.0.0.1', '10.255.255.255',
      '172.16.0.1', '172.31.255.2',
      '192.168.1.1',
      '127.0.0.1',
      '169.254.169.254', // cloud metadata
      '100.64.0.1',
      '224.0.0.1',
      '0.0.0.0',
    ]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
  });

  it('accepts public v4', () => {
    expect(isPublicIp('140.82.121.3')).toBe(true);
    expect(isPublicIp('8.8.8.8')).toBe(true);
  });

  it('rejects ULA/link-local/multicast/loopback v6 and metadata literals', () => {
    for (const ip of ['::1', 'fc00::1', 'fd00:ec2::254', 'fe80::1', 'ff02::1', '::']) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
    expect(isPublicIp('2606:4700:4700::1111')).toBe(true);
  });
});

// ── Admission + quota behavior ───────────────────────────────────────────────

function makeRootfs() {
  const dir = mkdtempSync(join(tmpdir(), 'fc-sec-'));
  const path = join(dir, 'rootfs.ext4');
  writeFileSync(path, 'fake');
  return { path, dir };
}

function fakeSpawn() {
  return (_bin: string, args: string[]) => {
    const sockPath = args[args.indexOf('--api-sock') + 1];
    writeFileSync(sockPath, '');
    const proc: SpawnedProcess = { pid: 1, kill: vi.fn(), on: () => proc };
    return proc;
  };
}

const fakeClient = () =>
  ({
    setBootSource: vi.fn(async () => undefined),
    addDrive: vi.fn(async () => undefined),
    setMachineConfig: vi.fn(async () => undefined),
    addNetworkInterface: vi.fn(async () => undefined),
    start: vi.fn(async () => undefined),
    shutdown: vi.fn(async () => undefined),
  }) as unknown as FirecrackerClient;

function makeManager(deps: ConstructorParameters<typeof SandboxManager>[3] = {}, cfg = {}) {
  return new SandboxManager(
    {
      firecrackerBin: 'firecracker',
      kernelImagePath: '/kern/vmlinux',
      guestAgent: { ip: '172.16.0.2', port: 8082 },
      maxTimeoutMs: 10_000,
      defaultTimeoutMs: 5_000,
      ...cfg,
    } as ConstructorParameters<typeof SandboxManager>[0],
    fakeSpawn() as never,
    fakeClient,
    deps
  );
}

describe('SandboxManager security admission', () => {
  let rootfs: { path: string; dir: string };
  afterEach(() => {
    rmSync(rootfs.dir, { recursive: true, force: true });
    vi.unstubAllGlobals();
  });

  it('rejects allowlist entries resolving to private IPs (fail closed)', async () => {
    rootfs = makeRootfs();
    const manager = makeManager({
      resolveFn: async () => ['169.254.169.254'],
    });
    await expect(
      manager.run({
        kind: 'code-exec',
        rootfsPath: rootfs.path,
        command: ['true'],
        egressAllowlist: ['metadata.internal'],
      })
    ).rejects.toBeInstanceOf(SandboxUnavailableError);
  });

  it('rejects unresolvable allowlist entries', async () => {
    rootfs = makeRootfs();
    const manager = makeManager({
      resolveFn: async () => { throw new Error('ENOTFOUND'); },
    });
    await expect(
      manager.run({
        kind: 'code-exec',
        rootfsPath: rootfs.path,
        command: ['true'],
        egressAllowlist: ['nope.invalid'],
      })
    ).rejects.toBeInstanceOf(SandboxUnavailableError);
  });

  it('rejects filtered jobs when the egress firewall is unavailable', async () => {
    rootfs = makeRootfs();
    const okExec = async (): Promise<ExecResult> => ({ code: 0, stdout: '', stderr: '' });
    const failExec = async (): Promise<ExecResult> => ({ code: 1, stdout: '', stderr: 'no' });
    const manager = makeManager(
      {
        resolveFn: async () => ['140.82.121.3'],
        firewallExec: failExec,   // iptables calls fail
        firewallExecIp: failExec, // bridge check fails
      },
      { maxConcurrent: 1 }
    );
    await expect(
      manager.run({
        kind: 'code-exec',
        rootfsPath: rootfs.path,
        command: ['true'],
        network: 'filtered',
        egressAllowlist: ['github.com'],
      })
    ).rejects.toBeInstanceOf(SandboxUnavailableError);
    void okExec;
  });

  it('enforces the repo-ingest per-submitter quota', async () => {
    rootfs = makeRootfs();
    const manager = makeManager({ resolveFn: async () => [] }, { maxConcurrent: 4 });
    // Occupy the single repo-ingest slot for submitter "alice" by starting
    // a job that hangs in the agent poll, then assert the second is denied.
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/health')) return Promise.resolve({ ok: true } as Response);
      if (u.endsWith('/jobs') && init?.method === 'POST') {
        return Promise.resolve({ ok: true, status: 202 } as Response);
      }
      if (u.includes('/jobs/')) {
        return Promise.resolve({ ok: true, json: async () => ({ status: 'running' }) } as unknown as Response);
      }
      return Promise.resolve({ ok: false, status: 404 } as Response);
    }));

    const first = manager.run({
      kind: 'repo-ingest',
      rootfsPath: rootfs.path,
      command: ['sleep', '60'],
      submitterId: 'alice',
      timeoutMs: 1_500,
    });
    // Let the first job acquire its slot.
    await new Promise((r) => setTimeout(r, 300));
    await expect(
      manager.run({
        kind: 'repo-ingest',
        rootfsPath: rootfs.path,
        command: ['sleep', '60'],
        submitterId: 'alice',
        timeoutMs: 500,
      })
    ).rejects.toBeInstanceOf(SandboxUnavailableError);
    // A different kind/submitter is not blocked by alice's quota.
    const other = manager.run({
      kind: 'code-exec',
      rootfsPath: rootfs.path,
      command: ['true'],
      timeoutMs: 500,
    });
    await Promise.allSettled([first, other]);
  });
});
