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
    expect(status.profiles).toEqual(['sandbox-smoke']);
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
      E2B_COMMAND_PROFILES['sandbox-smoke'].command,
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
});
