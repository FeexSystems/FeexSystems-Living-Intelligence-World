import { describe, it, expect, beforeEach } from 'vitest';
import {
  DEFAULT_CONFIG,
  GpuAutoscaler,
  bullQueueDepth,
  computeDesiredReplicas,
  gpustackUtilization,
  parseNomadJob,
  rateLimitedTarget,
  type NomadJobInfo,
  type ScalerConfig,
  type ScalerDeps,
  type ScalerRedis,
  type ScalerState,
} from '../scaler';

// ── Fakes ──────────────────────────────────────────────────────────────────

class FakeRedis implements ScalerRedis {
  lists = new Map<string, number>();
  zsets = new Map<string, Array<{ score: number }>>();
  kv = new Map<string, string>();

  async llen(k: string) { return this.lists.get(k) ?? 0; }
  async zcard(k: string) { return this.zsets.get(k)?.length ?? 0; }
  async zcount(k: string, min: string | number, max: string | number) {
    const set = this.zsets.get(k) ?? [];
    const lo = min === '-inf' ? -Infinity : Number(min);
    const hi = max === '+inf' ? Infinity : Number(max);
    return set.filter((e) => e.score >= lo && e.score <= hi).length;
  }
  async get(k: string) { return this.kv.get(k) ?? null; }
  async set(k: string, v: string) { this.kv.set(k, v); return 'OK'; }
}

interface Harness {
  redis: FakeRedis;
  deps: ScalerDeps;
  scaler: GpuAutoscaler;
  job: NomadJobInfo;
  scales: number[];
  scaleError: Error | null;
  fetchImpl: (url: string) => Promise<unknown>;
  logs: string[];
  now: number;
}

function makeHarness(overrides: Partial<ScalerConfig> = {}): Harness {
  const redis = new FakeRedis();
  const h = {} as Harness;
  h.redis = redis;
  h.job = { modifyIndex: 100, status: 'running', groupCount: 1 };
  h.scales = [];
  h.scaleError = null;
  h.now = 1_000_000;
  h.logs = [];
  h.fetchImpl = async () => { throw new Error('no metrics endpoint'); };

  const cfg: ScalerConfig = {
    ...DEFAULT_CONFIG,
    sampleIntervalMs: 60_000,
    idleMs: 15 * 60 * 1000,
    jobsPerReplica: 2,
    maxReplicas: 4,
    minReplicas: 0,
    ...overrides,
  };

  h.deps = {
    redis,
    fetchJson: (url) => h.fetchImpl(url),
    getJob: async () => h.job,
    scaleJob: async (count) => {
      if (h.scaleError) throw h.scaleError;
      h.scales.push(count);
      h.job.groupCount = count;
      h.job.modifyIndex += 1;
      return { modifyIndex: h.job.modifyIndex };
    },
    now: () => h.now,
    log: (_lvl, msg) => h.logs.push(msg),
  };
  h.scaler = new GpuAutoscaler(cfg, h.deps);
  return h;
}

function seedDepth(redis: FakeRedis, prefix: string, waiting: number, prioritized = 0, delayedDue = 0) {
  redis.lists.set(`${prefix}:wait`, waiting);
  redis.zsets.set(`${prefix}:prioritized`, Array.from({ length: prioritized }, () => ({ score: 1 })));
  redis.zsets.set(`${prefix}:delayed`, Array.from({ length: delayedDue }, (_, i) => ({ score: i + 1 })));
}

// ── Pure functions ─────────────────────────────────────────────────────────

describe('computeDesiredReplicas', () => {
  const cfg = { jobsPerReplica: 2, maxReplicas: 4, minReplicas: 0, utilScaleDownThreshold: 0.2 };

  it('scales with queue depth (2 jobs per replica)', () => {
    expect(computeDesiredReplicas(0, null, cfg)).toBe(0);
    expect(computeDesiredReplicas(1, null, cfg)).toBe(1);
    expect(computeDesiredReplicas(4, null, cfg)).toBe(2);
    expect(computeDesiredReplicas(9, null, cfg)).toBe(4); // ceil(9/2)=5 → clamped to maxReplicas
  });

  it('clamps to maxReplicas hard bound', () => {
    expect(computeDesiredReplicas(100, null, cfg)).toBe(4);
  });

  it('trims one replica of headroom when utilization is below threshold', () => {
    expect(computeDesiredReplicas(4, 0.1, cfg)).toBe(1); // ceil(4/2)=2 -1
    expect(computeDesiredReplicas(4, 0.9, cfg)).toBe(2); // high util keeps demand
    expect(computeDesiredReplicas(4, null, cfg)).toBe(2); // no util → depth only
  });
});

describe('rateLimitedTarget', () => {
  it('caps scale-up at min(2*current, current+2), floor +1 from zero', () => {
    expect(rateLimitedTarget(4, 0)).toBe(1);  // scale-from-zero floor
    expect(rateLimitedTarget(4, 1)).toBe(2);  // min(2,3)=2
    expect(rateLimitedTarget(4, 2)).toBe(4);  // min(4,4)=4
    expect(rateLimitedTarget(4, 3)).toBe(4);  // min(6,5)=5 → desired 4
    expect(rateLimitedTarget(1, 4)).toBe(1);  // scale-down unaffected
  });
});

describe('bullQueueDepth', () => {
  it('sums wait + prioritized + delayed-due across prefixes', async () => {
    const redis = new FakeRedis();
    seedDepth(redis, 'bull:ai-requests', 3, 2, 1);
    seedDepth(redis, 'bull:security-scans', 4, 0, 0);
    const depth = await bullQueueDepth(redis, 'bull:ai-requests', 500, ['bull:security-scans']);
    // ai: 3+2+ zcount(delayed, scores 1 → due if <=500: 1 entry) = 6 ; scans: 4
    expect(depth).toBe(10);
  });
});

describe('gpustackUtilization', () => {
  it('returns null when no base URL', async () => {
    expect(await gpustackUtilization(undefined, async () => ({}))).toBeNull();
  });

  it('parses utilization from /v1/metrics', async () => {
    const fetchJson = async () => ({ gpu_utilization: 0.42 });
    expect(await gpustackUtilization('http://gs:80', fetchJson)).toBeCloseTo(0.42);
  });

  it('falls back to /api/v1/usage shape', async () => {
    let calls = 0;
    const fetchJson = async (url: string) => {
      calls++;
      if (url.includes('/v1/metrics')) throw new Error('404');
      return { utilization: 65 };
    };
    expect(await gpustackUtilization('http://gs:80', fetchJson)).toBeCloseTo(0.65);
    expect(calls).toBe(2);
  });

  it('returns null when endpoints fail (queue-depth-only mode)', async () => {
    const fetchJson = async () => { throw new Error('conn refused'); };
    expect(await gpustackUtilization('http://gs:80', fetchJson)).toBeNull();
  });
});

describe('parseNomadJob', () => {
  it('extracts group count + modify index', () => {
    const info = parseNomadJob({
      ModifyIndex: 42,
      Status: 'running',
      TaskGroups: [{ Name: 'inference', Count: 2 }, { Name: 'child-models', Count: 1 }],
    }, 'inference');
    expect(info).toEqual({ modifyIndex: 42, status: 'running', groupCount: 2 });
  });
});

// ── Reconciler ─────────────────────────────────────────────────────────────

describe('GpuAutoscaler.reconcile', () => {
  beforeEach(() => {
    // fresh state per test via new harness
  });

  it('holds at desired count when depth matches', async () => {
    const h = makeHarness();
    h.job.groupCount = 1;
    seedDepth(h.redis, 'bull:ai-requests', 2, 0, 0); // desired = 1
    const s = await h.scaler.reconcile();
    expect(s.decision).toBe('hold');
    expect(h.scales).toHaveLength(0);
  });

  it('scales up on queued depth, rate-limited', async () => {
    const h = makeHarness();
    h.job.groupCount = 1;
    seedDepth(h.redis, 'bull:ai-requests', 20, 0, 0); // desired = 10 → clamp 4
    const s = await h.scaler.reconcile();
    // rate limit: cap = min(2*1, 1+2) = 2 → target 2
    expect(h.scales).toEqual([2]);
    expect(s.decision).toBe('scale_up');
    const evt = h.logs.find((l) => l.includes('SCALING_EVENT'));
    expect(evt).toBeTruthy();
    expect(evt).toContain('"old_count":1');
    expect(evt).toContain('"new_count":2');
    expect(evt).toContain('"queue_depth":20');
    expect(evt).toContain('"actor":"autoscaler"');
  });

  it('scales to zero only after the idle period', async () => {
    const h = makeHarness();
    h.job.groupCount = 2;
    seedDepth(h.redis, 'bull:ai-requests', 0);

    const first = await h.scaler.reconcile();
    expect(first.decision).toBe('hold'); // idle timer just started
    expect(h.scales).toHaveLength(0);

    h.now += 15 * 60 * 1000 + 1;
    const second = await h.scaler.reconcile();
    expect(second.decision).toBe('scale_to_zero');
    expect(h.scales).toEqual([0]);
  });

  it('does not scale to zero before idle period even at depth 0', async () => {
    const h = makeHarness();
    h.job.groupCount = 1;
    seedDepth(h.redis, 'bull:ai-requests', 0);
    h.now += 5 * 60 * 1000; // 5 min < 15 min floor
    const s = await h.scaler.reconcile();
    expect(s.decision).toBe('hold');
    expect(h.scales).toHaveLength(0);
  });

  it('manual ModifyIndex bump pauses the autoscaler for one window', async () => {
    const h = makeHarness();
    // First pass establishes baseline.
    seedDepth(h.redis, 'bull:ai-requests', 8, 0, 0);
    await h.scaler.reconcile();
    expect(h.scales).toHaveLength(1);

    // Simulate operator `nomad scale` → ModifyIndex jumps without our call.
    h.job.modifyIndex += 50;
    h.scales.length = 0;
    const s = await h.scaler.reconcile();
    expect(s.decision).toBe('skipped');
    expect(s.reason).toBe('manual-override-window');
    expect(h.scales).toHaveLength(0);

    // After one full reconciliation window (2 × 60s) it resumes authority.
    h.now += 2 * 60_000 + 1;
    const s2 = await h.scaler.reconcile();
    expect(s2.decision).not.toBe('skipped');
  });

  it('backs off after a failed scale call', async () => {
    const h = makeHarness();
    h.job.groupCount = 0;
    seedDepth(h.redis, 'bull:ai-requests', 10, 0, 0); // desired 5 → clamp 4
    h.scaleError = new Error('nomad 500');
    const s1 = await h.scaler.reconcile();
    expect(s1.decision).toBe('skipped');

    // Immediate retry is backed off (2^1 = 2 intervals).
    h.scaleError = null;
    const s2 = await h.scaler.reconcile();
    expect(s2.decision).toBe('skipped');
    expect(s2.reason).toBe('scale-backoff');

    h.now += 2 * 60_000 + 1;
    const s3 = await h.scaler.reconcile();
    expect(h.scales.length).toBe(1);
  });

  it('publishes gpu state snapshot for /health/ready', async () => {
    const h = makeHarness();
    seedDepth(h.redis, 'bull:ai-requests', 4, 0, 0);
    await h.scaler.reconcile();
    const raw = await h.redis.get('feex:scaler:gpu-state');
    expect(raw).toBeTruthy();
    const state = JSON.parse(raw!);
    expect(state.queue_depth).toBe(4);
    expect(state.count).toBeDefined();
  });
});
