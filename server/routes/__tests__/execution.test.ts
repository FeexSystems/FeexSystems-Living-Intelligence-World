/** @vitest-environment node */
/**
 * Route-level tests for the E2B execution fabric endpoints.
 *
 * Design/audit: docs/architecture/E2B_EXECUTION_FABRIC.md
 *
 * The service is mocked, so nothing here touches the `e2b` SDK, the network or a
 * real sandbox. The auth mock is deliberately realistic (401 without a Bearer
 * token) — a mock that always called next() would make the unauthenticated cases
 * pass no matter what the router did.
 */
import request from 'supertest';
import { createServer } from '../../index';
import { e2bExecutionService, ExecutionRejectedError } from '../../lib/services/e2b-execution.service';

const app = createServer();

vi.mock('../../lib/middleware/auth.middleware', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../lib/middleware/auth.middleware')>();
  return {
    ...actual,
    authMiddleware: async (req: any, res: any, next: any) => {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({
          success: false,
          error: { code: 'MISSING_TOKEN', message: 'Access token is required' },
        });
        return;
      }
      req.user = {
        id: 'test-user-id',
        email: 'test@example.com',
        firstName: 'Test',
        lastName: 'User',
        role: 'USER',
      };
      next();
    },
  };
});

// Keep the real error class so the router's `instanceof ExecutionRejectedError`
// branch is what is actually exercised; only the singleton is stubbed.
vi.mock('../../lib/services/e2b-execution.service', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../lib/services/e2b-execution.service')>();
  return {
    ...actual,
    e2bExecutionService: {
      getStatus: vi.fn(),
      run: vi.fn(),
    },
  };
});

const service = e2bExecutionService as unknown as {
  getStatus: ReturnType<typeof vi.fn>;
  run: ReturnType<typeof vi.fn>;
};

const AUTH = { Authorization: 'Bearer test-token' };

const SUCCEEDED_RESULT = {
  taskId: 'task-1',
  profile: 'sandbox-inspect',
  status: 'succeeded' as const,
  sandboxId: 'sandbox-1',
  exitCode: 0,
  stdout: 'kernel: Linux 6.1.189 x86_64\nnode: v20.9.0\n',
  stderr: '',
  stdoutTruncated: false,
  stderrTruncated: false,
  durationMs: 988,
  startedAt: '2026-12-01T00:00:00.000Z',
  error: null,
};

describe('/api/execution', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('success path', () => {
    it('reports readiness on GET /health without creating a sandbox', async () => {
      service.getStatus.mockReturnValueOnce({
        enabled: true,
        configured: true,
        ready: true,
        reason: null,
        profiles: [
          { id: 'sandbox-inspect', description: 'Read-only toolchain inspection.' },
        ],
      });

      const res = await request(app).get('/api/execution/health').set(AUTH);

      expect(res.status).toBe(200);
      expect(res.body?.success).toBe(true);
      expect(res.body?.data?.ready).toBe(true);
      expect(res.body?.data?.reason).toBeNull();
      // Health is a diagnostic only: it must never reach the provider.
      expect(service.run).not.toHaveBeenCalled();
    });

    it('returns the execution result for an authenticated run', async () => {
      service.run.mockResolvedValueOnce(SUCCEEDED_RESULT);

      const res = await request(app)
        .post('/api/execution/run')
        .set(AUTH)
        .send({ profile: 'sandbox-inspect' });

      expect(res.status).toBe(200);
      expect(res.body?.success).toBe(true);
      expect(res.body?.data?.profile).toBe('sandbox-inspect');
      expect(res.body?.data?.status).toBe('succeeded');
      expect(res.body?.data?.exitCode).toBe(0);
      expect(res.body?.data?.stdoutTruncated).toBe(false);
      expect(service.run).toHaveBeenCalledWith(
        'sandbox-inspect',
        expect.objectContaining({ userId: 'test-user-id' }),
      );
    });
  });

  describe('unauthenticated', () => {
    it('rejects GET /health with 401 and never reports readiness', async () => {
      const res = await request(app).get('/api/execution/health');

      expect(res.status).toBe(401);
      expect(res.body?.success).toBe(false);
      expect(service.getStatus).not.toHaveBeenCalled();
    });

    it('rejects POST /run with 401 and never reaches the service', async () => {
      const res = await request(app)
        .post('/api/execution/run')
        .send({ profile: 'sandbox-inspect' });

      expect(res.status).toBe(401);
      expect(res.body?.success).toBe(false);
      // No run means no sandbox: authentication gates the provider entirely.
      expect(service.run).not.toHaveBeenCalled();
    });
  });

  describe('unknown profile', () => {
    it('maps the rejection to 400 without leaking a sandbox or command surface', async () => {
      service.run.mockRejectedValueOnce(
        new ExecutionRejectedError(
          'unknown_profile',
          'Unknown execution profile "rm-rf". Allowed profiles: sandbox-inspect.',
        ),
      );

      const res = await request(app)
        .post('/api/execution/run')
        .set(AUTH)
        .send({ profile: 'rm-rf' });

      expect(res.status).toBe(400);
      expect(res.body?.success).toBe(false);
      expect(res.body?.error?.code).toBe('unknown_profile');
      // The caller names a profile only; the service is called with an id, never a command.
      expect(service.run).toHaveBeenCalledWith('rm-rf', expect.objectContaining({ userId: 'test-user-id' }));
    });
  });

  describe('disabled', () => {
    it('maps the rejection to 503 when the feature flag is off', async () => {
      service.run.mockRejectedValueOnce(
        new ExecutionRejectedError(
          'disabled',
          'E2B execution is disabled (E2B_EXECUTION_ENABLED is not "true").',
        ),
      );

      const res = await request(app)
        .post('/api/execution/run')
        .set(AUTH)
        .send({ profile: 'sandbox-inspect' });

      expect(res.status).toBe(503);
      expect(res.body?.success).toBe(false);
      expect(res.body?.error?.code).toBe('disabled');
    });
  });
});
