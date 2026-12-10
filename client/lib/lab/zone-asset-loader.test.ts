import { describe, expect, it, vi } from "vitest";
import {
  preloadZoneAssets,
  ensureZoneAssets,
  getZoneAsset,
  disposeZoneAssets,
  getZoneLoaderStats,
  resetZoneLoader,
} from "./zone-asset-loader";

/**
 * P1.9 — Req 38: zone-aware progressive asset loading. Session-retained
 * GLTF cache (no re-download), error state recorded, dispose on request.
 *
 * Mocks GLTF as a plain object (no Three.js dependencies) to test the
 * loader logic in pure lib space (per design pure-lib boundary).
 */

type MockGLTF = { id: string };

function mockGlTF(id: string): MockGLTF {
  return { id };
}

const mockLoader = vi.fn(async (url: string): Promise<MockGLTF> => {
  if (url.includes("fail")) throw new Error("load failed");
  return mockGlTF(url);
});

describe("zone-asset-loader", () => {
  afterEach(() => {
    resetZoneLoader();
    mockLoader.mockClear();
  });

  it("preloads zone assets and caches them for the session", async () => {
    const spec = {
      "robotics-sim": ["a.glb", "b.glb"],
      "ai-research": ["c.glb"],
    };
    await preloadZoneAssets(spec, mockLoader);
    expect(mockLoader).toHaveBeenCalledTimes(3);
    expect(getZoneAsset("robotics-sim", "a.glb")).toEqual(mockGlTF("a.glb"));
    expect(getZoneAsset("ai-research", "c.glb")).toEqual(mockGlTF("c.glb"));
  });

  it("ensureZoneAssets returns cached assets without re-downloading", async () => {
    const spec = { "bio-research": ["x.glb"] };
    await preloadZoneAssets(spec, mockLoader);
    mockLoader.mockClear();

    await ensureZoneAssets("bio-research", spec, mockLoader);
    expect(mockLoader).not.toHaveBeenCalled();
    expect(getZoneAsset("bio-research", "x.glb")).toEqual(mockGlTF("x.glb"));
  });

  it("ensureZoneAssets loads on demand when zone not preloaded", async () => {
    const spec = { "engineering-workshop": ["y.glb"] };
    await ensureZoneAssets("engineering-workshop", spec, mockLoader);
    expect(mockLoader).toHaveBeenCalledTimes(1);
    expect(getZoneAsset("engineering-workshop", "y.glb")).toEqual(mockGlTF("y.glb"));
  });

  it("records error state for failed loads and does not retry on subsequent ensure", async () => {
    const spec = { "test-zone": ["fail.glb"] };
    await preloadZoneAssets(spec, mockLoader);
    mockLoader.mockClear();

    await ensureZoneAssets("test-zone", spec, mockLoader);
    expect(mockLoader).not.toHaveBeenCalled(); // error recorded → no retry
    expect(getZoneAsset("test-zone", "fail.glb")).toBeNull();
    expect(getZoneLoaderStats().errors).toBe(1);
  });

  it("disposeZoneAssets clears zone assets but retains other zones", async () => {
    const spec = {
      "zone-a": ["a.glb"],
      "zone-b": ["b.glb"],
    };
    await preloadZoneAssets(spec, mockLoader);
    disposeZoneAssets("zone-a");

    expect(getZoneAsset("zone-a", "a.glb")).toBeNull();
    expect(getZoneAsset("zone-b", "b.glb")).toEqual(mockGlTF("b.glb"));
  });

  it("stats track loads, hits, errors, and size", async () => {
    const spec = { "stats-zone": ["x.glb", "y.glb"] };
    await preloadZoneAssets(spec, mockLoader);
    expect(getZoneLoaderStats()).toMatchObject({
      loads: 2,
      hits: 0,
      errors: 0,
      size: 2,
    });

    await ensureZoneAssets("stats-zone", spec, mockLoader);
    expect(getZoneLoaderStats().hits).toBe(2);
  });

  it("resetZoneLoader drops all cached state", async () => {
    const spec = { "reset-zone": ["z.glb"] };
    await preloadZoneAssets(spec, mockLoader);
    resetZoneLoader();

    expect(getZoneAsset("reset-zone", "z.glb")).toBeNull();
    expect(getZoneLoaderStats()).toMatchObject({
      loads: 0,
      hits: 0,
      errors: 0,
      size: 0,
    });
  });
});
