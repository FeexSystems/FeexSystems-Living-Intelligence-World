import {
  E2BExecutionService,
  EXECUTION_PROFILES,
  ExecutionRejectedError,
  type E2BSandboxFactory,
  type E2BSandboxLike,
  type E2BCommandResult,
} from '../e2b-execution.service';

const API_KEY = 'e2b_test_key_1234567890';
const CONFIGURED_ENV = {
  E2B_EXECUTION_ENABLED: 'true',
  E2B_API_KEY: API_KEY,
} as NodeJS.ProcessEnv;

interface Harness {
  factory: E2BSandboxFactory;
  create: ReturnType<typeof vi.fn>;
  runCommand: ReturnType<typeof vi.fn>;
  kill: ReturnType<typeof vi.fn>;
}

function createHarness(
  commandImpl?: () => Promise<E2BCommandResult>,
): Harness {
  const runCommand = vi.fn(
    commandImpl ??
      (async (): Promise<E2BCommandResult> => ({
        exitCode: 0,
        stdout: 'ok',
        stderr: '',
      })),
  );
  const kill = vi.fn(async () => true);
  const sandbox: E2BSandboxLike = {
    sandboxId: 'sbx_test_1',
    commands: { run: runCommand },
    kill,
  };
  const create = vi.fn(async () => sandbox);
  return { factory: create as unknown as E2BSandboxFactory, create, runCommand, kill };
}

function service(
  env: NodeJS.ProcessEnv,
  harness: Harness,
  overrides: { now?: () => number } = {},
): E2BExecutionService {
  return new E2BExecutionService({
    factory: harness.factory,
    env,
    ...overrides,
  });
}

describe('E2BExecutionService', () => {
  describe('readiness', () => {
    it('reports disabled when the feature flag is absent', () => {
      const harness = createHarness();
      const status = service({}, harness).getStatus();

      expect(status.enabled).toBe(false);
      expect(status.ready).toBe(false);
      expect(status.reason).toBe('disabled');
      expect(harness.create).not.toHaveBeenCalled();
    });

    it('reports not_configured when enabled without an API key', () => {
      const harness = createHarness();
      const status = service(
        { E2B_EXECUTION_ENABLED: 'true' } as NodeJS.ProcessEnv,
        harness,
      ).getStatus();

      expect(status.enabled).toBe(true);
      expect(status.configured).toBe(false);
      expect(status.ready).toBe(false);
      expect(status.reason).toBe('not_configured');
      expect(harness.create).not.toHaveBeenCalled();
    });

    it('is ready when enabled and configured, and advertises no secrets', () => {
      const harness = createHarness();
      const status = service(CONFIGURED_ENV, harness).getStatus();

      expect(status.ready).toBe(true);
      expect(status.reason).toBeNull();
      expect(status.profiles.map((p) => p.id)).toContain('sandbox-inspect');
      expect(JSON.stringify(status)).not.toContain(API_KEY);
    });
  });

  describe('policy', () => {
    it('rejects an unknown profile before creating a sandbox', async () => {
      const harness = createHarness();
      const execution = service(CONFIGURED_ENV, harness);

      await expect(
        execution.run('rm -rf /', { userId: 'user-1' }),
      ).rejects.toMatchObject({ code: 'unknown_profile' });

      expect(harness.create).not.toHaveBeenCalled();
    });

    it('rejects execution when the feature flag is off', async () => {
      const harness = createHarness();
      const execution = service({}, harness);

      await expect(
        execution.run('sandbox-inspect', { userId: 'user-1' }),
      ).rejects.toBeInstanceOf(ExecutionRejectedError);

      expect(harness.create).not.toHaveBeenCalled();
    });

    it('enforces the hourly budget ceiling', async () => {
      const harness = createHarness();
      const execution = service(
        {
          ...CONFIGURED_ENV,
          E2B_EXECUTION_MAX_RUNS_PER_HOUR: '1',
        } as NodeJS.ProcessEnv,
        harness,
      );

      await execution.run('sandbox-inspect', { userId: 'user-1' });

      await expect(
        execution.run('sandbox-inspect', { userId: 'user-1' }),
      ).rejects.toMatchObject({ code: 'budget_exhausted' });

      expect(harness.create).toHaveBeenCalledTimes(1);
    });

    it('releases the budget window after an hour', async () => {
      const harness = createHarness();
      let now = 0;
      const execution = service(
        {
          ...CONFIGURED_ENV,
          E2B_EXECUTION_MAX_RUNS_PER_HOUR: '1',
        } as NodeJS.ProcessEnv,
        harness,
        { now: () => now },
      );

      await execution.run('sandbox-inspect', { userId: 'user-1' });
      now = 61 * 60 * 1000;
      await expect(
        execution.run('sandbox-inspect', { userId: 'user-1' }),
      ).resolves.toMatchObject({ status: 'succeeded' });
    });

    it('refuses a second concurrent run', async () => {
      let release: (value: E2BCommandResult) => void = () => {};
      const pending = new Promise<E2BCommandResult>((resolve) => {
        release = resolve;
      });
      const harness = createHarness(() => pending);
      const execution = service(
        {
          ...CONFIGURED_ENV,
          E2B_EXECUTION_MAX_CONCURRENT: '1',
          E2B_EXECUTION_MAX_RUNS_PER_HOUR: '10',
        } as NodeJS.ProcessEnv,
        harness,
      );

      const first = execution.run('sandbox-inspect', { userId: 'user-1' });
      await expect(
        execution.run('sandbox-inspect', { userId: 'user-1' }),
      ).rejects.toMatchObject({ code: 'concurrency_limit' });

      release({ exitCode: 0, stdout: 'ok', stderr: '' });
      await first;
    });
  });

  describe('execution', () => {
    it('runs the fixed profile command with an empty sandbox environment', async () => {
      const harness = createHarness();
      const execution = service(CONFIGURED_ENV, harness);

      const result = await execution.run('sandbox-inspect', { userId: 'user-1' });

      expect(result.status).toBe('succeeded');
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe('ok');
      expect(result.sandboxId).toBe('sbx_test_1');
      expect(result.taskId).toMatch(/^[0-9a-f-]{36}$/);

      expect(harness.create).toHaveBeenCalledWith(
        expect.objectContaining({ envs: {} }),
      );
      expect(harness.runCommand).toHaveBeenCalledWith(
        EXECUTION_PROFILES['sandbox-inspect']?.command,
        expect.objectContaining({ envs: {} }),
      );
      expect(harness.kill).toHaveBeenCalledTimes(1);
    });

    it('normalizes a non-zero exit as failed', async () => {
      const harness = createHarness(async () => ({
        exitCode: 2,
        stdout: '',
        stderr: 'boom',
      }));
      const execution = service(CONFIGURED_ENV, harness);

      const result = await execution.run('sandbox-inspect', { userId: 'user-1' });

      expect(result.status).toBe('failed');
      expect(result.exitCode).toBe(2);
      expect(result.stderr).toBe('boom');
    });

    it('truncates oversized streams and flags them', async () => {
      const profile = EXECUTION_PROFILES['sandbox-inspect'];
      const oversized = 'x'.repeat((profile?.maxOutputBytes ?? 0) + 100);
      const harness = createHarness(async () => ({
        exitCode: 0,
        stdout: oversized,
        stderr: '',
      }));
      const execution = service(CONFIGURED_ENV, harness);

      const result = await execution.run('sandbox-inspect', { userId: 'user-1' });

      expect(result.stdoutTruncated).toBe(true);
      expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(
        profile?.maxOutputBytes ?? 0,
      );
    });

    it('classifies provider timeouts and still cleans up', async () => {
      const harness = createHarness(async () => {
        const error = new Error('command timed out');
        error.name = 'TimeoutError';
        throw error;
      });
      const execution = service(CONFIGURED_ENV, harness);

      const result = await execution.run('sandbox-inspect', { userId: 'user-1' });

      expect(result.status).toBe('timeout');
      expect(result.exitCode).toBeNull();
      expect(harness.kill).toHaveBeenCalledTimes(1);
    });

    it('returns provider_error without leaking the API key', async () => {
      const harness = createHarness(async () => {
        throw new Error(`unauthorized ${API_KEY}`);
      });
      const execution = service(CONFIGURED_ENV, harness);

      const result = await execution.run('sandbox-inspect', { userId: 'user-1' });

      expect(result.status).toBe('provider_error');
      expect(result.error).not.toContain(API_KEY);
      expect(result.error).toContain('[redacted]');
    });
  });
});
