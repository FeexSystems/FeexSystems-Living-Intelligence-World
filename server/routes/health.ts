import { Request, Response } from 'express';
import { checkDatabaseHealth } from '../lib/database';
import { checkRedisHealth } from '../lib/redis';

export async function handleHealthCheck(_req: Request, res: Response) {
  try {
    const [dbHealth, redisHealth] = await Promise.all([
      checkDatabaseHealth(),
      checkRedisHealth()
    ]);

    const overallStatus = dbHealth.status === 'healthy' && redisHealth.status === 'healthy'
      ? 'healthy'
      : 'unhealthy';

    const healthData = {
      status: overallStatus,
      timestamp: new Date().toISOString(),
      services: {
        database: dbHealth,
        redis: redisHealth
      },
      uptime: process.uptime(),
      memory: process.memoryUsage(),
      version: process.env.npm_package_version || '1.0.0'
    };

    const statusCode = overallStatus === 'healthy' ? 200 : 503;
    res.status(statusCode).json(healthData);
  } catch (error) {
    res.status(503).json({
      status: 'unhealthy',
      timestamp: new Date().toISOString(),
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
}

export async function handleReadinessCheck(_req: Request, res: Response) {
  try {
    const [dbHealth, redisHealth] = await Promise.all([
      checkDatabaseHealth(),
      checkRedisHealth()
    ]);

    const isReady = dbHealth.status === 'healthy' && redisHealth.status === 'healthy';

    if (isReady) {
      res.status(200).json({ status: 'ready', timestamp: new Date().toISOString() });
    } else {
      res.status(503).json({
        status: 'not ready',
        timestamp: new Date().toISOString(),
        services: { database: dbHealth, redis: redisHealth }
      });
    }
  } catch (error) {
    res.status(503).json({
      status: 'not ready',
      timestamp: new Date().toISOString(),
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
}

export async function handleLivenessCheck(_req: Request, res: Response) {
  res.status(200).json({
    status: 'alive',
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
}

/**
 * Capability matrix endpoint — reports which subsystems are active in the
 * current runtime WITHOUT performing health probes, so operators (and the
 * deploy pipeline) can distinguish intentional serverless degradation from
 * a misconfigured persistent deployment. Mounted inside createServer(), so
 * the Cloud Functions `api` export reports its own degraded mode.
 */
export function handleCapabilitiesCheck(_req: Request, res: Response) {
  const isServerless =
    Boolean(process.env.FUNCTION_TARGET) ||
    Boolean(process.env.K_SERVICE) ||
    Boolean(process.env.FIREBASE_CONFIG) ||
    process.env.FUNCTIONS_EMULATOR === 'true';

  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    runtime: {
      mode: isServerless ? 'serverless' : 'persistent',
      platform: process.env.K_SERVICE
        ? 'cloud-run'
        : process.env.FUNCTION_TARGET || process.env.FIREBASE_CONFIG
          ? 'firebase-functions'
          : 'node',
      node: process.version,
    },
    capabilities: {
      // These subsystems are wired by startServer()'s persistent httpServer
      // path only; under Cloud Functions / Cloud Run they are NOT active.
      websockets: { active: !isServerless, requires: 'persistent-process' },
      cronSchedules: { active: !isServerless, requires: 'persistent-process' },
      bullQueueWorkers: { active: !isServerless, requires: 'persistent-process' },
      telemetrySse: { active: true },
      restApi: { active: true },
    },
    integrations: {
      sentry: { configured: Boolean(process.env.SENTRY_DSN) },
      database: { configured: Boolean(process.env.DATABASE_URL) },
      redis: { configured: Boolean(process.env.REDIS_URL) },
    },
  });
}

/**
 * Extended metrics endpoint — exposes process-level performance data for
 * the admin health dashboard. Does NOT require auth so Kubernetes/Cloud Run
 * probes can reach it, but is mounted at /health/metrics (not /api/admin)
 * and returns no user data.
 */
export async function handleMetrics(_req: Request, res: Response) {
  const mem = process.memoryUsage();
  const cpuUsage = process.cpuUsage();

  // Event loop lag heuristic: schedule a setTimeout(0) and measure actual delay
  const eventLoopLag = await new Promise<number>((resolve) => {
    const start = Date.now();
    setImmediate(() => resolve(Date.now() - start));
  });

  res.status(200).json({
    timestamp: new Date().toISOString(),
    uptime_seconds: process.uptime(),
    node_version: process.version,
    pid: process.pid,
    memory: {
      rss_mb: +(mem.rss / 1024 / 1024).toFixed(2),
      heap_used_mb: +(mem.heapUsed / 1024 / 1024).toFixed(2),
      heap_total_mb: +(mem.heapTotal / 1024 / 1024).toFixed(2),
      external_mb: +(mem.external / 1024 / 1024).toFixed(2),
    },
    cpu: {
      user_ms: Math.round(cpuUsage.user / 1000),
      system_ms: Math.round(cpuUsage.system / 1000),
    },
    event_loop_lag_ms: eventLoopLag,
  });
}