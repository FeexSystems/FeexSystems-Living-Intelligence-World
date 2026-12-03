/** @vitest-environment node */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { createServer } from '../../index';
import type { E2BRunResult } from '../../lib/services/e2b-execution.service';

const mocks = vi.hoisted(() => ({
  runProfile: vi.fn(),
  getConfigStatus: vi.fn(() => ({ configured: true, profiles: ['sandbox-smoke'] })),
}));
const { runProfile, getConfigStatus } = mocks;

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
    expect(res.body).toMatchObject({ configured: true, profiles: ['sandbox-smoke'] });
    expect(runProfile).not.toHaveBeenCalled();
  });

  it('rejects unknown profiles before execution', async () => {
    const res = await request(app)
      .post('/api/e2b/run')
      .set(AUTH)
      .send({ profile: 'curl-evil.sh' })
      .expect(400);
    expect(res.body.allowed).toContain('sandbox-smoke');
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
    expect(res.body.status).toBe('succeeded');
    expect(res.body.sandboxId).toBe('sbx-1');
    expect(runProfile).toHaveBeenCalledWith('sandbox-smoke');
  });

  it('returns 200 with status=failed for non-zero exits', async () => {
    runProfile.mockResolvedValue(okResult({ status: 'failed', exitCode: 1 }));
    const res = await request(app)
      .post('/api/e2b/run')
      .set(AUTH)
      .send({ profile: 'sandbox-smoke' })
      .expect(200);
    expect(res.body.status).toBe('failed');
    expect(res.body.success).toBe(false);
  });

  it('maps provider_error to 502', async () => {
    runProfile.mockResolvedValue(okResult({ status: 'provider_error', error: 'e2b down' }));
    const res = await request(app)
      .post('/api/e2b/run')
      .set(AUTH)
      .send({ profile: 'sandbox-smoke' })
      .expect(502);
    expect(res.body.status).toBe('provider_error');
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
});
