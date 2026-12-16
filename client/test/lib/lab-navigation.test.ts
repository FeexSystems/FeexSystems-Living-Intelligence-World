import { describe, it, expect, beforeAll, afterEach } from "vitest";
import {
  getLabNavQuery,
  findLabPath,
  zoneApproachAnchor,
  zoneInspectionAnchor,
  effectiveWalkRects,
  labObstacleRects,
  resetNavCache,
} from "@/lib/lab/lab-navigation";
import { getActiveLabScene } from "@/lib/lab/lab-scene-registry";
import { LAB_ZONES, LAB_HUMANOID_STAGING } from "@/lib/lab/lab-zones";
import { LAB_ZONE_IDS } from "@/lib/lab/lab-zone-graph";
import type { NavMeshQuery } from "@recast-navigation/core";

/**
 * Navmesh contract tests — the actor must always have a real path.
 * Guards the prop-aware carving (T2.4): footprints may shrink walkable
 * space but must never disconnect a zone anchor.
 */

let query: NavMeshQuery | null = null;

beforeAll(async () => {
  query = await getLabNavQuery();
}, 30000);

// Module singletons (effectiveRects / obstacleRects / navMeshPromise) must
// not leak state into other test files or reordered cases.
afterEach(() => {
  resetNavCache();
});

function nearestDist(
  q: NavMeshQuery,
  p: readonly [number, number, number],
): number {
  const hit = q.findNearestPoly(
    { x: p[0], y: p[1] + 0.5, z: p[2] },
    { halfExtents: { x: 3, y: 4, z: 3 } },
  );
  if (!hit.success || hit.nearestRef === 0) return Infinity;
  return Math.hypot(hit.nearestPoint.x - p[0], hit.nearestPoint.z - p[2]);
}

describe("lab navmesh", () => {
  it("builds a navmesh", () => {
    expect(query).not.toBeNull();
  });

  it("carves scene-proxy footprints without emptying the walkable set", () => {
    expect(effectiveWalkRects().length).toBeGreaterThan(5);
    expect(labObstacleRects().length).toBeGreaterThan(0);
  });

  it("sources the active scene's obstacles from its declared collisionSource", () => {
    const scene = getActiveLabScene();
    expect(scene.collisionSource.kind).toBe("scene-proxies");
    expect(labObstacleRects()).toEqual(
      (scene.collisionSource.obstacles ?? []).map((rect) => ({
        x: [rect.x[0], rect.x[1]],
        z: [rect.z[0], rect.z[1]],
      })),
    );
  });

  it("keeps every zone approach anchor on the navmesh", () => {
    expect(query).not.toBeNull();
    for (const id of LAB_ZONE_IDS) {
      const anchor = zoneApproachAnchor(id);
      expect(nearestDist(query!, anchor), id).toBeLessThan(0.6);
    }
  });

  it("keeps every zone inspection anchor on the navmesh", () => {
    expect(query).not.toBeNull();
    for (const id of LAB_ZONE_IDS) {
      const anchor = zoneInspectionAnchor(id);
      expect(nearestDist(query!, anchor), `${id} -> ${anchor}`).toBeLessThan(0.6);
    }
  });

  it("paths from staging to every zone inspection anchor", async () => {
    // resetNavCache() in afterEach drops the navmesh singleton, so this
    // test rebuilds it — allow the wasm init + triangulation budget.
    for (const z of LAB_ZONES) {
      const to = zoneInspectionAnchor(z.id);
      const path = await findLabPath(LAB_HUMANOID_STAGING, to);
      expect(path.length, z.id).toBeGreaterThanOrEqual(2);
      // Smoothed path must still terminate at the requested anchor.
      const last = path[path.length - 1];
      expect(Math.hypot(last[0] - to[0], last[2] - to[2])).toBeLessThan(0.01);
    }
  }, 30000);

  it("reaches every other zone's approach anchor from each zone (NAV matrix)", async () => {
    // Gate 3 evidence: all ordered zone→zone pairs must produce a real
    // navmesh path — no teleportation, no straight-line fallback (the
    // fail-closed contract returns [] for unreachable routes).
    // resetNavCache() in afterEach rebuilds the navmesh — generous budget.
    const anchors = LAB_ZONE_IDS.map((id) => ({
      id,
      at: zoneApproachAnchor(id),
    }));
    for (const from of anchors) {
      for (const to of anchors) {
        if (from.id === to.id) continue;
        const path = await findLabPath(from.at, to.at);
        expect(path.length, `${from.id} -> ${to.id}`).toBeGreaterThanOrEqual(2);
        const last = path[path.length - 1];
        expect(
          Math.hypot(last[0] - to.at[0], last[2] - to.at[2]),
          `${from.id} -> ${to.id} endpoint`,
        ).toBeLessThan(0.05);
      }
    }
  }, 120000);
});
