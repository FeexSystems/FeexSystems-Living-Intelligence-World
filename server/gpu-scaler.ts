/**
 * GPU autoscaler entrypoint (scale-resilience task 3.2).
 *
 * Deployed as the `feex-scaler` Nomad job — recommended default is a
 * periodic BATCH job (SCALER_MODE=once, one reconciliation per run, cron
 * every 60 s); the system-job + Redis leader-lock variant runs
 * SCALER_MODE=loop with SAMPLE_INTERVAL_MS=15000.
 *
 * Non-blocking by design: exits cleanly on SIGTERM; never throws uncaught.
 */

import Redis, { RedisOptions } from 'ioredis';
import {
  DEFAULT_CONFIG,
  GpuAutoscaler,
  createNomadDeps,
  type ScalerConfig,
  type ScalerRedis,
} from './lib/gpu-scaler/scaler';
import { resolveRedisConnectionConfig } from './lib/bull-redis';

async function main(): Promise<void> {
  const cfg: ScalerConfig = { ...DEFAULT_CONFIG };
  const mode = (process.env.SCALER_MODE || 'once').toLowerCase(); // 'once' | 'loop'

  // Redis for Bull depth + persisted scaler state (db0 queue keyspace).
  const conn = resolveRedisConnectionConfig(0);
  const redisOpts = conn.mode === 'sentinel'
    ? ({
        sentinels: conn.sentinels,
        name: conn.name,
        role: 'master',
        ...(conn.password ? { password: conn.password } : {}),
        ...(conn.sentinelPassword ? { sentinelPassword: conn.sentinelPassword } : {}),
        db: 0,
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      } as RedisOptions)
    : conn.url
      ? { url: conn.url, db: 0 } as never
      : ({ host: conn.host, port: conn.port, ...(conn.password ? { password: conn.password } : {}), db: 0 } as RedisOptions);

  const client = conn.mode === 'standalone' && conn.url
    ? new Redis(conn.url, { db: 0, maxRetriesPerRequest: 1 })
    : new Redis(redisOpts as RedisOptions);
  client.on('error', () => console.warn('[gpu-scaler] redis error (credentials redacted)'));

  const redis: ScalerRedis = {
    llen: (k) => client.llen(k),
    zcard: (k) => client.zcard(k),
    zcount: (k, min, max) => client.zcount(k, min, max),
    get: (k) => client.get(k),
    set: (k, v) => client.set(k, v),
  };

  const deps = createNomadDeps(cfg, redis);
  const scaler = new GpuAutoscaler(cfg, deps);

  if (mode === 'loop') {
    const tick = async () => {
      try {
        await scaler.reconcile();
      } catch (err) {
        console.error('[gpu-scaler] reconcile error:', err instanceof Error ? err.message : err);
      }
    };
    await tick();
    const timer = setInterval(tick, cfg.sampleIntervalMs);
    const shutdown = () => { clearInterval(timer); void client.quit().finally(() => process.exit(0)); };
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
    return; // keep process alive via interval
  }

  // Batch mode: single reconciliation then exit (periodic job re-runs it).
  try {
    await scaler.reconcile();
  } finally {
    await client.quit().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('[gpu-scaler] fatal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
