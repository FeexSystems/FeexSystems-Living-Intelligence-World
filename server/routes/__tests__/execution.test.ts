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

describe('/api/execution', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
