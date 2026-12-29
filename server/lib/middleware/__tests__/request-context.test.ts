import type { Request, Response } from 'express';
import { requestContext } from '../request-context';
import { sendOk } from '../../api-response';

function createMockReqRes(headers: Record<string, string> = {}) {
  const req = { headers } as unknown as Request;
  const res = {
    locals: {} as Record<string, unknown>,
    setHeader: vi.fn(),
  } as unknown as Response & { locals: Record<string, unknown> };
  return { req, res };
}

describe('requestContext → envelope meta.requestId', () => {
  it('sets req.id so sendOk populates meta.requestId', () => {
    const { req, res } = createMockReqRes();
    const next = vi.fn(() => {
      // Simulate a route handler emitting through the envelope helpers.
      const r = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
      } as unknown as Response;
      sendOk(req, r, { ok: true });
      const body = (r.json as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(body.success).toBe(true);
      expect(body.meta.requestId).toBe(res.locals['requestId']);
      expect(body.meta.requestId).toMatch(/^req_/);
    });

    requestContext(req, res, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it('preserves an inbound X-Request-Id end-to-end', () => {
    const { req, res } = createMockReqRes({ 'x-request-id': 'trace-abc-123' });
    requestContext(req, res, () => {
      const r = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
      } as unknown as Response;
      sendOk(req, r, { ok: true });
      const body = (r.json as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(body.meta.requestId).toBe('trace-abc-123');
    });
    expect(res.setHeader).toHaveBeenCalledWith('X-Request-Id', 'trace-abc-123');
  });
});
