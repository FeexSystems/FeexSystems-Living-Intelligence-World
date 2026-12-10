import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FirecrackerClient,
  type FCTransport,
  type FCTransportResponse,
} from '../../sandbox/firecracker';
import {
  SandboxManager,
  SandboxUnavailableError,
  SandboxTimeoutError,
  type SpawnedProcess,
} from '../../sandbox/sandbox-manager';

// ── FirecrackerClient ────────────────────────────────────────────────────────

describe('FirecrackerClient', () => {
  function recordingTransport(status = 204) {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const transport: FCTransport = async (method, path, body) => {
      calls.push({ method, path, body });
      return { status, body: status >= 400 ? 'boom' : '' } as FCTransportResponse;
    };
    return { calls, transport };
  }

  it('configures boot source, drives, machine config and starts the VM', async () => {
    const { calls, transport } = recordingTransport();
    const client = new FirecrackerClient('/tmp/fc.sock', transport);

    await client.setBootSource({ kernelImagePath: '/kern/vmlinux', bootArgs: 'console=ttyS0' });
    await client.addDrive({ driveId: 'rootfs', pathOnHost: '/run/rootfs.ext4', isRootDevice: true });
    await client.setMachineConfig({ vcpuCount: 1, memSizeMib: 512 });
    await client.addNetworkInterface({ ifaceId: 'eth0', hostDevName: 'tap0' });
    await client.start();

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'PUT /boot-source',
      'PUT /drives/rootfs',
      'PUT /machine-config',
      'PUT /network-interfaces/eth0',
      'PUT /actions',
    ]);
    expect(calls[0].body).toMatchObject({ kernel_image_path: '/kern/vmlinux', boot_args: 'console=ttyS0' });
    expect(calls[1].body).toMatchObject({ is_root_device: true, is_read_only: true });
    expect(calls[4].body).toMatchObject({ action_type: 'InstanceStart' });
  });

  it('throws on non-2xx API responses', async () => {
    const { transport } = recordingTransport(400);
    const client = new FirecrackerClient('/tmp/fc.sock', transport);
    await expect(client.setMachineConfig({ vcpuCount: 1, memSizeMib: 128 })).rejects.toThrow('HTTP 400');
  });

  it('ping returns false when the socket is dead', async () => {
    const transport: FCTransport = async () => {
      throw new Error('ECONNREFUSED');
    };
    const client = new FirecrackerClient('/tmp/fc.sock', transport);
    expect(await client.ping()).toBe(false);
  });
});

// ── SandboxManager ───────────────────────────────────────────────────────────

function makeRootfs(): { path: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'fc-test-'));
  const path = join(dir, 'rootfs.ext4');
  writeFileSync(path, 'fake-rootfs');
  return { path, dir };
}

function fakeSpawnFactory(killSpy: ReturnType<typeof vi.fn>) {
  return (_bin: string, args: string[]) => {
    const sockPath = args[args.indexOf('--api-sock') + 1];
    writeFileSync(sockPath, ''); // simulate the API socket appearing
    const proc: SpawnedProcess = {
      pid: 4242,
      kill: killSpy,
      on: () => proc,
    };
    return proc;
  };
}

function fakeClientFactory(calls: string[]) {
  return () =>
    ({
      setBootSource: vi.fn(async () => calls.push('boot')),
      addDrive: vi.fn(async () => calls.push('drive')),
      setMachineConfig: vi.fn(async () => calls.push('machine')),
      addNetworkInterface: vi.fn(async () => calls.push('net')),
      addVsock: vi.fn(async () => calls.push('vsock')),
      start: vi.fn(async () => calls.push('start')),
      shutdown: vi.fn(async () => calls.push('shutdown')),
    }) as unknown as FirecrackerClient;
}

function managerWith(
  spawnFn: ReturnType<typeof fakeSpawnFactory>,
  calls: string[],
  deps: ConstructorParameters<typeof SandboxManager>[3] = {}
) {
  return new SandboxManager(
    {
      firecrackerBin: 'firecracker',
      kernelImagePath: '/kern/vmlinux',
      guestAgent: { ip: '172.16.0.2', port: 8082 },
      maxTimeoutMs: 10_000,
      defaultTimeoutMs: 5_000,
    },
    spawnFn as never,
    fakeClientFactory(calls),
    deps
  );
}

describe('SandboxManager', () => {
  let rootfs: { path: string; dir: string };

  beforeEach(() => {
    rootfs = makeRootfs();
  });

  afterEach(() => {
    rmSync(rootfs.dir, { recursive: true, force: true });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('runs a job end-to-end and tears the VM down', async () => {
    const calls: string[] = [];
    const killSpy = vi.fn();
    // Deterministic DNS: the manager resolves allowlist entries at submit
    // time and pins the IPs for both enforcement layers.
    const manager = managerWith(fakeSpawnFactory(killSpy), calls, {
      resolveFn: async () => ['140.82.121.3'],
    });

    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/health')) return Promise.resolve({ ok: true } as Response);
      if (u.endsWith('/jobs') && init?.method === 'POST') {
        return Promise.resolve({ ok: true, status: 202 } as Response);
      }
      if (u.includes('/jobs/')) {
        return Promise.resolve(
          {
            ok: true,
            json: async () => ({
              status: 'completed',
              exitCode: 0,
              stdout: 'cloned repo',
              stderr: '',
            }),
          } as unknown as Response
        );
      }
      return Promise.resolve({ ok: false, status: 404 } as Response);
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await manager.run({
      kind: 'repo-ingest',
      rootfsPath: rootfs.path,
      command: ['git', 'clone', 'https://example.com/repo.git'],
      egressAllowlist: ['github.com'],
    });

    expect(result.ok).toBe(true);
    expect(result.stdout).toBe('cloned repo');
    expect(result.exitCode).toBe(0);

    // VM was configured and started before the agent job was submitted.
    expect(calls.slice(0, 4)).toEqual(['boot', 'drive', 'machine', 'start']);
    expect(calls).toContain('shutdown');
    expect(killSpy).toHaveBeenCalledWith('SIGKILL');

    // Resolved (pinned) IPs reach the guest-agent job spec — both
    // enforcement layers agree on the same address set.
    const submitCall = fetchMock.mock.calls.find(
      ([u, i]) => String(u).endsWith('/jobs') && (i as RequestInit)?.method === 'POST'
    );
    const body = JSON.parse(String((submitCall?.[1] as RequestInit)?.body));
    expect(body.egressAllowlist).toEqual(['140.82.121.3']);
    expect(body.command).toEqual(['git', 'clone', 'https://example.com/repo.git']);
  });

  it('kills the VM and throws when the job exceeds its timeout', async () => {
    const calls: string[] = [];
    const killSpy = vi.fn();
    const manager = managerWith(fakeSpawnFactory(killSpy), calls);

    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/health')) return Promise.resolve({ ok: true } as Response);
      if (u.endsWith('/jobs') && init?.method === 'POST') {
        return Promise.resolve({ ok: true, status: 202 } as Response);
      }
      if (u.includes('/jobs/')) {
        return Promise.resolve(
          { ok: true, json: async () => ({ status: 'running' }) } as unknown as Response
        );
      }
      return Promise.resolve({ ok: false, status: 404 } as Response);
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      manager.run({
        kind: 'code-exec',
        rootfsPath: rootfs.path,
        command: ['sleep', '999'],
        timeoutMs: 300,
      })
    ).rejects.toBeInstanceOf(SandboxTimeoutError);
    expect(killSpy).toHaveBeenCalledWith('SIGKILL');
  });

  it('rejects when the rootfs image is missing', async () => {
    const manager = managerWith(vi.fn() as never, []);
    await expect(
      manager.run({
        kind: 'code-exec',
        rootfsPath: '/nonexistent/rootfs.ext4',
        command: ['true'],
      })
    ).rejects.toBeInstanceOf(SandboxUnavailableError);
  });

  it('returns a structured failure when the guest agent rejects the job', async () => {
    const calls: string[] = [];
    const killSpy = vi.fn();
    const manager = managerWith(fakeSpawnFactory(killSpy), calls);

    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/health')) return Promise.resolve({ ok: true } as Response);
      if (u.endsWith('/jobs') && init?.method === 'POST') {
        return Promise.resolve({ ok: false, status: 422 } as Response);
      }
      return Promise.resolve({ ok: false, status: 404 } as Response);
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await manager.run({
      kind: 'code-exec',
      rootfsPath: rootfs.path,
      command: ['false'],
    });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('422');
    expect(killSpy).toHaveBeenCalledWith('SIGKILL');
  });
});
