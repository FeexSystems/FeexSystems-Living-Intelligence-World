/**
 * nav-path-cache.ts — TTL cache for lab navmesh path queries (Req 15).
 *
 * Ambient agents (LabPatrolAgents) re-path every few seconds; identical
 * agent+target queries inside the TTL window reuse the in-flight/resolved
 * promise instead of paying for another computePath + string-pull pass.
 *
 * Key = agentId + target quantized to LAB_PATH_QUANTUM. The path's `from`
 * endpoint is NOT keyed: at ≤500 ms TTL and ~1 m/s agent speed the start
 * point drifts under half a metre — acceptable for ambient patrol routes.
 * The actor rig uses findLabPath directly and is unaffected.
 *
 * Standalone module (no imports) so lab-navigation can invalidate it from
 * resetNavCache() without an import cycle, and tests can drive it with
 * fake timers.
 */

export type LabNavPath = readonly [number, number, number][];

export const LAB_PATH_CACHE_TTL_MS = 500;
export const LAB_PATH_QUANTUM = 0.5;
/** Hard bound — patrol agents produce few keys; this only guards leaks. */
const MAX_ENTRIES = 256;

interface CacheEntry {
  expiresAt: number;
  promise: Promise<LabNavPath>;
}

const cache = new Map<string, CacheEntry>();
let computations = 0;
let hits = 0;

function quantize(v: number): number {
  return Math.round(v / LAB_PATH_QUANTUM) * LAB_PATH_QUANTUM;
}

export function labPathCacheKey(
  agentId: string,
  target: readonly [number, number, number],
): string {
  return `${agentId}|${quantize(target[0])}|${quantize(target[2])}`;
}

/**
 * Return a cached path promise for (agentId, target), computing via
 * `compute` on miss/expiry. Concurrent callers share one computation.
 */
export function getCachedLabPath(
  agentId: string,
  target: readonly [number, number, number],
  compute: () => Promise<LabNavPath>,
  ttlMs: number = LAB_PATH_CACHE_TTL_MS,
): Promise<LabNavPath> {
  const key = labPathCacheKey(agentId, target);
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) {
    hits += 1;
    return hit.promise;
  }
  computations += 1;
  const promise = compute();
  cache.set(key, { expiresAt: now + ttlMs, promise });
  if (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return promise;
}

export function getLabPathCacheStats(): {
  computations: number;
  hits: number;
  size: number;
} {
  return { computations, hits, size: cache.size };
}

/** Drop all cached paths + counters — called by resetNavCache() and tests. */
export function resetLabPathCache(): void {
  cache.clear();
  computations = 0;
  hits = 0;
}
