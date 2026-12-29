import { Request, Response } from 'express';
import { checkDatabaseHealth, getPostgresReplicationInfo } from '../lib/database';
import { checkRedisHealth, getRateLimitStoreState, getRedisMode } from '../lib/redis';
import { probeEgressFirewall, type FirewallStatus } from '../sandbox/egress-firewall';
import { getGpuTierState, getLastScalerReplicaCount, type GpuTierState } from '../lib/services/gpu-tier.service';
import { getFanoutStatus, isFanoutEnabled } from '../lib/world-model/world-model-event-bus';
import { getMeteringFailureCount } from '../lib/services/usage-metering.service';

// ENVELOPE-EXEMPT: infra-probe — Nomad/Caddy/orchestrator probes expect bare {status,timestamp,services}.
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

// ── /health/ready dependency model (scale-resilience §7, req. 51–52) ────────
//
// Every dependency probe is wrapped in a 2 s Promise.race so a hung
// dependency can never stall the readiness endpoint (req. 52).
// Readiness semantics (design §7 decision):
//   ready      — all required dependencies healthy
//   degraded   — serving, but ≥1 dependency degraded (HTTP 200 — prevents
//                Nomad flapping during sub-minute failovers, req. 38)
//   not_ready  — a hard dependency is down (HTTP 503)
//   ?strict=1  — degraded also returns 503 for operator strict checks.
//
// Hard dependencies: postgres writable path + redis master.
// Soft (degraded-only): gpustack tier, telemetry fan-out.

const READINESS_PROBE_TIMEOUT_MS = 2_000;
/** Redis unreachable for longer than this → unhealthy (req. 38). */
const REDIS_FAILOVER_GRACE_MS = 10_000;

let redisFirstFailureAt: number | null = null;

function withTimeout<T>(p: Promise<T>, fallback: T): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), READINESS_PROBE_TIMEOUT_MS)),
  ]);
}

type DepStatus = 'healthy' | 'degraded' | 'unhealthy';

interface ReadinessDependencies {
  postgres: { status: DepStatus; role: string; replica_lag_seconds: number | null };
  redis: { status: DepStatus; mode: string; failover: boolean };
  gpustack: { status: DepStatus; state: GpuTierState | 'unknown'; replicas: number | null };
  telemetry_fanout: { status: 'pubsub' | 'poll_only' | 'down' };
  // Informational only (multi-tenancy task 2.2): metering write failures are
  // non-fatal and never gate readiness, but must be observable here.
  usage_metering: { write_failures: number };
}

async function probePostgres(): Promise<ReadinessDependencies['postgres']> {
  const unhealthyDb = { status: 'unhealthy', timestamp: new Date().toISOString() };
  const [health, repl] = await Promise.all([
    withTimeout(checkDatabaseHealth(), unhealthyDb),
    withTimeout(getPostgresReplicationInfo(), null),
  ]);
  if (health.status !== 'healthy') {
    return { status: 'unhealthy', role: 'unknown', replica_lag_seconds: null };
  }
  const role = repl?.role ?? 'unknown';
  // A replica-only connection has no writable path → degraded, not ready.
  const status: DepStatus = role === 'replica' ? 'degraded' : 'healthy';
  return { status, role, replica_lag_seconds: repl?.replicaLagSeconds ?? null };
}

async function probeRedis(redisHealthy: boolean): Promise<ReadinessDependencies['redis']> {
  const mode = getRedisMode();
  if (redisHealthy) {
    redisFirstFailureAt = null;
    return { status: 'healthy', mode, failover: false };
  }
  // Sentinel failover window: report degraded until the master has been
  // unreachable >10 s (req. 38), then unhealthy.
  const now = Date.now();
  if (redisFirstFailureAt === null) redisFirstFailureAt = now;
  const downFor = now - redisFirstFailureAt;
  const failover = mode === 'sentinel' && downFor <= REDIS_FAILOVER_GRACE_MS;
  return {
    status: downFor > REDIS_FAILOVER_GRACE_MS ? 'unhealthy' : 'degraded',
    mode,
    failover,
  };
}

async function probeGpustack(): Promise<ReadinessDependencies['gpustack']> {
  const [state, replicas] = await Promise.all([
    withTimeout(getGpuTierState(), 'unknown' as GpuTierState),
    withTimeout(getLastScalerReplicaCount(), null),
  ]);
  const status: DepStatus =
    state === 'healthy' || state === 'unknown' ? 'healthy'
    : state === 'unreachable' ? 'unhealthy'
    : 'degraded'; // warming | scaled_to_zero — degraded-but-ready (req. 14)
  return { status, state, replicas };
}

function probeTelemetryFanout(redisHealthy: boolean): ReadinessDependencies['telemetry_fanout'] {
  const fanout = getFanoutStatus();
  if (fanout === 'pubsub') return { status: 'pubsub' };
  if (fanout === 'down') return { status: 'down' };
  // 'poll_only' (flag off or subscriber error) — 'down' only when Redis is
  // hard-down too, since the poll path also needs Redis-adjacent health.
  return { status: !redisHealthy && fanout === 'poll_only' ? 'down' : 'poll_only' };
}

/** Test hook: reset the redis failover-window tracker. */
export function resetReadinessStateForTests(): void {
  redisFirstFailureAt = null;
}

// ENVELOPE-EXEMPT: infra-probe — readiness probe contract.
export async function handleReadinessCheck(req: Request, res: Response) {
  try {
    const strict = req.query.strict === '1';

    const unhealthyDep = { status: 'unhealthy', timestamp: new Date().toISOString() };
    const [dbHealth, redisHealth] = await Promise.all([
      withTimeout(checkDatabaseHealth(), unhealthyDep),
      withTimeout(checkRedisHealth(), unhealthyDep),
    ]);

    const dependencies: ReadinessDependencies = {
      postgres: await probePostgres(),
      redis: await probeRedis(redisHealth.status === 'healthy'),
      gpustack: await probeGpustack(),
      telemetry_fanout: probeTelemetryFanout(redisHealth.status === 'healthy'),
      usage_metering: { write_failures: getMeteringFailureCount() },
    };

    // Hard-fail rules: postgres unreachable, replica-only (no writable
    // path), or redis master unreachable beyond the failover grace.
    const hardFail =
      dependencies.postgres.status === 'unhealthy' ||
      dependencies.redis.status === 'unhealthy';
    const anyDegraded =
      dependencies.postgres.status === 'degraded' ||
      dependencies.redis.status === 'degraded' ||
      dependencies.gpustack.status !== 'healthy' ||
      // Fan-out only degrades readiness when the feature is actually on;
      // REDIS_FANOUT=off (default) means poll-only is the intended mode.
      (isFanoutEnabled() && dependencies.telemetry_fanout.status !== 'pubsub');

    const status = hardFail ? 'not_ready' : anyDegraded ? 'degraded' : 'ready';
    const httpStatus =
      status === 'not_ready' || (strict && status === 'degraded') ? 503 : 200;

    res.status(httpStatus).json({
      status,
      timestamp: new Date().toISOString(),
      strict,
      dependencies,
      // Legacy fields kept for existing probes/consumers.
      services: { database: dbHealth, redis: redisHealth },
    });
  } catch (error) {
    res.status(503).json({
      status: 'not_ready',
      timestamp: new Date().toISOString(),
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
}

// ENVELOPE-EXEMPT: infra-probe — liveness probe contract.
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
// ── Security capability probes (REQ-SEC-066/071) ─────────────────────────────
// All probes are cached with a 30s TTL and refreshed fire-and-forget: a
// request NEVER awaits iptables/GPUStack/Firecracker connectivity, so
// /health/capabilities (and readiness/liveness) can never hang on infra.

const CAPABILITIES_CACHE_TTL_MS = 30_000;

interface GpustackProbe {
  reachable: boolean | null; // null = never probed yet
  authRequired: boolean;
  checkedAt?: string;
}

const capsCache: {
  firewall?: { status: FirewallStatus; at: number };
  gpustack?: GpustackProbe;
  firewallInflight: boolean;
  gpustackInflight: boolean;
} = { firewallInflight: false, gpustackInflight: false };

function refreshFirewallProbe(): void {
  if (capsCache.firewallInflight) return;
  if (capsCache.firewall?.at && Date.now() - capsCache.firewall.at < CAPABILITIES_CACHE_TTL_MS) return;
  capsCache.firewallInflight = true;
  void probeEgressFirewall()
    .catch(() => ({
      available: false, bridgePresent: false, chainPresent: false,
      forwardJumpPresent: false, reason: 'probe-error',
    }) as FirewallStatus)
    .then((status) => {
      capsCache.firewall = { status, at: Date.now() };
    })
    .finally(() => { capsCache.firewallInflight = false; });
}

function refreshGpustackProbe(): void {
  if (capsCache.gpustackInflight) return;
  const authRequired = Boolean(process.env.GPUSTACK_API_KEY);
  const base = process.env.GPUSTACK_BASE_URL;
  if (!base) {
    capsCache.gpustack = { reachable: null, authRequired };
    return;
  }
  capsCache.gpustackInflight = true;
  const headers: Record<string, string> = {};
  if (authRequired) headers.Authorization = `Bearer ${process.env.GPUSTACK_API_KEY}`;
  void fetch(`${base.replace(/\/$/, '')}/v1/models`, {
    headers,
    signal: AbortSignal.timeout(1_500),
  })
    .then((res) => {
      capsCache.gpustack = {
        reachable: res.ok || res.status === 401 || res.status === 403,
        authRequired,
        checkedAt: new Date().toISOString(),
      };
    })
    .catch(() => {
      capsCache.gpustack = { reachable: false, authRequired, checkedAt: new Date().toISOString() };
    })
    .finally(() => { capsCache.gpustackInflight = false; });
}

// ENVELOPE-EXEMPT: infra-probe — capability probe consumed by ops tooling.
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
      redis: { configured: Boolean(process.env.REDIS_URL || process.env.REDIS_HOST) },
    },
    // REQ-SEC-066: security subsystem state. Values are cached/async —
    // never a live probe on the request path (REQ-SEC-071).
    security: (() => {
      refreshFirewallProbe();
      refreshGpustackProbe();

      const sandboxEnabled =
        process.env.FIRECRACKER_ENABLED === '1' ||
        Boolean(process.env.FIRECRACKER_KERNEL_IMAGE);
      const maxConcurrent = Math.min(
        8,
        Math.max(1, Number(process.env.FIRECRACKER_MAX_CONCURRENT) || 2)
      );
      const firewall = capsCache.firewall?.status;

      const rl = getRateLimitStoreState();
      return {
        sandbox: {
          enabled: sandboxEnabled,
          // Configured ≠ verified-live; live VMM state is per-job.
          firecrackerOk: sandboxEnabled && Boolean(process.env.FIRECRACKER_KERNEL_IMAGE),
          egressFirewallOk: firewall?.available ?? null,
          concurrent: 0, // in-flight count lives in SandboxManager; reported via logs
          max: maxConcurrent,
        },
        ratelimit: {
          store: rl.store,
          degraded: rl.degraded,
          lastDegradedAt: rl.lastDegradedAt,
        },
        gpustack: capsCache.gpustack ?? {
          reachable: null,
          authRequired: Boolean(process.env.GPUSTACK_API_KEY),
        },
        edgeAuth: { enforced: Boolean(process.env.EDGE_SHARED_SECRET) },
      };
    })(),
  });
}

/**
 * Extended metrics endpoint — exposes process-level performance data for
 * the admin health dashboard. Does NOT require auth so Kubernetes/Cloud Run
 * probes can reach it, but is mounted at /health/metrics (not /api/admin)
 * and returns no user data.
 */
// ENVELOPE-EXEMPT: infra-probe — process-health probe for admin dashboards (see file header).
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