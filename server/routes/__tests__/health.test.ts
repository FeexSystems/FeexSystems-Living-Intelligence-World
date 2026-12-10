import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Request, Response } from 'express';

/**
 * /health/ready dependency-degradation tests (scale-resilience §7,
 * tasks 5.1–5.5). All dependency probes are mocked — no infra needed.
 */

const dbHealth = vi.fn();
const pgRepl = vi.fn();
const redisHealth = vi.fn();
const redisMode = vi.fn(() => 'standalone' as const);
const gpuState = vi.fn();
const scalerCount = vi.fn(async () => null as number | null);
const fanoutStatus = vi.fn(() => 'off' as const);
const fanoutEnabled = vi.fn(() => false);

vi.mock('../../lib/database', () => ({
  checkDatabaseHealth: () => dbHealth(),
  getPostgresReplicationInfo: () => pgRepl(),
}));
vi.mock('../../lib/redis', () => ({
  checkRedisHealth: () => redisHealth(),
  getRedisMode: () => redisMode(),
  getRateLimitStoreState: () => ({ store: 'redis', degraded: false }),
}));
vi.mock('../../lib/services/gpu-tier.service', () => ({
  getGpuTierState: () => gpuState(),
  getLastScalerReplicaCount: () => scalerCount(),
}));
vi.mock('../../lib/world-model/world-model-event-bus', () => ({
  getFanoutStatus: () => fanoutStatus(),
  isFanoutEnabled: () => fanoutEnabled(),
}));
vi.mock('../../sandbox/egress-firewall', () => ({
  probeEgressFirewall: vi.fn(),
}));

import { handleReadinessCheck, resetReadinessStateForTests } from '../health';

function mockRes() {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) { res.statusCode = code; return res; },
    json(payload: unknown) { res.body = payload; return res; },
  };
  return res as unknown as Response & { statusCode: number; body: any };
}

const ok = { status: 'healthy', timestamp: new Date().toISOString() };
const bad = { status: 'unhealthy', error: 'down', timestamp: new Date().toISOString() };

describe('/health/ready', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetReadinessStateForTests();
    dbHealth.mockResolvedValue(ok);
    pgRepl.mockResolvedValue({ role: 'primary', replicaLagSeconds: null });
    redisHealth.mockResolvedValue(ok);
    redisMode.mockReturnValue('standalone');
    gpuState.mockResolvedValue('healthy');
    scalerCount.mockResolvedValue(null);
    fanoutStatus.mockReturnValue('off');
    fanoutEnabled.mockReturnValue(false);
  });

  it('returns ready/200 when all dependencies healthy', async () => {
    const res = mockRes();
    await handleReadinessCheck({ query: {} } as Request, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('ready');
    expect(res.body.dependencies.postgres.role).toBe('primary');
    expect(res.body.dependencies.redis.mode).toBe('standalone');
    expect(res.body.dependencies.gpustack.state).toBe('healthy');
  });

  it('postgres down → not_ready/503', async () => {
    dbHealth.mockResolvedValue(bad);
    pgRepl.mockResolvedValue(null);
    const res = mockRes();
    await handleReadinessCheck({ query: {} } as Request, res);
    expect(res.statusCode).toBe(503);
    expect(res.body.status).toBe('not_ready');
    expect(res.body.dependencies.postgres.status).toBe('unhealthy');
  });

  it('replica-only postgres → degraded (no writable path)', async () => {
    pgRepl.mockResolvedValue({ role: 'replica', replicaLagSeconds: 3 });
    const res = mockRes();
    await handleReadinessCheck({ query: {} } as Request, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('degraded');
    expect(res.body.dependencies.postgres.replica_lag_seconds).toBe(3);
  });

  it('redis down <10s in sentinel mode → degraded + failover flag (req. 38)', async () => {
    redisHealth.mockResolvedValue(bad);
    redisMode.mockReturnValue('sentinel');
    const res = mockRes();
    await handleReadinessCheck({ query: {} } as Request, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('degraded');
    expect(res.body.dependencies.redis.failover).toBe(true);
    expect(res.body.dependencies.redis.status).toBe('degraded');
  });

  it('redis down >10s → not_ready/503', async () => {
    redisHealth.mockResolvedValue(bad);
    redisMode.mockReturnValue('standalone');
    const res1 = mockRes();
    await handleReadinessCheck({ query: {} } as Request, res1);
    expect(res1.body.dependencies.redis.status).toBe('degraded');
    // Simulate elapsed failover window.
    const realNow = Date.now;
    vi.spyOn(Date, 'now').mockReturnValue(realNow() + 11_000);
    const res2 = mockRes();
    await handleReadinessCheck({ query: {} } as Request, res2);
    vi.restoreAllMocks();
    expect(res2.statusCode).toBe(503);
    expect(res2.body.status).toBe('not_ready');
    expect(res2.body.dependencies.redis.status).toBe('unhealthy');
  });

  it('gpustack warming/scaled_to_zero → degraded-but-ready (req. 14)', async () => {
    gpuState.mockResolvedValue('warming');
    scalerCount.mockResolvedValue(1);
    const res = mockRes();
    await handleReadinessCheck({ query: {} } as Request, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('degraded');
    expect(res.body.dependencies.gpustack.state).toBe('warming');
    expect(res.body.dependencies.gpustack.replicas).toBe(1);
  });

  it('telemetry_fanout reflects pubsub/poll_only/down (req. 45, 49)', async () => {
    fanoutEnabled.mockReturnValue(true);
    fanoutStatus.mockReturnValue('pubsub');
    let res = mockRes();
    await handleReadinessCheck({ query: {} } as Request, res);
    expect(res.body.dependencies.telemetry_fanout.status).toBe('pubsub');
    expect(res.body.status).toBe('ready');

    fanoutStatus.mockReturnValue('poll_only');
    res = mockRes();
    await handleReadinessCheck({ query: {} } as Request, res);
    expect(res.body.dependencies.telemetry_fanout.status).toBe('poll_only');
    expect(res.body.status).toBe('degraded');

    fanoutStatus.mockReturnValue('poll_only');
    redisHealth.mockResolvedValue(bad);
    res = mockRes();
    await handleReadinessCheck({ query: {} } as Request, res);
    expect(res.body.dependencies.telemetry_fanout.status).toBe('down');
  });

  it('?strict=1 returns 503 on degraded', async () => {
    gpuState.mockResolvedValue('scaled_to_zero');
    scalerCount.mockResolvedValue(0);
    const res = mockRes();
    await handleReadinessCheck({ query: { strict: '1' } } as unknown as Request, res);
    expect(res.statusCode).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.strict).toBe(true);
  });
});
