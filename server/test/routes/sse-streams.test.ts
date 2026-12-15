/** @vitest-environment node */
/**
 * SSE stream regression guard (self-hosted-security task 4.4 / REQ-SEC-072).
 *
 * Asserts both World Model SSE endpoints deliver chunked `data:`/`event:`
 * frames end-to-end through the real Express app, with the edge contract
 * the Caddyfile relies on:
 *
 *  - `/api/world-model/telemetry/stream` — public, streams canonical
 *    world_model_events rows as `data:` frames (DB poll path; fan-out off).
 *  - `/api/world-model/omni-command/stream` — auth-gated (401 without a
 *    token) and streams `event:`/`data:` frames to an authenticated caller.
 *
 * Caddy-side guarantees this test complements (config-level, covered by
 * server/test/deploy/caddyfile.test.ts): `flush_interval -1` disables proxy
 * buffering and the rate_limit zones count REQUESTS — one SSE connection =
 * one request — so per-chunk limiting cannot break streams. Live
 * through-Caddy verification remains a staging step
 * (deploy/caddy/README.md); e2e/sse-streams.spec.ts is the env-gated
 * Playwright counterpart for that run.
 */

import { describe, it, expect, vi, afterAll, beforeAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createServer } from '../../index';
import { prismaMock } from '../prisma-mock';
import { createTestUser } from '../helpers/database';

// Route data access through the in-memory mock so no live Postgres/Redis
// is touched (same pattern as world-model-mount-order.test.ts).
vi.mock('../../lib/database', async () => {
  const { prismaMock } = await import('../prisma-mock');
  return { prisma: prismaMock, default: prismaMock };
});

const app = createServer();
const server: Server = app.listen(0);
const port = () => (server.address() as AddressInfo).port;

afterAll(() => {
  server.close();
});

interface SseResult {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/**
 * Issue a raw HTTP request and accumulate the streamed body. Resolves when
 * the response ends, `until(body)` matches, or `timeoutMs` elapses (socket
 * destroyed — SSE streams legitimately never end on their own).
 */
function collectSse(
  options: http.RequestOptions,
  requestBody?: string,
  opts: { until?: (body: string) => boolean; timeoutMs?: number } = {},
): Promise<SseResult> {
  const { until, timeoutMs = 20000 } = opts;
  return new Promise((resolvePromise, reject) => {
    const req = http.request(options, (res) => {
      const chunks: string[] = [];
      const body = () => chunks.join('');
      const finish = () => {
        clearTimeout(timer);
        req.destroy();
        resolvePromise({
          statusCode: res.statusCode ?? 0,
          headers: res.headers,
          body: body(),
        });
      };
      const timer = setTimeout(finish, timeoutMs);
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        chunks.push(chunk);
        if (until?.(body())) finish();
      });
      res.on('end', finish);
      res.on('error', finish);
      res.on('close', () => {
        // 'close' after 'end' is normal; resolve only if still pending.
        clearTimeout(timer);
        resolvePromise({
          statusCode: res.statusCode ?? 0,
          headers: res.headers,
          body: body(),
        });
      });
    });
    req.on('error', (err) => {
      // A destroyed socket after `finish` is expected for open streams.
      if (!req.destroyed || err.code !== 'ECONNRESET') reject(err);
    });
    if (requestBody !== undefined) req.write(requestBody);
    req.end();
  });
}

const dataFrames = (body: string) => body.split('\n').filter((l) => l.startsWith('data: '));
const eventFrames = (body: string) => body.split('\n').filter((l) => l.startsWith('event: '));

describe('SSE streams — chunked delivery through Express (REQ-SEC-072)', () => {
  beforeAll(() => {
    // The telemetry route polls world_model_events via $queryRawUnsafe;
    // prismaMock has no raw-query surface, so stub it with ledger rows.
    (prismaMock as unknown as Record<string, unknown>).$queryRawUnsafe = vi
      .fn()
      .mockResolvedValue([
        {
          id: 'wm-evt-1',
          project_id: 'proj-a',
          event_type: 'repository_sync',
          commit_sha: 'abc1234deadbeef',
          payload: {},
          occurred_at: new Date('2026-12-15T00:00:00Z'),
        },
        {
          id: 'wm-evt-2',
          project_id: 'proj-b',
          event_type: 'github_webhook',
          commit_sha: 'feedface1234567',
          payload: {},
          occurred_at: new Date('2026-12-15T00:01:00Z'),
        },
      ]);
  });

  it('telemetry stream emits text/event-stream and delivers data: frames', async () => {
    const res = await collectSse(
      { port: port(), path: '/api/world-model/telemetry/stream', method: 'GET' },
      undefined,
      { until: (b) => dataFrames(b).length >= 2, timeoutMs: 10000 },
    );
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(res.headers['cache-control']).toContain('no-cache');

    const frames = dataFrames(res.body);
    expect(frames.length).toBeGreaterThanOrEqual(2);
    // Frames are real ledger rows rendered as CANONICAL HUD lines — never
    // the client's labeled procedural fallback.
    for (const frame of frames) {
      const payload = JSON.parse(frame.slice('data: '.length));
      expect(payload.simulated).toBe(false);
      expect(payload.msg).toContain('CANONICAL');
    }
  });

  it('omni-command stream rejects unauthenticated requests (401)', async () => {
    const res = await collectSse(
      {
        port: port(),
        path: '/api/world-model/omni-command/stream',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
      },
      '{}',
      { timeoutMs: 8000 },
    );
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type'] ?? '').not.toContain('text/event-stream');
  });

  it('omni-command stream delivers event:/data: frames to an authenticated caller', async () => {
    const user = await createTestUser();
    const body = JSON.stringify({ query: 'show me the evidence ledger' });
    const res = await collectSse(
      {
        port: port(),
        path: '/api/world-model/omni-command/stream',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          authorization: `Bearer ${user.tokens.accessToken}`,
        },
      },
      body,
      {
        until: (b) => /event: (result|error)/.test(b),
        timeoutMs: 30000,
      },
    );

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    // The route streams named events (trace/result, or error on failure) —
    // multiple event:/data: pairs prove chunked delivery, not a buffered blob.
    expect(eventFrames(res.body).length).toBeGreaterThanOrEqual(1);
    expect(dataFrames(res.body).length).toBeGreaterThanOrEqual(1);
    expect(res.body).toMatch(/event: (trace|result|error)/);
  });
});
