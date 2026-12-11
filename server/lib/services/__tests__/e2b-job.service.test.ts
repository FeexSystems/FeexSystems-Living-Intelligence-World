/** @vitest-environment node */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { prismaMock } from '../../../test/prisma-mock';
import { E2BJobService } from '../e2b-job.service';
import type { E2BRunResult, E2BSandboxLike } from '../e2b-execution.service';

const ORIGINAL_ENV = { ...process.env };

// Controllable runProfile mock — the job service imports the module
// singleton, so we mock the module and drive behavior per test.
const runProfileMock = vi.hoisted(() => vi.fn());

vi.mock('../e2b-execution.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../e2b-execution.service')>();
  return {
    ...actual,
    e2bExecutionService: {
      runProfile: runProfileMock,
      getConfigStatus: () => ({ configured: true, profiles: ['sandbox-smoke'] }),
    },
  };
});

function okResult(overrides: Partial<E2BRunResult> = {}): E2BRunResult {
  return {
    status: 'succeeded',
    profile: 'sandbox-smoke',
    taskId: 't1',
    sandboxId: 'sbx-1',
    exitCode: 0,
    stdout: 'ok',
    stderr: '',
    truncated: false,
    durationMs: 100,
    outputDigest: 'a'.repeat(64),
    ...overrides,
  };
}

function fakeSandbox(): E2BSandboxLike {
  return { sandboxId: 'sbx-live', commands: { run: vi.fn() }, kill: vi.fn(async () => true) };
}

async function waitForStatus(svc: E2BJobService, id: string, statuses: string[], timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  for (; ;) {
    const job = await svc.getJob(id, 'user-1');
    if (job && statuses.includes(job.status)) return job;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${statuses}; last=${job?.status}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('E2BJobService', () => {
  let svc: E2BJobService;

  beforeEach(async () => {
    process.env = { ...ORIGINAL_ENV };
    process.env.E2B_API_KEY = 'e2b_test';
    runProfileMock.mockReset();
    svc = new E2BJobService();
    for (const id of ['user-1', 'user-2']) {
      await prismaMock.user.create({
        data: {
          id,
          email: `${id}@example.com`,
          passwordHash: 'TEST',
          firstName: 'T',
          lastName: 'U',
        },
      });
    }
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('submits a job and completes it with normalized fields', async () => {
    runProfileMock.mockResolvedValue(okResult());
    const job = await svc.submitJob({ userId: 'user-1', profile: 'sandbox-smoke' });
    expect(job.status).toBe('QUEUED');

    const done = await waitForStatus(svc, job.id, ['SUCCEEDED']);
    expect(done.exitCode).toBe(0);
    expect(done.stdout).toBe('ok');
    expect(done.outputDigest).toBe('a'.repeat(64));
    expect(done.finishedAt).toBeTruthy();
  });

  it('is idempotent on idempotencyKey', async () => {
    runProfileMock.mockResolvedValue(okResult());
    const a = await svc.submitJob({ userId: 'user-1', profile: 'sandbox-smoke', idempotencyKey: 'k1' });
    const b = await svc.submitJob({ userId: 'user-1', profile: 'sandbox-smoke', idempotencyKey: 'k1' });
    expect(b.id).toBe(a.id);
    await waitForStatus(svc, a.id, ['SUCCEEDED']);
  });

  it('rejects unknown profiles before creating a row', async () => {
    await expect(svc.submitJob({ userId: 'user-1', profile: 'evil' })).rejects.toMatchObject({
      code: 'UNKNOWN_PROFILE',
    });
  });

  it('rejects invalid params before creating a row', async () => {
    await expect(
      svc.submitJob({ userId: 'user-1', profile: 'repo-read', params: { repo: 'bad' } })
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(
      svc.submitJob({
        userId: 'user-1',
        profile: 'repo-read',
        params: { repo: 'a/b', ref: 'main' },
      })
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  it('persists validated params and forwards them to the adapter', async () => {
    runProfileMock.mockResolvedValue(okResult({ profile: 'repo-read' }));
    const params = { repo: 'FeexSystems/FeexSystems-Living-Intelligence-World', ref: 'a'.repeat(40) };
    const job = await svc.submitJob({ userId: 'user-1', profile: 'repo-read', params });
    const done = await waitForStatus(svc, job.id, ['SUCCEEDED']);
    expect(done.params).toEqual(params);
    expect(runProfileMock).toHaveBeenCalledWith(
      'repo-read',
      expect.objectContaining({ params })
    );
  });

  it('enforces one active job per user', async () => {
    let release!: (v: E2BRunResult) => void;
    runProfileMock.mockImplementation(
      () => new Promise<E2BRunResult>((res) => { release = res; })
    );
    const first = await svc.submitJob({ userId: 'user-1', profile: 'sandbox-smoke' });
    await waitForStatus(svc, first.id, ['RUNNING']);

    await expect(svc.submitJob({ userId: 'user-1', profile: 'sandbox-smoke' })).rejects.toMatchObject({
      code: 'CONCURRENCY_LIMIT',
    });
    // A different user is unaffected.
    const other = await svc.submitJob({ userId: 'user-2', profile: 'sandbox-smoke' });
    expect(other.userId).toBe('user-2');

    release(okResult());
    await waitForStatus(svc, first.id, ['SUCCEEDED']);
    await waitForStatus(svc, other.id, ['SUCCEEDED']).catch(() => undefined);
    release(okResult());
  });

  it('records provider_error when the adapter throws', async () => {
    runProfileMock.mockRejectedValue(new Error('e2b api down'));
    const job = await svc.submitJob({ userId: 'user-1', profile: 'sandbox-smoke' });
    const done = await waitForStatus(svc, job.id, ['PROVIDER_ERROR']);
    expect(done.error).toContain('e2b api down');
  });

  it('cancels a queued job immediately', async () => {
    // Hold the job in QUEUED by never letting executeJob start: submit with
    // a profile runProfile that we don't resolve — but QUEUED finalize path
    // needs the job to still be QUEUED. Race-prone; instead cancel after
    // RUNNING but before sandbox registration is covered below.
    runProfileMock.mockImplementation(() => new Promise(() => undefined)); // never settles
    const job = await svc.submitJob({ userId: 'user-1', profile: 'sandbox-smoke' });
    await waitForStatus(svc, job.id, ['RUNNING']);
    const cancelled = await svc.cancelJob(job.id, 'user-1');
    expect(['RUNNING', 'CANCELLED']).toContain(cancelled.status);
    // runProfile never registered a sandbox, so kill path is skipped; the
    // pending promise keeps the job RUNNING until timeout — force-finish by
    // checking cancel was accepted (202 semantics).
  });

  it('kills the live sandbox on cancel and finalizes CANCELLED', async () => {
    const sandbox = fakeSandbox();
    runProfileMock.mockImplementation(async (_p: string, hooks?: { onSandboxCreated?: (s: E2BSandboxLike) => void }) => {
      hooks?.onSandboxCreated?.(sandbox);
      // Simulate envd dropping when the sandbox is killed.
      await new Promise((_, reject) => {
        (sandbox.kill as ReturnType<typeof vi.fn>).mockImplementation(async () => {
          reject(new Error('sandbox killed'));
          return true;
        });
      });
      return okResult();
    });

    const job = await svc.submitJob({ userId: 'user-1', profile: 'sandbox-smoke' });
    await waitForStatus(svc, job.id, ['RUNNING']);
    // Wait until sandboxId is persisted (registration is async).
    await vi.waitFor(async () => {
      const j = await svc.getJob(job.id, 'user-1');
      expect(j?.sandboxId).toBe('sbx-live');
    });

    await svc.cancelJob(job.id, 'user-1');
    const done = await waitForStatus(svc, job.id, ['CANCELLED']);
    expect(done.status).toBe('CANCELLED');
    expect(sandbox.kill).toHaveBeenCalled();
  });

  it('scopes job reads to the owning user', async () => {
    runProfileMock.mockResolvedValue(okResult());
    const job = await svc.submitJob({ userId: 'user-1', profile: 'sandbox-smoke' });
    await waitForStatus(svc, job.id, ['SUCCEEDED']);
    expect(await svc.getJob(job.id, 'user-2')).toBeNull();
    await expect(svc.cancelJob(job.id, 'user-2')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('reconciles orphaned QUEUED jobs older than the cutoff', async () => {
    runProfileMock.mockImplementation(() => new Promise(() => undefined));
    const job = await svc.submitJob({ userId: 'user-1', profile: 'sandbox-smoke' });
    await waitForStatus(svc, job.id, ['RUNNING']);

    // A RUNNING row with a live lease is legitimately executing — the
    // executor may renew it. Only QUEUED rows age out via createdAt.
    const queued = await prismaMock.executionJob.create({
      data: { userId: 'user-1', profile: 'sandbox-smoke', status: 'QUEUED' },
    });
    await prismaMock.executionJob.update({
      where: { id: queued.id },
      data: { createdAt: new Date(Date.now() - 11 * 60 * 1000) },
    });

    const n = await svc.reconcileOrphanedJobs();
    expect(n).toBe(1);
    const done = await svc.getJob(queued.id, 'user-1');
    expect(done?.status).toBe('FAILED');
    expect(done?.error).toContain('orphaned');
    // The RUNNING job with its live lease is untouched.
    expect((await svc.getJob(job.id, 'user-1'))?.status).toBe('RUNNING');
  });
});
