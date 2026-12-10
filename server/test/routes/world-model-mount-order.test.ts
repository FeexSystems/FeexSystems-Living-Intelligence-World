/** @vitest-environment node */
/**
 * World Model mount-order regression guard (audit C-01 / plan P0-2).
 *
 * The /api/world-model sub-routers (intelligence, omni-command, telemetry)
 * must be reachable through the full Express app — a mount-order regression
 * that shadowed them would surface here as the generic API 404
 * (API_ENDPOINT_NOT_FOUND) instead of the sub-router's own response.
 */

import { describe, it, expect, vi, afterAll } from 'vitest';
import request from 'supertest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createServer } from '../../index';

// Route data access through the in-memory mock (same pattern as
// integration-guard.test.ts) so no live Postgres/Redis is touched.
vi.mock('../../lib/database', async () => {
  const { prismaMock } = await import('../prisma-mock');
  return { prisma: prismaMock, default: prismaMock };
});

const app = createServer();
const server = app.listen(0);

afterAll(() => {
  server.close();
});

describe('World Model sub-router mount order', () => {
  it('reaches the intelligence router (401 from authMiddleware, not API 404)', async () => {
    const res = await request(app)
      .get('/api/world-model/intelligence/github:FeexSystems/demo')
      .expect(401);
    expect(JSON.stringify(res.body)).not.toContain('API_ENDPOINT_NOT_FOUND');
  });

  it('reaches the omni-command router (401 from authMiddleware, not API 404)', async () => {
    // Omni-Command requires auth (per-identity rate budget, self-hosted-security
    // spec) — a 401 from authMiddleware proves the sub-router was reached.
    const res = await request(app)
      .post('/api/world-model/omni-command')
      .send({})
      .expect(401);
    expect(JSON.stringify(res.body)).not.toContain('API_ENDPOINT_NOT_FOUND');
  });

  it('reaches the telemetry SSE router (200 text/event-stream, not API 404)', async () => {
    // SSE streams never end on their own — assert on response headers via a
    // raw request, then destroy the socket.
    const port = (server.address() as AddressInfo).port;
    await new Promise<void>((resolve, reject) => {
      const req = http.get(
        { port, path: '/api/world-model/telemetry/stream' },
        (res) => {
          try {
            expect(res.statusCode).toBe(200);
            expect(res.headers['content-type']).toContain('text/event-stream');
          } catch (err) {
            req.destroy();
            reject(err);
            return;
          }
          req.destroy();
          resolve();
        },
      );
      req.on('error', () => resolve()); // socket destroyed after assertions
      req.setTimeout(4000, () => {
        req.destroy();
        reject(new Error('telemetry stream did not respond'));
      });
    });
  });
});
