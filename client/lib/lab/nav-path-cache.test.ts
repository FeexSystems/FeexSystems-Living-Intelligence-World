import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getCachedLabPath,
  getLabPathCacheStats,
  labPathCacheKey,
  resetLabPathCache,
} from "./nav-path-cache";

/**
 * P1.6 — Req 15: TTL cache around lab navmesh path queries. At most one
 * computation per agent+quantized-target per TTL window; invalidated by
 * resetLabPathCache (wired into lab-navigation resetNavCache).
 */

const TARGET: [number, number, number] = [10, 0, -4];
const OTHER_TARGET: [number, number, number] = [10, 0, 4];

function makeCompute(result: [number, number, number][] = [[0, 0, 0], TARGET]) {
  return vi.fn(async () => result);
}

afterEach(() => {
  resetLabPathCache();
  vi.useRealTimers();
});

describe("nav-path-cache", () => {
  it("computes once per agent+target within the TTL window", async () => {
    const compute = makeCompute();
    await getCachedLabPath("drone-0", TARGET, compute);
    await getCachedLabPath("drone-0", TARGET, compute);
    await getCachedLabPath("drone-0", TARGET, compute);
    expect(compute).toHaveBeenCalledTimes(1);
    expect(getLabPathCacheStats()).toMatchObject({
      computations: 1,
      hits: 2,
      size: 1,
    });
  });

  it("shares one computation across concurrent callers", async () => {
    let resolve!: (p: [number, number, number][]) => void;
    const compute = vi.fn(
      () => new Promise<[number, number, number][]>((r) => (resolve = r))
    );
    const a = getCachedLabPath("drone-1", TARGET, compute);
    const b = getCachedLabPath("drone-1", TARGET, compute);
    resolve([[0, 0, 0]]);
    await Promise.all([a, b]);
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it("keys by agentId — different agents compute independently", async () => {
    const compute = makeCompute();
    await getCachedLabPath("drone-0", TARGET, compute);
    await getCachedLabPath("drone-1", TARGET, compute);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("keys by quantized target", async () => {
    const compute = makeCompute();
    await getCachedLabPath("drone-0", TARGET, compute);
    // Within the same 0.5 m quantum → cache hit.
    await getCachedLabPath("drone-0", [10.2, 0, -4.1], compute);
    expect(compute).toHaveBeenCalledTimes(1);
    // Different quantum → miss.
    await getCachedLabPath("drone-0", OTHER_TARGET, compute);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("recomputes after the TTL expires", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const compute = makeCompute();
    await getCachedLabPath("drone-0", TARGET, compute, 500);
    vi.setSystemTime(1_400); // inside TTL → hit
    await getCachedLabPath("drone-0", TARGET, compute, 500);
    expect(compute).toHaveBeenCalledTimes(1);
    vi.setSystemTime(1_600); // past expiry → miss
    await getCachedLabPath("drone-0", TARGET, compute, 500);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("resetLabPathCache drops entries and counters", async () => {
    const compute = makeCompute();
    await getCachedLabPath("drone-0", TARGET, compute);
    resetLabPathCache();
    expect(getLabPathCacheStats()).toMatchObject({
      computations: 0,
      hits: 0,
      size: 0,
    });
    await getCachedLabPath("drone-0", TARGET, compute);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("labPathCacheKey quantizes to the 0.5 m grid", () => {
    // 1.1→1.0 and 1.24→1.0 share a quantum; 2.49→2.5 and 2.51→2.5 share one.
    expect(labPathCacheKey("a", [1.1, 0, 2.49])).toBe(
      labPathCacheKey("a", [1.24, 0, 2.51])
    );
    expect(labPathCacheKey("a", [1.1, 0, 2.49])).not.toBe(
      labPathCacheKey("a", [1.8, 0, 2.49])
    );
    expect(labPathCacheKey("a", TARGET)).not.toBe(
      labPathCacheKey("b", TARGET)
    );
  });
});
