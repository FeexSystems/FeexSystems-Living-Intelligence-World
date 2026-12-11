import Redis, { RedisOptions } from 'ioredis';

/**
 * Shared Bull-compatible Redis client factory (scale-resilience spec §5.3).
 *
 * Bull 4.x blocking commands (BRPOPLPUSH family) REQUIRE
 * `maxRetriesPerRequest: null` and `enableReadyCheck: false` — the shared
 * cache client in `server/lib/redis.ts` sets `maxRetriesPerRequest: 1`,
 * which breaks Bull workers across a Sentinel failover. Bull therefore gets
 * its own client factory here; the cache client keeps its own settings.
 *
 * Topology support:
 *   - Standalone URL/host (dev, docker-compose, single-node prod) — unchanged.
 *   - Redis Sentinel — `REDIS_SENTINEL_MASTER` + `REDIS_SENTINEL_SENTINELS`
 *     (comma-separated `host:port`). Bull does NOT support Redis Cluster
 *     (multi-key Lua ops cross hash slots), so Sentinel is the HA topology.
 *
 * Keyspace isolation (req. 32): Bull queue keys live on logical db0/db1 of
 * the HA instance set with `maxmemory-policy noeviction`; the cache uses a
 * separate db with `allkeys-lru`. Eviction can never drop acknowledged job
 * state. See `deploy/nomad/README.md` for the recorded decision.
 */

export interface RedisSentinelNode {
  host: string;
  port: number;
}

export interface RedisConnectionConfig {
  mode: 'sentinel' | 'standalone';
  /** Sentinel master name (e.g. "mymaster"). */
  name?: string;
  sentinels?: RedisSentinelNode[];
  /** Role for data connections; Bull always talks to the master. */
  role?: 'master' | 'slave' | 'sentinel';
  /** Standalone connection URL (redis://[:password@]host:port[/db]). */
  url?: string;
  host?: string;
  port?: number;
  password?: string;
  /** Auth for the sentinel processes themselves (requirepass on sentinel). */
  sentinelPassword?: string;
  db?: number;
}

function parseSentinelList(raw: string | undefined): RedisSentinelNode[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [host, portStr] = entry.split(':');
      const port = parseInt(portStr ?? '26379', 10);
      return { host: host ?? 'localhost', port: Number.isFinite(port) ? port : 26379 };
    });
}

/**
 * Resolve the Redis connection configuration from the environment.
 * Sentinel mode activates when REDIS_SENTINEL_MASTER is set; otherwise the
 * legacy standalone resolution applies (REDIS_URL wins, then
 * REDIS_HOST/REDIS_PORT/REDIS_PASSWORD, then localhost).
 */
export function resolveRedisConnectionConfig(db?: number): RedisConnectionConfig {
  const sentinelMaster = process.env.REDIS_SENTINEL_MASTER;
  const sentinels = parseSentinelList(process.env.REDIS_SENTINEL_SENTINELS);

  if (sentinelMaster && sentinels.length > 0) {
    return {
      mode: 'sentinel',
      name: sentinelMaster,
      sentinels,
      role: 'master',
      password: process.env.REDIS_PASSWORD || undefined,
      sentinelPassword: process.env.REDIS_SENTINEL_PASSWORD || undefined,
      db,
    };
  }

  const explicit = process.env.REDIS_URL;
  if (explicit) {
    return { mode: 'standalone', url: explicit, db };
  }

  const host = process.env.REDIS_HOST;
  if (host) {
    return {
      mode: 'standalone',
      host,
      port: parseInt(process.env.REDIS_PORT || '6379', 10),
      password: process.env.REDIS_PASSWORD || undefined,
      db,
    };
  }

  return { mode: 'standalone', url: 'redis://localhost:6379', db };
}

/** True when the deployment is configured for Redis Sentinel HA. */
export function isSentinelMode(): boolean {
  return Boolean(process.env.REDIS_SENTINEL_MASTER && process.env.REDIS_SENTINEL_SENTINELS);
}

function toIoredisOptions(cfg: RedisConnectionConfig): RedisOptions {
  const common: RedisOptions = {
    // Bull blocking commands require unlimited retries per request; the
    // command is re-issued against the promoted master by ioredis.
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    connectTimeout: 5000,
    commandTimeout: 10_000,
    // Bull workers must keep retrying through a failover window — unlike the
    // cache client, giving up after 2 attempts would strand the queue.
    retryStrategy: (times: number) => Math.min(times * 500, 10_000),
  };

  if (cfg.mode === 'sentinel') {
    return {
      ...common,
      sentinels: cfg.sentinels,
      name: cfg.name,
      role: cfg.role ?? 'master',
      ...(cfg.password ? { password: cfg.password } : {}),
      ...(cfg.sentinelPassword ? { sentinelPassword: cfg.sentinelPassword } : {}),
      ...(cfg.db !== undefined ? { db: cfg.db } : {}),
    } as RedisOptions;
  }

  if (cfg.url) {
    return { ...common, db: cfg.db } as RedisOptions;
  }

  return {
    ...common,
    host: cfg.host,
    port: cfg.port,
    ...(cfg.password ? { password: cfg.password } : {}),
    ...(cfg.db !== undefined ? { db: cfg.db } : {}),
  } as RedisOptions;
}

/**
 * Create a Bull-compatible ioredis client. `type` is Bull's client kind
 * ('client' | 'subscriber' | 'bclient'); all kinds share the same topology
 * config — Bull needs the master for writes and blocking reads by design.
 */
export function createBullRedisClient(db?: number): Redis {
  const cfg = resolveRedisConnectionConfig(db);
  if (cfg.mode === 'sentinel') {
    const client = new Redis(toIoredisOptions(cfg));
    client.on('error', () => {
      // Never log the raw error — it can embed credentials.
      console.warn('[bull-redis] Redis sentinel connection error (credentials redacted)');
    });
    return client;
  }
  if (cfg.url) {
    const client = new Redis(cfg.url, toIoredisOptions(cfg));
    client.on('error', () => {
      console.warn('[bull-redis] Redis connection error (credentials redacted)');
    });
    return client;
  }
  const client = new Redis(toIoredisOptions(cfg));
  client.on('error', () => {
    console.warn('[bull-redis] Redis connection error (credentials redacted)');
  });
  return client;
}

/**
 * Bull `createClient` option. Pass it as the `createClient` field of
 * `Bull.QueueOptions` (a top-level sibling of `redis`, per @types/bull) so
 * every Bull-internal connection (e2e client, subscriber, blocking client)
 * is built with the failover-safe options above.
 */
export function bullCreateClient(db?: number): (
  type: 'client' | 'subscriber' | 'bclient',
  redisOpts?: RedisOptions
) => Redis {
  return () => createBullRedisClient(db);
}
