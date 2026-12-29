/** @vitest-environment node */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { createServer } from '../../index';
import type { E2BRunResult } from '../../lib/services/e2b-execution.service';

const mocks = vi.hoisted(() => ({
  runProfile: vi.fn(),
  getConfigStatus: vi.fn(() => ({ configured: true, profiles: ['sandbox-smoke'] })),
  submitJob: vi.fn(),
  getJob: vi.fn(),
  listJobs: vi.fn(),
  cancelJob: vi.fn(),
}));
const { runProfile, getConfigStatus, submitJob, getJob, listJobs, cancelJob } = mocks;

vi.mock('../../lib/middleware/auth.middleware', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/middleware/auth.middleware')>();
  return {
    ...actual,
    // Pass through only when a Bearer token is present so unauthenticated
    // requests still exercise the 401 path.
    authMiddleware: (req: any, res: any, next: any) => {
      if (!req.headers.authorization?.startsWith('Bearer ')) {
        return res.status(401).json({ success: false, error: 'unauthorized' });
      }
      req.user = { id: 'test-user-id', email: 't@example.com', role: 'USER' };
      return next();
    },
  };
});

vi.mock('../../lib/services/e2b-execution.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/services/e2b-execution.service')>();
  return {
    ...actual,
    e2bExecutionService: {
      runProfile: mocks.runProfile,
      getConfigStatus: mocks.getConfigStatus,
    },
  };
});

vi.mock('../../lib/services/e2b-job.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/services/e2b-job.service')>();
  return {
    ...actual,
    e2bJobService: {
      submitJob: mocks.submitJob,
      getJob: mocks.getJob,
      listJobs: mocks.listJobs,
      cancelJob: mocks.cancelJob,
    },
  };
});

const app = createServer();
const AUTH = { Authorization: 'Bearer test-token' };

function okResult(overrides: Partial<E2BRunResult> = {}): E2BRunResult {
  return {
    status: 'succeeded',
    profile: 'sandbox-smoke',
    taskId: 'task-1',
    sandboxId: 'sbx-1',
    exitCode: 0,
    stdout: 'Linux',
    stderr: '',
    truncated: false,
    durationMs: 1234,
    ...overrides,
  };
}

describe('/api/e2b', () => {
  beforeEach(() => {
    runProfile.mockReset();
    getConfigStatus.mockReturnValue({ configured: true, profiles: ['sandbox-smoke'] });
  });

  it('rejects unauthenticated requests', async () => {
    await request(app).post('/api/e2b/run').send({ profile: 'sandbox-smoke' }).expect(401);
    await request(app).get('/api/e2b/health').expect(401);
  });

  it('health reports config without touching the sandbox factory', async () => {
    const res = await request(app).get('/api/e2b/health').set(AUTH).expect(200);
    expect(res.body.data).toMatchObject({ configured: true, profiles: ['sandbox-smoke'] });
    expect(runProfile).not.toHaveBeenCalled();
  });

  it('rejects unknown profiles before execution', async () => {
    const res = await request(app)
      .post('/api/e2b/run')
      .set(AUTH)
      .send({ profile: 'curl-evil.sh' })
      .expect(400);
    expect(res.body.error.details.allowed).toContain('sandbox-smoke');
    expect(runProfile).not.toHaveBeenCalled();
  });

  it('rejects malformed bodies', async () => {
    await request(app).post('/api/e2b/run').set(AUTH).send({}).expect(400);
    await request(app).post('/api/e2b/run').set(AUTH).send({ profile: 'sandbox-smoke', cmd: 'id' }).expect(400);
    expect(runProfile).not.toHaveBeenCalled();
  });

  it('returns the normalized result on success', async () => {
    runProfile.mockResolvedValue(okResult());
    const res = await request(app)
      .post('/api/e2b/run')
      .set(AUTH)
      .send({ profile: 'sandbox-smoke' })
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('succeeded');
    expect(res.body.data.sandboxId).toBe('sbx-1');
    expect(runProfile).toHaveBeenCalledWith('sandbox-smoke', { params: {} });
  });

  it('returns 200 with status=failed for non-zero exits', async () => {
    runProfile.mockResolvedValue(okResult({ status: 'failed', exitCode: 1 }));
    const res = await request(app)
      .post('/api/e2b/run')
      .set(AUTH)
      .send({ profile: 'sandbox-smoke' })
      .expect(200);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('E2B_RUN_FAILED');
    expect(res.body.error.details.result.status).toBe('failed');
  });

  it('maps provider_error to 502', async () => {
    runProfile.mockResolvedValue(okResult({ status: 'provider_error', error: 'e2b down' }));
    const res = await request(app)
      .post('/api/e2b/run')
      .set(AUTH)
      .send({ profile: 'sandbox-smoke' })
      .expect(502);
    expect(res.body.error.code).toBe('E2B_RUN_PROVIDER_ERROR');
    expect(res.body.error.details.result.status).toBe('provider_error');
  });

  it('returns 503 when E2B_API_KEY is missing', async () => {
    const { E2BNotConfiguredError } = await import('../../lib/services/e2b-execution.service');
    runProfile.mockRejectedValue(new E2BNotConfiguredError());
    await request(app)
      .post('/api/e2b/run')
      .set(AUTH)
      .send({ profile: 'sandbox-smoke' })
      .expect(503);
  });

  // ── Phase 3: parameterized repo profiles ──────────────────────────────

  const REPO_PARAMS = {
    repo: 'FeexSystems/FeexSystems-Living-Intelligence-World',
    ref: 'a'.repeat(40),
  };

  it('passes validated repo params through to the adapter', async () => {
    runProfile.mockResolvedValue(okResult({ profile: 'repo-read' }));
    const res = await request(app)
      .post('/api/e2b/run')
      .set(AUTH)
      .send({ profile: 'repo-read', params: REPO_PARAMS })
      .expect(200);
    expect(res.body.data.status).toBe('succeeded');
    expect(runProfile).toHaveBeenCalledWith('repo-read', { params: REPO_PARAMS });
  });

  it('rejects invalid repo params before execution', async () => {
    for (const params of [
      {},
      { repo: 'bad', ref: REPO_PARAMS.ref },
      { repo: REPO_PARAMS.repo, ref: 'main' },
      { repo: REPO_PARAMS.repo, ref: REPO_PARAMS.ref, cmd: 'id' },
    ]) {
      await request(app)
        .post('/api/e2b/run')
        .set(AUTH)
        .send({ profile: 'repo-read', params })
        .expect(400);
    }
    expect(runProfile).not.toHaveBeenCalled();
  });
});

describe('/api/e2b/jobs', () => {
  const jobRow = {
    id: 'job-1',
    profile: 'sandbox-smoke',
    status: 'QUEUED',
    attempt: 1,
    sandboxId: null,
    exitCode: null,
    stdout: null,
    stderr: null,
    truncated: false,
    outputDigest: null,
    error: null,
    durationMs: null,
    createdAt: new Date('2026-12-03T00:00:00Z'),
    startedAt: null,
    finishedAt: null,
  };

  beforeEach(() => {
    submitJob.mockReset();
    getJob.mockReset();
    listJobs.mockReset();
    cancelJob.mockReset();
  });

  it('rejects unauthenticated requests', async () => {
    await request(app).post('/api/e2b/jobs').send({ profile: 'sandbox-smoke' }).expect(401);
    await request(app).get('/api/e2b/jobs').expect(401);
  });

  it('submits a job and returns 202', async () => {
    submitJob.mockResolvedValue(jobRow);
    const res = await request(app)
      .post('/api/e2b/jobs')
      .set(AUTH)
      .send({ profile: 'sandbox-smoke', idempotencyKey: 'k-1' })
      .expect(202);
    expect(res.body.data.job.id).toBe('job-1');
    expect(submitJob).toHaveBeenCalledWith({
      userId: 'test-user-id',
      profile: 'sandbox-smoke',
      idempotencyKey: 'k-1',
    });
  });

  it('rejects malformed bodies', async () => {
    await request(app).post('/api/e2b/jobs').set(AUTH).send({}).expect(400);
    await request(app)
      .post('/api/e2b/jobs')
      .set(AUTH)
      .send({ profile: 'sandbox-smoke', extra: true })
      .expect(400);
    expect(submitJob).not.toHaveBeenCalled();
  });

  it('maps E2BJobError codes to HTTP statuses', async () => {
    const { E2BJobError } = await import('../../lib/services/e2b-job.service');
    submitJob.mockRejectedValueOnce(new E2BJobError('unknown profile', 'UNKNOWN_PROFILE'));
    await request(app).post('/api/e2b/jobs').set(AUTH).send({ profile: 'x' }).expect(400);

    submitJob.mockRejectedValueOnce(new E2BJobError('busy', 'CONCURRENCY_LIMIT'));
    const res = await request(app).post('/api/e2b/jobs').set(AUTH).send({ profile: 'x' }).expect(409);
    expect(res.body.error.code).toBe('CONCURRENCY_LIMIT');
  });

  it('lists jobs for the authenticated user', async () => {
    listJobs.mockResolvedValue([jobRow]);
    const res = await request(app).get('/api/e2b/jobs?limit=10').set(AUTH).expect(200);
    expect(res.body.data.jobs).toHaveLength(1);
    expect(listJobs).toHaveBeenCalledWith('test-user-id', 10);
  });

  it('returns a job by id, 404 when absent', async () => {
    getJob.mockResolvedValueOnce(jobRow);
    const res = await request(app).get('/api/e2b/jobs/job-1').set(AUTH).expect(200);
    expect(res.body.data.job.id).toBe('job-1');
    expect(getJob).toHaveBeenCalledWith('job-1', 'test-user-id');

    getJob.mockResolvedValueOnce(null);
    await request(app).get('/api/e2b/jobs/missing').set(AUTH).expect(404);
  });

  it('cancels a job and maps terminal-state conflicts', async () => {
    cancelJob.mockResolvedValueOnce({ ...jobRow, status: 'CANCELLED' });
    const res = await request(app).post('/api/e2b/jobs/job-1/cancel').set(AUTH).expect(200);
    expect(res.body.data.job.status).toBe('CANCELLED');
    expect(cancelJob).toHaveBeenCalledWith('job-1', 'test-user-id');

    const { E2BJobError } = await import('../../lib/services/e2b-job.service');
    cancelJob.mockRejectedValueOnce(new E2BJobError('job already succeeded', 'ALREADY_TERMINAL'));
    await request(app).post('/api/e2b/jobs/job-1/cancel').set(AUTH).expect(409);
  });
});
