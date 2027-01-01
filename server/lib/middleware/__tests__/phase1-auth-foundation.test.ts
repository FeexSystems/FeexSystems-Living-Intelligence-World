/** @vitest-environment node */
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import request from 'supertest';
import { optionalAuthenticate } from '../auth.middleware';
import { createServer } from '../../../index';

describe('Phase 1 auth foundation (A1.3)', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('optionalAuthenticate calls next() cleanly when Authorization header is missing or empty Bearer', async () => {
    for (const authHeader of [undefined, 'Bearer ', 'Bearer    ']) {
      const req = {
        headers: authHeader ? { authorization: authHeader } : {},
      } as unknown as Request;
      const status = vi.fn().mockReturnThis();
      const json = vi.fn().mockReturnThis();
      const res = { status, json } as unknown as Response;
      const next = vi.fn() as NextFunction;

      await optionalAuthenticate(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(status).not.toHaveBeenCalled();
      expect(json).not.toHaveBeenCalled();
      expect(req.user).toBeUndefined();
    }
  });

  it('createServer mounts cookie-parser and defaults dev CORS origin to http://localhost:8080', async () => {
    process.env.NODE_ENV = 'test';
    delete process.env.FRONTEND_URL;

    const app = createServer();
    const res = await request(app)
      .get('/health/live')
      .set('Origin', 'http://localhost:8080')
      .set('Cookie', 'feex_probe=1');

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:8080');
    expect(res.headers['access-control-allow-credentials']).toBe('true');

    const router = (app as unknown as { router?: { stack?: Array<{ name?: string }> }; _router?: { stack?: Array<{ name?: string }> } }).router
      ?? (app as unknown as { _router?: { stack?: Array<{ name?: string }> } })._router;
    const layerNames = (router?.stack ?? []).map((layer) => layer.name);
    expect(layerNames).toContain('cookieParser');
  });
});
