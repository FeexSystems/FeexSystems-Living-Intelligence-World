/**
 * GPU tier state probe (scale-resilience §3.5, requirements 10–11, 14).
 *
 * Distinguishes "GPU tier scaled to zero / warming up" from "provider down"
 * so callers get an explicit, retryable GPU_TIER_WARMING contract instead of
 * a generic provider failure — while remaining fully provider-agnostic
 * (req. 50): any provider reporting a zero-replica tier maps to the same
 * state.
 *
 * States:
 *   healthy        — GPUSTACK_BASE_URL configured AND /v1/models reachable
 *   warming        — endpoint unreachable AND Bull inference depth > 0
 *                    (autoscaler is scaling up or about to)
 *   scaled_to_zero — endpoint unreachable AND queue empty AND scaler
 *                    reports count=0 (idle; degraded-but-ready, req. 14)
 *   unreachable    — endpoint unreachable, no scaler/queue signal either way
 *   unknown        — GPUSTACK_BASE_URL not configured at all
 *
 * All probes are cached (10 s) and never block startup (req. 52).
 */

import { getRedisClient } from '../redis';

export type GpuTierState = 'unknown' | 'healthy' | 'warming' | 'scaled_to_zero' | 'unreachable';

export const GPU_TIER_WARMING_CODE = 'GPU_TIER_WARMING';
export const GPU_TIER_WARMING_RETRY_AFTER_SECONDS = 15;

/** Typed error callers can map to 503 + Retry-After + code (req. 10). */
export class GpuTierWarmingError extends Error {
  readonly status = 503;
  readonly retryAfterSeconds = GPU_TIER_WARMING_RETRY_AFTER_SECONDS;
  readonly code = GPU_TIER_WARMING_CODE;
  constructor(message = 'GPU inference tier is scaling up from zero') {
    super(message);
    this.name = 'GpuTierWarmingError';
  }
}

const PROBE_TTL_MS = 10_000;
const SCALER_STATE_KEY = process.env.SCALER_GPU_STATE_KEY || 'feex:scaler:gpu-state';
const BULL_WAIT_KEY = 'bull:ai-requests:wait';
const BULL_PRIORITY_KEY = 'bull:ai-requests:prioritized';
const BULL_EXTRA_PREFIXES = (process.env.BULL_EXTRA_PREFIXES || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

interface CacheEntry<T> { value: T; at: number }
let endpointCache: CacheEntry<boolean> | null = null;
let depthCache: CacheEntry<number> | null = null;
let scalerCache: CacheEntry<{ count?: number } | null> | null = null;

function gpustackBaseUrl(): string | null {
  const base = process.env.GPUSTACK_BASE_URL;
  return base ? base.replace(/\/+$/, '') : null;
}

/** Reachability probe — GET /v1/models with a short timeout, cached 10 s. */
async function probeEndpoint(): Promise<boolean> {
  const base = gpustackBaseUrl();
  if (!base) return false;
  if (endpointCache && Date.now() - endpointCache.at < PROBE_TTL_MS) {
    return endpointCache.value;
  }
  let reachable = false;
  try {
    const headers: Record<string, string> = {};
    if (process.env.GPUSTACK_API_KEY) {
      headers.Authorization = `Bearer ${process.env.GPUSTACK_API_KEY}`;
    }
    const res = await fetch(`${base}/v1/models`, {
      headers,
      signal: AbortSignal.timeout(1_500),
    });
    reachable = res.ok || res.status === 401 || res.status === 403;
  } catch {
    reachable = false;
  }
  endpointCache = { value: reachable, at: Date.now() };
  return reachable;
}

/** Pending Bull inference depth (waiting + prioritized), cached 10 s. */
async function queueDepth(): Promise<number> {
  if (depthCache && Date.now() - depthCache.at < PROBE_TTL_MS) {
    return depthCache.value;
  }
  let depth = 0;
  try {
    const redis = getRedisClient();
    const keys = [BULL_WAIT_KEY, BULL_PRIORITY_KEY];
    for (const p of BULL_EXTRA_PREFIXES) {
      keys.push(`bull:${p}:wait`, `bull:${p}:prioritized`);
    }
    for (const key of keys) {
      const isZset = key.includes('prioritized');
      depth += isZset ? await redis.zcard(key) : await redis.llen(key);
    }
  } catch {
    depth = 0; // Redis down → can't prove demand; health reports redis separately
  }
  depthCache = { value: depth, at: Date.now() };
  return depth;
}

/** Last scaler-published replica count (written by feex-scaler reconcile). */
async function scalerReplicaCount(): Promise<number | null> {
  if (scalerCache && Date.now() - scalerCache.at < PROBE_TTL_MS) {
    return scalerCache.value?.count ?? null;
  }
  let count: number | null = null;
  try {
    const raw = await getRedisClient().get(SCALER_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { count?: number };
      if (typeof parsed.count === 'number') count = parsed.count;
    }
  } catch { /* no scaler state */ }
  scalerCache = { value: count === null ? null : { count }, at: Date.now() };
  return count;
}

/**
 * Current GPU tier state. Cheap, cached, never throws.
 * Provider-agnostic: keyed off GPUSTACK_BASE_URL + Bull depth + scaler state.
 */
export async function getGpuTierState(): Promise<GpuTierState> {
  if (!gpustackBaseUrl()) return 'unknown';
  if (await probeEndpoint()) return 'healthy';

  const [depth, scalerCount] = await Promise.all([queueDepth(), scalerReplicaCount()]);
  if (depth > 0) return 'warming';
  if (scalerCount === 0) return 'scaled_to_zero';
  return 'unreachable';
}

/**
 * True when GPU inference demand exists but the tier has no healthy endpoint
 * — callers should surface GPU_TIER_WARMING (503 + Retry-After: 15) rather
 * than treating it as a provider outage.
 */
export async function isGpuTierWarming(): Promise<boolean> {
  return (await getGpuTierState()) === 'warming';
}

/**
 * Last replica count published by the feex-scaler reconcile loop
 * (Redis key `feex:scaler:gpu-state`). null when the scaler has never
 * reported. Exposed for /health/ready's gpustack block (req. 14).
 */
export async function getLastScalerReplicaCount(): Promise<number | null> {
  return scalerReplicaCount();
}

/** Test hook: clear cached probes. */
export function resetGpuTierCache(): void {
  endpointCache = null;
  depthCache = null;
  scalerCache = null;
}
