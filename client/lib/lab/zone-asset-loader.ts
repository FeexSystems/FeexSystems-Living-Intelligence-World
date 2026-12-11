/**
 * zone-asset-loader.ts — session-retained zone-aware asset loader (Req 38).
 *
 * Preloads zone GLBs on demand; retains cached GLTFs for the session so
 * visited zones never re-download. Errors are recorded and not retried on
 * subsequent ensures. Standalone (no Three.js imports) for pure-lib testability.
 */

export type ZoneAssetMap = Record<string, string[]>;
export type AssetLoaderFn = (url: string) => Promise<unknown>;

interface ZoneState {
  assets: Map<string, unknown>; // assetId → GLTF
  errored: Set<string>; // assetIds that failed
  loaded: boolean;
}

const zones = new Map<string, ZoneState>();
const listeners = new Set<() => void>();
let totalLoads = 0;
let totalHits = 0;
let totalErrors = 0;

function notify(): void {
  for (const listener of listeners) listener();
}

/**
 * useSyncExternalStore-compatible subscription: listeners fire after every
 * per-asset cache mutation so mounted props re-render as GLBs arrive
 * (progressive appearance, Req 38.1).
 */
export function subscribeZoneAssets(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isZoneAssetErrored(zoneId: string, url: string): boolean {
  return zones.get(zoneId)?.errored.has(url) ?? false;
}

function zoneState(zoneId: string): ZoneState {
  let state = zones.get(zoneId);
  if (!state) {
    state = { assets: new Map(), errored: new Set(), loaded: false };
    zones.set(zoneId, state);
  }
  return state;
}

// In-flight dedup: concurrent ensure/preload calls for the same
// zone+asset share one loader invocation (the cache check-then-await is
// not atomic otherwise).
const inflight = new Map<string, Promise<void>>();

function loadAsset(
  zoneId: string,
  state: ZoneState,
  url: string,
  loader: AssetLoaderFn,
): Promise<void> {
  const key = `${zoneId} ${url}`;
  const existing = inflight.get(key);
  if (existing) return existing;
  const promise = (async () => {
    try {
      const gltf = await loader(url);
      state.assets.set(url, gltf);
      totalLoads += 1;
    } catch {
      state.errored.add(url);
      totalErrors += 1;
    }
    notify();
  })();
  inflight.set(key, promise);
  void promise.finally(() => {
    inflight.delete(key);
  });
  return promise;
}

export async function preloadZoneAssets(
  zoneMap: ZoneAssetMap,
  loader: AssetLoaderFn,
): Promise<void> {
  for (const [zoneId, urls] of Object.entries(zoneMap)) {
    const state = zoneState(zoneId);
    for (const url of urls) {
      if (state.errored.has(url) || state.assets.has(url)) continue;
      await loadAsset(zoneId, state, url, loader);
    }
    state.loaded = true;
  }
}

export async function ensureZoneAssets(
  zoneId: string,
  zoneMap: ZoneAssetMap,
  loader: AssetLoaderFn,
): Promise<void> {
  const urls = zoneMap[zoneId];
  if (!urls?.length) return;
  const state = zoneState(zoneId);
  for (const url of urls) {
    if (state.errored.has(url) || state.assets.has(url)) {
      if (state.assets.has(url)) totalHits += 1;
      continue;
    }
    await loadAsset(zoneId, state, url, loader);
  }
  state.loaded = true;
}

export function getZoneAsset(zoneId: string, url: string): unknown | null {
  const state = zones.get(zoneId);
  return state?.assets.get(url) ?? null;
}

export function disposeZoneAssets(zoneId: string): void {
  const state = zones.get(zoneId);
  if (!state) return;
  state.assets.clear();
  state.errored.clear();
  state.loaded = false;
  notify();
}

export function getZoneLoaderStats(): {
  loads: number;
  hits: number;
  errors: number;
  size: number;
} {
  let size = 0;
  for (const state of zones.values()) size += state.assets.size;
  return { loads: totalLoads, hits: totalHits, errors: totalErrors, size };
}

export function resetZoneLoader(): void {
  zones.clear();
  inflight.clear();
  totalLoads = 0;
  totalHits = 0;
  totalErrors = 0;
  notify();
}
