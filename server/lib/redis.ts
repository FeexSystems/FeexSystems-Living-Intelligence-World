import Redis, { RedisOptions } from 'ioredis';
import { logger } from './logging';
import { resolveRedisConnectionConfig } from './bull-redis';

let redis: Redis | null = null;

/**
 * Rate-limit store health, surfaced on /health/capabilities (REQ-SEC-066).
 * `degraded` flips true when checkRateLimit falls back to the in-memory
 * fixed-window path; it never flips back within a process lifetime — a
 * Redis outage is treated as sticky-degraded for observability.
 */
export interface RateLimitStoreState {
  store: 'redis' | 'memory-fallback';
  degraded: boolean;
  lastDegradedAt?: string;
}

let rateLimitStoreState: RateLimitStoreState = { store: 'redis', degraded: false };
let lastDegradedEventAt = 0;
const DEGRADED_EVENT_THROTTLE_MS = 60_000;

export function getRateLimitStoreState(): RateLimitStoreState {
  return { ...rateLimitStoreState };
}

/** Test hook: reset degraded-store observability state. */
export function resetRateLimitStoreState(): void {
  rateLimitStoreState = { store: 'redis', degraded: false };
  lastDegradedEventAt = 0;
}

function markRateLimitStoreDegraded(): void {
  const now = Date.now();
  rateLimitStoreState = {
    store: 'memory-fallback',
    degraded: true,
    lastDegradedAt: new Date(now).toISOString(),
  };

  // Throttled security event: at most one ratelimit.store.degraded per
  // minute per process so a Redis outage doesn't flood the event stream.
  if (now - lastDegradedEventAt >= DEGRADED_EVENT_THROTTLE_MS) {
    lastDegradedEventAt = now;
    void import('./security/security-events')
      .then(({ emitSecurityEvent }) => {
        emitSecurityEvent({
          type: 'ratelimit.store.degraded',
          resource: 'rate-limit-store',
          detail: { fallback: 'in-memory-fixed-window' },
        });
      })
      .catch(() => undefined);
  }
}

/**
 * Resolve the Redis connection URL.
 *
 * REQ-SEC-043: production injects REDIS_HOST + REDIS_PASSWORD (from
 * `nomadVar "feex/core/env"`) and NO REDIS_URL, so the localhost default
 * can never silently apply. An explicit REDIS_URL always wins (local dev,
 * tests, credentialed `redis://:pass@host` URLs).
 */
function resolveRedisUrl(): string {
  const explicit = process.env['REDIS_URL'];
  if (explicit) return explicit;

  const host = process.env['REDIS_HOST'];
  if (host) {
    const port = process.env['REDIS_PORT'] || '6379';
    const password = process.env['REDIS_PASSWORD'];
    const auth = password ? `:${encodeURIComponent(password)}@` : '';
    return `redis://${auth}${host}:${port}`;
  }

  return 'redis://localhost:6379';
}

function attachRedisLogging(client: Redis): Redis {
  client.on('connect', () => {
    logger.info('✅ Redis connected successfully');
  });

  client.on('error', () => {
    // NEVER log the raw error object — ioredis errors embed the full REDIS_URL
    // (including credentials). Cloud Logging captures the message only.
    logger.error('Redis connection error (credentials redacted)');
  });

  client.on('close', () => {
    logger.info('🔌 Redis connection closed');
  });
  return client;
}

/**
 * Redis connection mode for /health/ready reporting (scale-resilience §5.4).
 * 'sentinel' when REDIS_SENTINEL_MASTER + REDIS_SENTINEL_SENTINELS are set.
 */
export function getRedisMode(): 'sentinel' | 'standalone' {
  return resolveRedisConnectionConfig().mode;
}

export function createRedisClient(): Redis {
  if (redis) {
    return redis;
  }

  const cfg = resolveRedisConnectionConfig();

  if (cfg.mode === 'sentinel') {
    // HA topology (scale-resilience §5.2): discover the current master through
    // Sentinel. maxRetriesPerRequest stays 1 — this is the cache/session
    // client, not a Bull blocking client (Bull uses bull-redis.ts).
    redis = attachRedisLogging(new Redis({
      sentinels: cfg.sentinels,
      name: cfg.name,
      role: 'master',
      ...(cfg.password ? { password: cfg.password } : {}),
      ...(cfg.sentinelPassword ? { sentinelPassword: cfg.sentinelPassword } : {}),
      ...(cfg.db !== undefined ? { db: cfg.db } : {}),
      enableReadyCheck: false,
      lazyConnect: true,
      connectTimeout: 5000,
      commandTimeout: 3000,
      maxRetriesPerRequest: 1,
      retryStrategy: (times: number) => {
        if (times > 30) return null; // keep retrying through failover windows in prod
        return Math.min(times * 500, 5000);
      },
    } as RedisOptions));
    return redis;
  }

  const redisUrl = cfg.url ?? resolveRedisUrl();
  redis = attachRedisLogging(new Redis(redisUrl, {
    enableReadyCheck: false,
    lazyConnect: true,
    connectTimeout: 5000,
    commandTimeout: 3000,
    maxRetriesPerRequest: 1,
    retryStrategy: (times: number) => {
      if (times > 2) return null; // Stop retrying after 2 attempts in local/offline dev
      return Math.min(times * 500, 2000);
    },
  }));

  return redis;
}

export function getRedisClient(): Redis {
  if (!redis) {
    return createRedisClient();
  }
  return redis;
}

// Cache utilities
export class CacheService {
  protected redis: Redis;

  constructor() {
    this.redis = getRedisClient();
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const value = await this.redis.get(key);
      return value ? JSON.parse(value) : null;
    } catch (error) {
      logger.error('Cache get error:', error);
      return null;
    }
  }

  async set(key: string, value: any, ttlSeconds?: number): Promise<boolean> {
    try {
      const serialized = JSON.stringify(value);
      if (ttlSeconds) {
        await this.redis.setex(key, ttlSeconds, serialized);
      } else {
        await this.redis.set(key, serialized);
      }
      return true;
    } catch (error) {
      logger.error('Cache set error:', error);
      return false;
    }
  }

  async del(key: string): Promise<boolean> {
    try {
      await this.redis.del(key);
      return true;
    } catch (error) {
      logger.error('Cache delete error:', error);
      return false;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      const result = await this.redis.exists(key);
      return result === 1;
    } catch (error) {
      logger.error('Cache exists error:', error);
      return false;
    }
  }

  async increment(key: string, ttlSeconds?: number): Promise<number> {
    try {
      const result = await this.redis.incr(key);
      if (ttlSeconds && result === 1) {
        await this.redis.expire(key, ttlSeconds);
      }
      return result;
    } catch (error) {
      logger.error('Cache increment error:', error);
      return 0;
    }
  }

  async getKeys(pattern: string): Promise<string[]> {
    try {
      return await this.redis.keys(pattern);
    } catch (error) {
      logger.error('Cache keys error:', error);
      return [];
    }
  }
}

// Session management
export class SessionService extends CacheService {
  private readonly SESSION_PREFIX = 'session:';
  private readonly SESSION_TTL = 24 * 60 * 60; // 24 hours

  async createSession(sessionId: string, userData: any): Promise<boolean> {
    return this.set(`${this.SESSION_PREFIX}${sessionId}`, userData, this.SESSION_TTL);
  }

  async getSession(sessionId: string): Promise<any | null> {
    return this.get(`${this.SESSION_PREFIX}${sessionId}`);
  }

  async updateSession(sessionId: string, userData: any): Promise<boolean> {
    return this.set(`${this.SESSION_PREFIX}${sessionId}`, userData, this.SESSION_TTL);
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    return this.del(`${this.SESSION_PREFIX}${sessionId}`);
  }

  async extendSession(sessionId: string): Promise<boolean> {
    try {
      await this.redis.expire(`${this.SESSION_PREFIX}${sessionId}`, this.SESSION_TTL);
      return true;
    } catch (error) {
      logger.error('Session extend error:', error);
      return false;
    }
  }
}

// Rate limiting
export class RateLimitService extends CacheService {
  private readonly RATE_LIMIT_PREFIX = 'rate_limit:';
  private readonly memoryFallback = new Map<string, { count: number; resetTime: number }>();

  async checkRateLimit(
    identifier: string,
    windowMs: number,
    maxRequests: number
  ): Promise<{ allowed: boolean; remaining: number; resetTime: number }> {
    const key = `${this.RATE_LIMIT_PREFIX}${identifier}`;
    const windowSeconds = Math.ceil(windowMs / 1000);

    try {
      // Call ioredis directly rather than CacheService.increment: increment
      // swallows command errors and returns 0, which is indistinguishable
      // from "first request in window" and silently disables limiting while
      // Redis is unavailable.
      const current = await this.redis.incr(key);
      if (current === 1) {
        await this.redis.expire(key, windowSeconds);
      }

      // Redis answered — the store is healthy again (degraded flag clears;
      // the throttled degraded event already recorded the outage window).
      if (rateLimitStoreState.store === 'memory-fallback') {
        rateLimitStoreState = { store: 'redis', degraded: false };
      }

      const remaining = Math.max(0, maxRequests - current);
      const resetTime = Date.now() + windowMs;

      return {
        allowed: current <= maxRequests,
        remaining,
        resetTime
      };
    } catch (error) {
      logger.error('Rate limit check error, using in-memory fallback:', error);
      markRateLimitStoreDegraded();
      return this.checkMemoryFallback(identifier, windowMs, maxRequests);
    }
  }

  /**
   * Process-local fixed-window fallback used when Redis is unavailable.
   * Counters are per-instance (weaker under multi-instance deployments) but
   * preserve throttling instead of failing fully open.
   */
  private checkMemoryFallback(
    identifier: string,
    windowMs: number,
    maxRequests: number
  ): { allowed: boolean; remaining: number; resetTime: number } {
    const now = Date.now();

    if (this.memoryFallback.size > 10000) {
      for (const [k, v] of this.memoryFallback) {
        if (v.resetTime <= now) this.memoryFallback.delete(k);
      }
    }

    const entry = this.memoryFallback.get(identifier);
    if (!entry || entry.resetTime <= now) {
      const resetTime = now + windowMs;
      this.memoryFallback.set(identifier, { count: 1, resetTime });
      return { allowed: true, remaining: maxRequests - 1, resetTime };
    }

    entry.count += 1;
    return {
      allowed: entry.count <= maxRequests,
      remaining: Math.max(0, maxRequests - entry.count),
      resetTime: entry.resetTime
    };
  }
}

// Health check
export async function checkRedisHealth() {
  try {
    const redis = getRedisClient();
    await redis.ping();
    return { status: 'healthy', timestamp: new Date().toISOString() };
  } catch (error) {
    return {
      status: 'unhealthy',
      error: error instanceof Error ? error.message : 'Unknown error',
      timestamp: new Date().toISOString()
    };
  }
}

// Cleanup function
export async function disconnectRedis() {
  if (redis) {
    await redis.quit();
    redis = null;
    logger.info('✅ Redis disconnected successfully');
  }
}