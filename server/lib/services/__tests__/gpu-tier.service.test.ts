import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * GPU tier warming-state tests (scale-resilience task 3.8, req. 10–11).
 * Mocks the shared Redis client and global fetch — no infra needed.
 */

const redisMock = {
  llen: vi.fn(async () => 0),
  zcard: vi.fn(async () => 0),
  get: vi.fn(async () => null as string | null),
};

vi.mock('../../redis', () => ({
  getRedisClient: () => redisMock,
}));

import {
  getGpuTierState,
  isGpuTierWarming,
  GpuTierWarmingError,
  GPU_TIER_WARMING_CODE,
  resetGpuTierCache,
} from '../gpu-tier.service';

const ORIGINAL_ENV = { ...process.env };

function mockEndpoint(reachable: boolean) {
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (!reachable) throw new Error('connection refused');
    return { ok: true, status: 200 } as Response;
  }));
}

describe('gpu-tier.service', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.GPUSTACK_BASE_URL = 'http://gpustack.test';
    delete process.env.GPUSTACK_API_KEY;
    redisMock.llen.mockReset().mockResolvedValue(0);
    redisMock.zcard.mockReset().mockResolvedValue(0);
    redisMock.get.mockReset().mockResolvedValue(null);
    resetGpuTierCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.unstubAllGlobals();
    resetGpuTierCache();
  });

  it('reports unknown when GPUSTACK_BASE_URL is unset', async () => {
    delete process.env.GPUSTACK_BASE_URL;
    expect(await getGpuTierState()).toBe('unknown');
    expect(await isGpuTierWarming()).toBe(false);
  });

  it('reports healthy when the endpoint answers', async () => {
    mockEndpoint(true);
    expect(await getGpuTierState()).toBe('healthy');
  });

  it('reports warming when endpoint is down AND Bull depth > 0', async () => {
    mockEndpoint(false);
    redisMock.llen.mockResolvedValue(3);
    redisMock.zcard.mockResolvedValue(1);
    expect(await getGpuTierState()).toBe('warming');
    expect(await isGpuTierWarming()).toBe(true);
  });

  it('reports scaled_to_zero when endpoint down, queue empty, scaler count=0', async () => {
    mockEndpoint(false);
    redisMock.get.mockResolvedValue(JSON.stringify({ count: 0 }));
    expect(await getGpuTierState()).toBe('scaled_to_zero');
    expect(await isGpuTierWarming()).toBe(false);
  });

  it('reports unreachable when endpoint down with no demand signal', async () => {
    mockEndpoint(false);
    expect(await getGpuTierState()).toBe('unreachable');
  });

  it('warming is distinct from provider-down (circuit breaker unaffected)', async () => {
    mockEndpoint(false);
    redisMock.llen.mockResolvedValue(5);
    const state = await getGpuTierState();
    expect(state).toBe('warming');
    expect(state).not.toBe('unreachable');
  });

  it('GpuTierWarmingError carries the 503/Retry-After/code contract', () => {
    const err = new GpuTierWarmingError();
    expect(err.status).toBe(503);
    expect(err.retryAfterSeconds).toBe(15);
    expect(err.code).toBe(GPU_TIER_WARMING_CODE);
    expect(err.name).toBe('GpuTierWarmingError');
  });
});
