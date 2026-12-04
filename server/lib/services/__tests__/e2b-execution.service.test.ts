/** @vitest-environment node */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  E2BExecutionService,
  E2BNotConfiguredError,
  E2B_COMMAND_PROFILES,
  type E2BSandboxLike,
  type SandboxFactory,
} from '../e2b-execution.service';

const ORIGINAL_ENV = { ...process.env };

function makeSandbox(overrides: Partial<E2BSandboxLike> = {}): E2BSandboxLike {
  return {
    sandboxId: 'sbx-test-1',
    commands: {
      run: vi.fn(async () => ({ exitCode: 0, stdout: 'ok', stderr: '' })),
    },
    kill: vi.fn(async () => true),
    ...overrides,
  };
}

function factoryReturning(sandbox: E2BSandboxLike): { fn: SandboxFactory; calls: any[] } {
  const calls: any[] = [];
  const fn: SandboxFactory = async (opts) => {
    calls.push(opts);
    return sandbox;
  };
  return { fn, calls };
}

describe('E2BExecutionService', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.E2B_API_KEY = 'e2b_test_key';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();
  });

  it('reports config status without creating a sandbox', () => {
    const { fn } = factoryReturning(makeSandbox());
    const svc = new E2BExecutionService(fn);
    const status = svc.getConfigStatus();
    expect(status.configured).toBe(true);
    expect(status.profiles).toEqual(['sandbox-smoke', 'repo-read', 'repo-test', 'repo-build']);
  });

  it('reports unconfigured when E2B_API_KEY is absent', () => {
    delete process.env.E2B_API_KEY;
    const { fn } = factoryReturning(makeSandbox());
    const svc = new E2BExecutionService(fn);
    expect(svc.getConfigStatus().configured).toBe(false);
  });

  it('rejects unknown profiles before sandbox creation', async () => {
    const sandbox = makeSandbox();
    const { fn, calls } = factoryReturning(sandbox);
    const svc = new E2BExecutionService(fn);
    const result = await svc.runProfile('rm-rf-everything');
    expect(result.status).toBe('provider_error');
    expect(result.error).toContain('unknown command profile');
    expect(calls).toHaveLength(0);
    expect(sandbox.kill).not.toHaveBeenCalled();
  });

  it('throws E2BNotConfiguredError when the key is missing at run time', async () => {
    delete process.env.E2B_API_KEY;
    const { fn, calls } = factoryReturning(makeSandbox());
    const svc = new E2BExecutionService(fn);
    await expect(svc.runProfile('sandbox-smoke')).rejects.toBeInstanceOf(E2BNotConfiguredError);
    expect(calls).toHaveLength(0);
  });

  it('runs the fixed profile command and normalizes success', async () => {
    const sandbox = makeSandbox();
    const { fn, calls } = factoryReturning(sandbox);
    const svc = new E2BExecutionService(fn);
    const result = await svc.runProfile('sandbox-smoke');

    expect(result.status).toBe('succeeded');
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('ok');
    expect(result.sandboxId).toBe('sbx-test-1');
    expect(result.taskId).toBeTruthy();
    expect(result.outputDigest).toMatch(/^[0-9a-f]{64}$/);
    // The command executed is the profile's fixed string — never user input.
    expect(sandbox.commands.run).toHaveBeenCalledWith(
      E2B_COMMAND_PROFILES['sandbox-smoke'].command!,
      expect.objectContaining({ timeoutMs: E2B_COMMAND_PROFILES['sandbox-smoke'].timeoutMs })
    );
    // Sandbox receives no env secrets — factory opts carry only apiKey/timeout/metadata.
    expect(calls[0]).not.toHaveProperty('envs');
    expect(sandbox.kill).toHaveBeenCalledOnce();
  });

  it('normalizes non-zero exit codes (CommandExitError shape)', async () => {
    const { CommandExitError } = await import('e2b');
    const real = new CommandExitError({ exitCode: 3, stdout: 'partial-out', stderr: 'boom' });
    const sandbox = makeSandbox({
      commands: { run: vi.fn(async () => { throw real; }) },
    });
    const { fn } = factoryReturning(sandbox);
    const svc = new E2BExecutionService(fn);
    const result = await svc.runProfile('sandbox-smoke');
    expect(result.status).toBe('failed');
    expect(result.exitCode).toBe(3);
    expect(result.stdout).toBe('partial-out');
    expect(sandbox.kill).toHaveBeenCalledOnce();
  });

  it('classifies timeouts', async () => {
    const { TimeoutError } = await import('e2b');
    const sandbox = makeSandbox({
      commands: { run: vi.fn(async () => { throw new TimeoutError('timed out'); }) },
    });
    const { fn } = factoryReturning(sandbox);
    const svc = new E2BExecutionService(fn);
    const result = await svc.runProfile('sandbox-smoke');
    expect(result.status).toBe('timeout');
    expect(sandbox.kill).toHaveBeenCalledOnce();
  });

  it('truncates oversized output and flags it', async () => {
    const big = 'x'.repeat(100 * 1024);
    const sandbox = makeSandbox({
      commands: { run: vi.fn(async () => ({ exitCode: 0, stdout: big, stderr: '' })) },
    });
    const { fn } = factoryReturning(sandbox);
    const svc = new E2BExecutionService(fn);
    const result = await svc.runProfile('sandbox-smoke');
    expect(result.truncated).toBe(true);
    expect(Buffer.byteLength(result.stdout ?? '', 'utf8')).toBeLessThanOrEqual(64 * 1024);
  });

  it('returns provider_error when sandbox creation fails and kills nothing', async () => {
    const fn: SandboxFactory = async () => {
      throw new Error('e2b api unreachable');
    };
    const svc = new E2BExecutionService(fn);
    const result = await svc.runProfile('sandbox-smoke');
    expect(result.status).toBe('provider_error');
    expect(result.error).toContain('e2b api unreachable');
  });

  it('still kills the sandbox when the command throws', async () => {
    const sandbox = makeSandbox({
      commands: { run: vi.fn(async () => { throw new Error('envd lost'); }) },
    });
    const { fn } = factoryReturning(sandbox);
    const svc = new E2BExecutionService(fn);
    const result = await svc.runProfile('sandbox-smoke');
    expect(result.status).toBe('provider_error');
    expect(sandbox.kill).toHaveBeenCalledOnce();
  });

  // ── Phase 3: parameterized repo profiles ──────────────────────────────

  const VALID_PARAMS = {
    repo: 'FeexSystems/FeexSystems-Living-Intelligence-World',
    ref: 'a'.repeat(40),
  };

  it('repo-read renders a pinned-checkout command from validated params', async () => {
    const sandbox = makeSandbox();
    const { fn, calls } = factoryReturning(sandbox);
    const svc = new E2BExecutionService(fn);
    const result = await svc.runProfile('repo-read', { params: VALID_PARAMS });

    expect(result.status).toBe('succeeded');
    const cmd = (sandbox.commands.run as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(cmd).toContain(`git fetch -q --depth 1 origin ${VALID_PARAMS.ref}`);
    expect(cmd).toContain(`https://github.com/${VALID_PARAMS.repo}.git`);
    expect(cmd).toContain('git ls-files');
    expect(calls).toHaveLength(1);
    expect(sandbox.kill).toHaveBeenCalledOnce();
  });

  it('repo profiles reject missing or malformed params before sandbox creation', async () => {
    const { fn, calls } = factoryReturning(makeSandbox());
    const svc = new E2BExecutionService(fn);

    for (const bad of [
      undefined,
      {},
      { repo: VALID_PARAMS.repo }, // missing ref
      { repo: 'not-a-repo', ref: VALID_PARAMS.ref },
      { repo: '../../etc/passwd', ref: VALID_PARAMS.ref },
      { repo: VALID_PARAMS.repo, ref: 'main' }, // branches not allowed — pinned SHA only
      { repo: VALID_PARAMS.repo, ref: 'a'.repeat(40) + '; rm -rf /' },
      { repo: VALID_PARAMS.repo, ref: VALID_PARAMS.ref, extra: 'x' },
    ]) {
      const result = await svc.runProfile('repo-read', { params: bad as Record<string, string> });
      expect(result.status).toBe('provider_error');
      expect(result.error).toContain('invalid params');
    }
    expect(calls).toHaveLength(0);
  });

  it('repo-test and repo-build render auto-detect commands', async () => {
    const sandbox = makeSandbox();
    const { fn } = factoryReturning(sandbox);
    const svc = new E2BExecutionService(fn);

    await svc.runProfile('repo-test', { params: VALID_PARAMS });
    let cmd = (sandbox.commands.run as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(cmd).toContain('npm test');
    expect(cmd).toContain('pytest');

    await svc.runProfile('repo-build', { params: VALID_PARAMS });
    cmd = (sandbox.commands.run as ReturnType<typeof vi.fn>).mock.calls[1][0] as string;
    expect(cmd).toContain('npm run build');
  });
});
