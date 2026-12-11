/**
 * GPU autoscaler core (scale-resilience design §3, requirements 1–15).
 *
 * A small control loop that reads Bull queue depth + GPUStack utilization
 * and drives the `feex-gpu` Nomad job count via the Nomad Jobs API
 * (`POST /v1/job/:job/scale`). Runs either once per invocation (Nomad
 * periodic batch job, recommended default) or in a sampling loop (system
 * job variant for sub-minute intervals).
 *
 * All side effects are injected (redis client, fetch, nomad client, clock,
 * logger) so the decision algorithm is unit-testable without infra.
 */

export interface ScalerConfig {
  nomadAddr: string;
  nomadToken?: string;
  job: string;            // default "feex-gpu"
  group: string;          // default "inference"
  task: string;           // default "gpustack"
  /** Bull queue keys to measure (db0 queue keyspace). */
  bullPrefix: string;     // default "bull:ai-requests"
  extraBullPrefixes?: string[]; // e.g. security-scans if it targets GPU (Open Q4)
  jobsPerReplica: number; // default 2
  maxReplicas: number;    // default 4 (req. 6/56 hard bound)
  minReplicas: number;    // default 0 (scale-to-zero, req. 7)
  idleMs: number;         // default 15 min (>=10 min floor, req. 7)
  sampleIntervalMs: number; // default 60_000 in batch mode (5_000–60_000 loop)
  utilScaleDownThreshold: number; // default 0.2 — util below this counts idle
  gpustackBaseUrl?: string;
  stateKey: string;       // redis key for persisted scaler state
  gpuStateKey: string;    // redis key for /health/ready gpustack block
  actor: string;          // "autoscaler" | "manual"
}

export const DEFAULT_CONFIG: ScalerConfig = {
  nomadAddr: process.env.NOMAD_ADDR || 'http://127.0.0.1:4646',
  nomadToken: process.env.NOMAD_TOKEN || undefined,
  job: process.env.GPU_JOB || 'feex-gpu',
  group: process.env.GPU_GROUP || 'inference',
  task: process.env.GPU_TASK || 'gpustack',
  bullPrefix: process.env.BULL_QUEUE_PREFIX || 'bull:ai-requests',
  extraBullPrefixes: (process.env.BULL_EXTRA_PREFIXES || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  jobsPerReplica: Number(process.env.JOBS_PER_REPLICA || 2),
  maxReplicas: Number(process.env.GPU_MAX_REPLICAS || 4),
  minReplicas: Number(process.env.GPU_MIN_REPLICAS || 0),
  idleMs: Number(process.env.IDLE_PERIOD_MS || 15 * 60 * 1000),
  sampleIntervalMs: Number(process.env.SAMPLE_INTERVAL_MS || 60_000),
  utilScaleDownThreshold: Number(process.env.UTIL_SCALE_DOWN_THRESHOLD || 0.2),
  gpustackBaseUrl: process.env.GPUSTACK_BASE_URL || undefined,
  stateKey: process.env.SCALER_STATE_KEY || 'feex:scaler:state',
  gpuStateKey: process.env.SCALER_GPU_STATE_KEY || 'feex:scaler:gpu-state',
  actor: 'autoscaler',
};

export interface ScalerSignals {
  queueDepth: number;
  gpustackUtil: number | null; // 0..1 or null when endpoint absent (queue-only mode)
  currentReplicas: number;
  desiredReplicas: number;
  decision: 'scale_up' | 'scale_down' | 'hold' | 'scale_to_zero' | 'skipped';
  reason: string;
}

export interface ScalerState {
  lastModifyIndex?: number;
  overrideUntil?: number;      // epoch ms — manual-override quiet window
  lastScaleAt?: number;
  consecutiveFailures?: number;
  idleSince?: number;          // epoch ms — first sample below scale-down threshold
  lastDesired?: number;
}

export interface NomadJobInfo {
  modifyIndex: number;
  status: string;
  groupCount: number;
}

/** Minimal Redis surface the scaler needs (ioredis-compatible). */
export interface ScalerRedis {
  llen(key: string): Promise<number>;
  zcard(key: string): Promise<number>;
  zcount(key: string, min: string | number, max: string | number): Promise<number>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<unknown>;
}

export interface ScalerDeps {
  redis: ScalerRedis;
  /** GET a URL returning JSON (GPUStack metrics probe). */
  fetchJson: (url: string, timeoutMs?: number) => Promise<unknown>;
  /** GET the feex-gpu job spec summary from the Nomad API. */
  getJob: () => Promise<NomadJobInfo>;
  /** POST /v1/job/:job/scale — returns the new job ModifyIndex when known. */
  scaleJob: (count: number) => Promise<{ modifyIndex?: number }>;
  now: () => number;
  log: (level: 'info' | 'warn' | 'error', msg: string, fields?: Record<string, unknown>) => void;
}

// ── Demand signals (task 3.3) ──────────────────────────────────────────────

/** Bull queue depth: waiting + prioritized + delayed-due (design §3.3). */
export async function bullQueueDepth(redis: ScalerRedis, prefix: string, nowMs: number, extra: string[] = []): Promise<number> {
  const prefixes = [prefix, ...extra];
  let depth = 0;
  for (const p of prefixes) {
    const [waiting, prioritized, delayedDue] = await Promise.all([
      redis.llen(`${p}:wait`),
      redis.zcard(`${p}:prioritized`),
      // Bull stores delayed jobs in a zset scored by run-at timestamp (ms).
      redis.zcount(`${p}:delayed`, '-inf', nowMs),
    ]);
    depth += waiting + prioritized + delayedDue;
  }
  return depth;
}

/**
 * GPUStack utilization probe. Tries /v1/metrics then /api/v1/usage; parses
 * loosely for a 0..1 utilization figure. Returns null when the endpoint is
 * absent/unparseable — the documented queue-depth-only fallback (req. 3,
 * design Open Q3; LIVE-INFRA finding recorded in deploy/nomad/README.md).
 */
export async function gpustackUtilization(
  baseUrl: string | undefined,
  fetchJson: ScalerDeps['fetchJson']
): Promise<number | null> {
  if (!baseUrl) return null;
  const base = baseUrl.replace(/\/+$/, '');
  for (const path of ['/v1/metrics', '/api/v1/usage']) {
    try {
      const data = (await fetchJson(`${base}${path}`, 3000)) as Record<string, unknown> | null;
      if (!data || typeof data !== 'object') continue;
      const candidate =
        data['gpu_utilization'] ?? data['utilization'] ?? data['gpuUtilization'] ??
        (data['metrics'] as Record<string, unknown> | undefined)?.['gpu_utilization'];
      const n = typeof candidate === 'number' ? candidate : Number(candidate);
      if (Number.isFinite(n)) return Math.min(1, Math.max(0, n > 1 ? n / 100 : n));
    } catch {
      /* try next endpoint shape */
    }
  }
  return null;
}

// ── Decision algorithm (task 3.4) ──────────────────────────────────────────

/**
 * desired = clamp(ceil(depth / jobs_per_replica) adjusted by util headroom,
 * min, max). Precedence rule (documented in deploy/nomad/README.md):
 * queue depth is authoritative for scale-UP; utilization is authoritative
 * for scale-DOWN — a below-threshold utilization trims one replica of
 * headroom, never below what pending jobs require.
 */
export function computeDesiredReplicas(
  depth: number,
  util: number | null,
  cfg: Pick<ScalerConfig, 'jobsPerReplica' | 'maxReplicas' | 'minReplicas' | 'utilScaleDownThreshold'>
): number {
  let desired = Math.ceil(depth / Math.max(1, cfg.jobsPerReplica));
  if (util !== null && util < cfg.utilScaleDownThreshold && desired > 0) {
    desired = Math.max(0, desired - 1); // utilization headroom trims idle capacity
  }
  return Math.min(cfg.maxReplicas, Math.max(cfg.minReplicas, desired));
}

/**
 * Scale-up rate limit (req. 9): new count ≤ min(2×current, current+2) per
 * interval. At current=0 the literal formula yields 0 (deadlock), so the
 * floor is +1 replica per interval — scale-from-zero still works, just
 * conservatively (0→1→3→…).
 */
export function rateLimitedTarget(desired: number, current: number): number {
  if (desired <= current) return desired;
  const cap = current === 0 ? 1 : Math.min(2 * current, current + 2);
  return Math.min(desired, cap);
}

// ── Reconciler ─────────────────────────────────────────────────────────────

export class GpuAutoscaler {
  constructor(
    private readonly cfg: ScalerConfig,
    private readonly deps: ScalerDeps
  ) {}

  private async loadState(): Promise<ScalerState> {
    try {
      const raw = await this.deps.redis.get(this.cfg.stateKey);
      return raw ? (JSON.parse(raw) as ScalerState) : {};
    } catch {
      return {};
    }
  }

  private async saveState(state: ScalerState): Promise<void> {
    try {
      await this.deps.redis.set(this.cfg.stateKey, JSON.stringify(state));
    } catch {
      /* state persistence is best-effort */
    }
  }

  private emitDecision(fields: Record<string, unknown>): void {
    this.deps.log('info', JSON.stringify({ event: 'SCALE_DECISION', timestamp: new Date(this.deps.now()).toISOString(), job: this.cfg.job, group: this.cfg.group, actor: this.cfg.actor, ...fields }));
  }

  private emitScalingEvent(fields: Record<string, unknown>): void {
    this.deps.log('info', JSON.stringify({ event: 'SCALING_EVENT', timestamp: new Date(this.deps.now()).toISOString(), job: this.cfg.job, group: this.cfg.group, actor: this.cfg.actor, ...fields }));
  }

  /**
   * One reconciliation pass. Returns the signals observed (also useful for
   * tests and for the /health/ready gpustack block via gpuStateKey).
   */
  async reconcile(): Promise<ScalerSignals> {
    const now = this.deps.now();
    const state = await this.loadState();
    state.consecutiveFailures = state.consecutiveFailures ?? 0;

    // ── Signals ──────────────────────────────────────────────────────────
    let job: NomadJobInfo;
    try {
      job = await this.deps.getJob();
    } catch (err) {
      this.deps.log('error', 'nomad job status failed', { error: String(err) });
      state.consecutiveFailures += 1;
      await this.saveState(state);
      return this.signals(0, null, 0, 0, 'skipped', 'nomad-unreachable');
    }

    const [depth, util] = await Promise.all([
      bullQueueDepth(this.deps.redis, this.cfg.bullPrefix, now, this.cfg.extraBullPrefixes ?? []),
      gpustackUtilization(this.cfg.gpustackBaseUrl, this.deps.fetchJson),
    ]);

    const current = job.groupCount;
    let desired = computeDesiredReplicas(depth, util, this.cfg);

    // Scale-to-zero idle timer (req. 7): desired must stay 0 for idleMs.
    if (desired === 0) {
      state.idleSince = state.idleSince ?? now;
      if (now - state.idleSince < this.cfg.idleMs) {
        desired = current > 0 ? current : 0; // hold — not yet idle long enough
        // but don't demand replicas either: hold current until timer fires
        if (current === 0) desired = 0;
      }
    } else {
      state.idleSince = undefined;
    }

    // Manual-override quiet window (req. 15): a ModifyIndex change we did
    // not cause (manual `nomad scale` / spec update) pauses the autoscaler
    // for one full reconciliation window (2 intervals).
    const reconcileWindowMs = 2 * this.cfg.sampleIntervalMs;
    if (state.lastModifyIndex === undefined) {
      // First observation (or re-baseline after a scale whose ModifyIndex
      // couldn't be captured): record silently, no pause.
      state.lastModifyIndex = job.modifyIndex;
    } else if (job.modifyIndex !== state.lastModifyIndex) {
      // External change (manual `nomad scale` / spec update): record it and
      // pause for one full reconciliation window (req. 15).
      state.lastModifyIndex = job.modifyIndex;
      state.overrideUntil = now + reconcileWindowMs;
      await this.saveState(state);
      this.emitDecision({
        old_count: current, new_count: current, queue_depth: depth,
        gpustack_util: util, current_replicas: current,
        decision: 'skipped', reason: 'manual-override-window',
      });
      return this.signals(depth, util, current, current, 'skipped', 'manual-override-window');
    }
    if (state.overrideUntil && now < state.overrideUntil) {
      this.emitDecision({
        old_count: current, new_count: current, queue_depth: depth,
        gpustack_util: util, current_replicas: current,
        decision: 'skipped', reason: 'manual-override-window',
      });
      return this.signals(depth, util, current, current, 'skipped', 'manual-override-window');
    }

    // Failure backoff: after a failed scale call, wait min(2^n, 5) intervals.
    if (state.consecutiveFailures > 0 && state.lastScaleAt) {
      const backoffIntervals = Math.min(Math.pow(2, state.consecutiveFailures), 5);
      if (now - state.lastScaleAt < backoffIntervals * this.cfg.sampleIntervalMs) {
        this.emitDecision({
          old_count: current, new_count: current, queue_depth: depth,
          gpustack_util: util, current_replicas: current,
          decision: 'skipped', reason: `scale-backoff-${state.consecutiveFailures}`,
        });
        return this.signals(depth, util, current, current, 'skipped', 'scale-backoff');
      }
    }

    // ── Act ──────────────────────────────────────────────────────────────
    if (desired === current) {
      state.lastDesired = desired;
      await this.saveState(state);
      this.emitDecision({
        old_count: current, new_count: current, queue_depth: depth,
        gpustack_util: util, current_replicas: current,
        decision: 'hold', reason: 'at-desired',
      });
      return this.signals(depth, util, current, desired, 'hold', 'at-desired');
    }

    const target = desired > current ? rateLimitedTarget(desired, current) : desired;
    const decision: ScalerSignals['decision'] =
      target === 0 ? 'scale_to_zero' : target > current ? 'scale_up' : 'scale_down';

    try {
      const res = await this.deps.scaleJob(target);
      state.consecutiveFailures = 0;
      state.lastScaleAt = now;
      state.lastDesired = target;
      // Our scale bumps ModifyIndex; record it so it isn't mistaken for a
      // manual override. Refetch best-effort; if unavailable, store nothing
      // and let the next pass treat the change as ours via lastScaleAt.
      if (res.modifyIndex !== undefined) {
        state.lastModifyIndex = res.modifyIndex;
      } else {
        state.lastModifyIndex = undefined; // force re-baseline next pass
      }
      await this.saveState(state);
      this.emitScalingEvent({
        old_count: current, new_count: target, queue_depth: depth,
        gpustack_util: util, current_replicas: current,
        decision, reason: desired !== target ? 'rate-limited' : 'reconciled',
      });
      return this.signals(depth, util, current, target, decision, 'scaled');
    } catch (err) {
      state.consecutiveFailures += 1;
      state.lastScaleAt = now;
      await this.saveState(state);
      this.deps.log('error', 'nomad scale failed', { error: String(err), consecutiveFailures: state.consecutiveFailures });
      this.emitScalingEvent({
        old_count: current, new_count: current, queue_depth: depth,
        gpustack_util: util, current_replicas: current,
        decision: 'skipped', reason: 'scale-failed',
      });
      return this.signals(depth, util, current, desired, 'skipped', 'scale-failed');
    }
  }

  private signals(
    queueDepth: number,
    gpustackUtil: number | null,
    currentReplicas: number,
    desiredReplicas: number,
    decision: ScalerSignals['decision'],
    reason: string
  ): ScalerSignals {
    const s = { queueDepth, gpustackUtil, currentReplicas, desiredReplicas, decision, reason };
    // Publish a compact state snapshot for /health/ready (req. 14).
    void this.deps.redis
      .set(this.cfg.gpuStateKey, JSON.stringify({
        count: currentReplicas,
        desired: desiredReplicas,
        queue_depth: queueDepth,
        gpustack_util: gpustackUtil,
        updated_at: new Date(this.deps.now()).toISOString(),
      }))
      .catch(() => undefined);
    return s;
  }
}

// ── Production deps (Nomad API + ioredis + fetch) ──────────────────────────

export function nomadHeaders(cfg: ScalerConfig): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.nomadToken) h['X-Nomad-Token'] = cfg.nomadToken;
  return h;
}

/** Parse the feex-gpu job API response into NomadJobInfo. */
export function parseNomadJob(job: {
  ModifyIndex?: number;
  Status?: string;
  TaskGroups?: Array<{ Name?: string; Count?: number }>;
}, group: string): NomadJobInfo {
  const g = (job.TaskGroups || []).find((t) => t.Name === group);
  return {
    modifyIndex: job.ModifyIndex ?? 0,
    status: job.Status ?? 'unknown',
    groupCount: g?.Count ?? 0,
  };
}

export function createNomadDeps(cfg: ScalerConfig, redis: ScalerRedis): ScalerDeps {
  const base = cfg.nomadAddr.replace(/\/+$/, '');
  const headers = nomadHeaders(cfg);

  const fetchJson: ScalerDeps['fetchJson'] = async (url, timeoutMs = 5000) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };

  return {
    redis,
    fetchJson,
    getJob: async () => {
      const res = await fetch(`${base}/v1/job/${cfg.job}`, { headers, signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`nomad job get HTTP ${res.status}`);
      return parseNomadJob((await res.json()) as Parameters<typeof parseNomadJob>[0], cfg.group);
    },
    scaleJob: async (count) => {
      const res = await fetch(`${base}/v1/job/${cfg.job}/scale`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ Count: count, Target: { Group: cfg.group, Task: cfg.task } }),
      });
      if (!res.ok) throw new Error(`nomad scale HTTP ${res.status}: ${await res.text().catch(() => '')}`);
      // Refetch the job so the reconciler can record the post-scale
      // ModifyIndex and distinguish our own change from a manual override.
      try {
        const jobRes = await fetch(`${base}/v1/job/${cfg.job}`, { headers, signal: AbortSignal.timeout(5000) });
        if (jobRes.ok) {
          const job = (await jobRes.json()) as { ModifyIndex?: number };
          return { modifyIndex: job.ModifyIndex };
        }
      } catch { /* fall through to undefined */ }
      return { modifyIndex: undefined };
    },
    now: () => Date.now(),
    log: (level, msg, fields) => {
      const line = fields ? `${msg} ${JSON.stringify(fields)}` : msg;
      // eslint-disable-next-line no-console
      console[level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log'](line);
    },
  };
}
