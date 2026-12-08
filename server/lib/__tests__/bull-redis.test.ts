import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * Unit tests for the Bull Redis client factory (scale-resilience tasks 1.1/1.2).
 * ioredis is mocked so no real connection is attempted; we assert the
 * constructor arguments for standalone and Sentinel modes.
 */

const redisCtorCalls: Array<{ arg1: unknown; arg2: unknown }> = [];

vi.mock('ioredis', () => {
  class FakeRedis {
    opts: unknown;
    constructor(arg1?: unknown, arg2?: unknown) {
      this.opts = arg2 ?? arg1;
      redisCtorCalls.push({ arg1, arg2 });
    }
    on() { return this; }
    // Bull-compatible surface used at construction time only.
  }
  return { default: FakeRedis };
});

import {
  resolveRedisConnectionConfig,
  isSentinelMode,
  createBullRedisClient,
  bullCreateClient,
} from '../bull-redis';

const ORIGINAL_ENV = { ...process.env };

function clearRedisEnv() {
  delete process.env.REDIS_URL;
  delete process.env.REDIS_HOST;
  delete process.env.REDIS_PORT;
  delete process.env.REDIS_PASSWORD;
  delete process.env.REDIS_DB;
  delete process.env.REDIS_SENTINEL_MASTER;
  delete process.env.REDIS_SENTINEL_SENTINELS;
  delete process.env.REDIS_SENTINEL_PASSWORD;
}

describe('bull-redis connection config', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    clearRedisEnv();
    redisCtorCalls.length = 0;
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('resolves standalone mode from REDIS_URL', () => {
    process.env.REDIS_URL = 'redis://:secret@cache.example:6379';
    const cfg = resolveRedisConnectionConfig();
    expect(cfg.mode).toBe('standalone');
    expect(cfg.url).toBe('redis://:secret@cache.example:6379');
    expect(isSentinelMode()).toBe(false);
  });

  it('resolves standalone mode from REDIS_HOST parts', () => {
    process.env.REDIS_HOST = 'redis.internal';
    process.env.REDIS_PORT = '6380';
    process.env.REDIS_PASSWORD = 'pw';
    const cfg = resolveRedisConnectionConfig(1);
    expect(cfg.mode).toBe('standalone');
    expect(cfg.host).toBe('redis.internal');
    expect(cfg.port).toBe(6380);
    expect(cfg.password).toBe('pw');
    expect(cfg.db).toBe(1);
  });

  it('resolves sentinel mode from REDIS_SENTINEL_* env vars', () => {
    process.env.REDIS_SENTINEL_MASTER = 'mymaster';
    process.env.REDIS_SENTINEL_SENTINELS = 's1:26379, s2:26379 ,s3:26379';
    process.env.REDIS_PASSWORD = 'data-pw';
    process.env.REDIS_SENTINEL_PASSWORD = 'sentinel-pw';
    const cfg = resolveRedisConnectionConfig(0);
    expect(cfg.mode).toBe('sentinel');
    expect(cfg.name).toBe('mymaster');
    expect(cfg.sentinels).toEqual([
      { host: 's1', port: 26379 },
      { host: 's2', port: 26379 },
      { host: 's3', port: 26379 },
    ]);
    expect(cfg.role).toBe('master');
    expect(cfg.password).toBe('data-pw');
    expect(cfg.sentinelPassword).toBe('sentinel-pw');
    expect(isSentinelMode()).toBe(true);
  });

  it('falls back to standalone when sentinel env is incomplete', () => {
    process.env.REDIS_SENTINEL_MASTER = 'mymaster';
    // no REDIS_SENTINEL_SENTINELS → standalone path
    const cfg = resolveRedisConnectionConfig();
    expect(cfg.mode).toBe('standalone');
  });

  it('createBullRedisClient builds a sentinel client with Bull-safe options', () => {
    process.env.REDIS_SENTINEL_MASTER = 'mymaster';
    process.env.REDIS_SENTINEL_SENTINELS = 's1:26379,s2:26379,s3:26379';
    process.env.REDIS_PASSWORD = 'pw';

    createBullRedisClient(0);
    expect(redisCtorCalls).toHaveLength(1);
    const opts = redisCtorCalls[0]!.arg1 as Record<string, unknown>;
    expect(opts.sentinels).toEqual([
      { host: 's1', port: 26379 },
      { host: 's2', port: 26379 },
      { host: 's3', port: 26379 },
    ]);
    expect(opts.name).toBe('mymaster');
    expect(opts.role).toBe('master');
    expect(opts.password).toBe('pw');
    expect(opts.db).toBe(0);
    // Bull blocking commands REQUIRE these:
    expect(opts.maxRetriesPerRequest).toBeNull();
    expect(opts.enableReadyCheck).toBe(false);
  });

  it('createBullRedisClient builds a standalone client from REDIS_URL', () => {
    process.env.REDIS_URL = 'redis://localhost:6379';
    createBullRedisClient(1);
    expect(redisCtorCalls).toHaveLength(1);
    const [url, opts] = [redisCtorCalls[0]!.arg1, redisCtorCalls[0]!.arg2] as [string, Record<string, unknown>];
    expect(url).toBe('redis://localhost:6379');
    expect(opts.db).toBe(1);
    expect(opts.maxRetriesPerRequest).toBeNull();
    expect(opts.enableReadyCheck).toBe(false);
  });

  it('bullCreateClient returns a factory Bull can call for each client kind', () => {
    process.env.REDIS_URL = 'redis://localhost:6379';
    const factory = bullCreateClient(0);
    const client = factory('client');
    expect(client).toBeDefined();
    // One constructor call per invocation — Bull creates client/subscriber/bclient.
    factory('subscriber');
    factory('bclient');
    expect(redisCtorCalls).toHaveLength(3);
  });
});
