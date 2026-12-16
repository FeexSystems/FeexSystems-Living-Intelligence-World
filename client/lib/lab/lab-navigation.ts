/**
 * lab-navigation.ts — FEEX-SORL actor navigation (spec §4.2).
 *
 * Walkable-area model + Recast/Detour navmesh for the procedural lab.
 * The floor plan is authored as axis-aligned walkable rectangles in
 * scene coords (x, z; y=0); Recast rasterizes them into a solo navmesh
 * that handles polygon merging, funnel paths and edge clamping.
 *
 * Rectangles are derived from LAB_ZONES/LabEnvironment geometry:
 * atrium, N/S spines through the glass door gaps (|x|<1), E/W loops
 * around the atrium glazing, and each zone's atrium-facing approach
 * band. Zone interiors beyond the approach band are NOT walkable —
 * the actor operates equipment from the approach anchor.
 */

import {
  init,
  NavMesh,
  NavMeshQuery,
  type Vector3,
} from "@recast-navigation/core";
import { generateSoloNavMeshData } from "@recast-navigation/generators";
import { LAB_ZONES, zoneCenterToScene, type LabZoneId } from "./lab-zones";
import { LAB_ZONE_PROPS } from "./lab-manifest";
import { resetLabPathCache } from "./nav-path-cache";
import { getActiveLabScene } from "./lab-scene-registry";

export interface WalkRect {
  /** [xmin, xmax, zmin, zmax] in scene units (meters). */
  x: [number, number];
  z: [number, number];
}

/**
 * Walkable floor rectangles. Kept in sync with LabEnvironment:
 * atrium glass at z=±2.5 (door gaps |x|<1) and x=±5 (|z|<2.5),
 * perimeter walls at |x|,|z| = 15.
 */
export const LAB_WALKABLE_RECTS: readonly WalkRect[] = [
  // Atrium
  { x: [-4.6, 4.6], z: [-2.3, 2.3] },
  // N/S spines through the door gaps
  { x: [-0.8, 0.8], z: [-12.8, -2.3] },
  { x: [-0.8, 0.8], z: [2.3, 8.4] },
  // E/W loops around the atrium glazing
  { x: [-14, 14], z: [-4.0, -2.6] },
  { x: [-14, 14], z: [2.6, 4.0] },
  // Zone approach bands (atrium-facing strips)
  { x: [-14, -6], z: [-4.6, -2.4] },   // command-centre
  { x: [-4.5, 4.5], z: [-7.2, -5.2] }, // humanoid-bay
  { x: [6, 14], z: [-4.6, -2.4] },     // ai-research
  { x: [-14, -6], z: [2.4, 4.6] },     // robotics-sim
  { x: [-4.5, 4.5], z: [5.2, 7.4] },   // bio-research
  { x: [6, 14], z: [2.4, 4.6] },       // engineering-workshop
  { x: [-4.5, 4.5], z: [-13.0, -11.4] }, // observation-gallery
];

// ---------------------------------------------------------------------------
// Prop-aware walkable surface (mining: navcat dynamic-obstacle / recast
// obstacle-input pattern). Recast can't subtract volumes from triangle
// soup, so we carve obstacle footprints out of the walkable rectangles
// BEFORE rasterization — the actor paths around furniture instead of
// through it. Footprints are AABB estimates (GLBs are unit-normalized).
// ---------------------------------------------------------------------------

/** XZ half-extents per prop asset, metres. Estimates from targetSize. */
const PROP_HALF_EXTENT: Record<string, readonly [number, number]> = {
  "sorl-cmd-console": [1.1, 0.7],
  "sorl-evidence-wall": [2.4, 0.3],
  "sorl-workstation": [0.9, 0.6],
  "sorl-humanoid-platform": [1.4, 1.4],
  "sorl-calibration-rig": [1.2, 1.2],
  "sorl-robotic-arm": [0.9, 0.9],
  "sorl-sim-platform": [1.7, 1.7],
  "sorl-server-rack": [0.6, 0.5],
  "sorl-lab-bench": [1.3, 0.7],
  "sorl-lab-instrument": [0.35, 0.35],
  "sorl-sample-storage": [1.0, 0.6],
  "sorl-fab-bench": [1.3, 0.8],
  // sorl-observation-deck omitted — elevated gallery structure, not a
  // floor obstacle.
};

/** Procedural workstation half-extents (always rendered by LabZoneSet). */
const WORKSTATION_HALF: readonly [number, number] = [0.95, 0.6];

/** Greybox-scene obstacle footprints in scene coords (prop GLBs +
 *  workstations). This is the `prop-manifest` collision provider for
 *  `sorl-greybox-tripo`; future scenes supply named collision proxies via
 *  the scene registry instead of inheriting these estimates. */
export function labManifestObstacleRects(): WalkRect[] {
  const out: WalkRect[] = [];
  for (const z of LAB_ZONES) {
    const [cx, cz] = zoneCenterToScene(z.center);
    const [wx, wz] = z.size;
    for (const spec of LAB_ZONE_PROPS[z.id] ?? []) {
      const half = PROP_HALF_EXTENT[spec.asset];
      if (!half) continue;
      out.push({
        x: [cx + spec.offset[0] - half[0], cx + spec.offset[0] + half[0]],
        z: [cz + spec.offset[2] - half[1], cz + spec.offset[2] + half[1]],
      });
    }
    // Two workstations flanking centre toward the atrium edge — same
    // placement math as LabZoneSet.
    const wsZ = cz < 0 ? cz + wz / 2 - 1.6 : cz - wz / 2 + 1.6;
    for (const dx of [-wx / 4, wx / 4]) {
      out.push({
        x: [cx + dx - WORKSTATION_HALF[0], cx + dx + WORKSTATION_HALF[0]],
        z: [wsZ - WORKSTATION_HALF[1], wsZ + WORKSTATION_HALF[1]],
      });
    }
  }
  return out;
}

/** Obstacles declared by the active scene registry entry, when present. */
function sceneProvidedObstacleRects(): WalkRect[] | null {
  const collision = getActiveLabScene().collisionSource;
  if (collision.kind === "prop-manifest") return null;
  if (collision.kind === "pending") return [];
  return (collision.obstacles ?? []).map((rect) => ({
    x: [rect.x[0], rect.x[1]],
    z: [rect.z[0], rect.z[1]],
  }));
}

/** Obstacle footprints for the ACTIVE lab scene. The greybox scene keeps
 *  its manifest-derived provider; replacement scenes must declare
 *  `collisionSource.obstacles` (or another provider kind) before activation. */
export function labObstacleRects(): WalkRect[] {
  return sceneProvidedObstacleRects() ?? labManifestObstacleRects();
}

/** Guillotine-cut `o` out of `r`; returns the remaining rectangles. */
function subtractRect(r: WalkRect, o: WalkRect): WalkRect[] {
  const x0 = Math.max(r.x[0], o.x[0]);
  const x1 = Math.min(r.x[1], o.x[1]);
  const z0 = Math.max(r.z[0], o.z[0]);
  const z1 = Math.min(r.z[1], o.z[1]);
  if (x0 >= x1 || z0 >= z1) return [r];
  const out: WalkRect[] = [];
  if (x0 > r.x[0]) out.push({ x: [r.x[0], x0], z: [r.z[0], r.z[1]] });
  if (x1 < r.x[1]) out.push({ x: [x1, r.x[1]], z: [r.z[0], r.z[1]] });
  if (z0 > r.z[0]) out.push({ x: [x0, x1], z: [r.z[0], z0] });
  if (z1 < r.z[1]) out.push({ x: [x0, x1], z: [z1, r.z[1]] });
  return out;
}

let effectiveRects: WalkRect[] | null = null;
let obstacleRects: WalkRect[] | null = null;

/** Zone interior inspection pads — strips reaching ~2.6 m past the
 *  atrium-facing edge so the actor can step inside each zone toward its
 *  signature equipment (off-mesh-lite; obstacle carving keeps props clear). */
const INSPECTION_PAD_DEPTH = 2.6;
const INSPECTION_PAD_HALF_W = 1.7;
/** How far past the zone edge the search pad reaches toward the atrium —
 *  covers the approach band so anchors can sit in the band itself when
 *  props occupy the zone interior (e.g. command-centre console). */
const INSPECTION_PAD_ATRIUM = 2.2;

function zoneInspectionPad(zoneId: LabZoneId): WalkRect | null {
  const zone = LAB_ZONES.find((z) => z.id === zoneId);
  if (!zone) return null;
  const [cx, cz] = zoneCenterToScene(zone.center);
  const [, zd] = zone.size;
  const innerZ = cz < 0 ? cz + zd / 2 : cz - zd / 2;
  const dir = cz < 0 ? -1 : 1; // into the zone, away from the atrium
  const zAtrium = innerZ - dir * INSPECTION_PAD_ATRIUM;
  const zZone = innerZ + dir * INSPECTION_PAD_DEPTH;
  return {
    x: [cx - INSPECTION_PAD_HALF_W, cx + INSPECTION_PAD_HALF_W],
    z: [Math.min(zAtrium, zZone), Math.max(zAtrium, zZone)],
  };
}

function allInspectionPads(): WalkRect[] {
  return LAB_ZONES.map((z) => zoneInspectionPad(z.id)).filter(
    (r): r is WalkRect => r !== null
  );
}

/** Walkable rects with inspection pads added and prop footprints carved. */
export function effectiveWalkRects(): WalkRect[] {
  if (!effectiveRects) {
    obstacleRects = labObstacleRects();
    let rects = [...LAB_WALKABLE_RECTS, ...allInspectionPads()];
    for (const o of obstacleRects) {
      const next: WalkRect[] = [];
      for (const r of rects) next.push(...subtractRect(r, o));
      rects = next;
    }
    effectiveRects = rects;
  }
  return effectiveRects;
}

function pointInRects(x: number, z: number, rects: readonly WalkRect[]): boolean {
  return rects.some((r) => x >= r.x[0] && x <= r.x[1] && z >= r.z[0] && z <= r.z[1]);
}

/** Distance from (x,z) to the nearest obstacle AABB (0 when inside). */
function obstacleClearance(x: number, z: number): number {
  if (!obstacleRects) effectiveWalkRects();
  let best = Infinity;
  for (const o of obstacleRects ?? []) {
    const dx = Math.max(o.x[0] - x, 0, x - o.x[1]);
    const dz = Math.max(o.z[0] - z, 0, z - o.z[1]);
    best = Math.min(best, Math.hypot(dx, dz));
  }
  return best;
}

/**
 * Shared anchor search: scans the zone's inspection pad (which spans the
 * approach band AND the zone interior) for walkable, obstacle-clear
 * points. `preferDeep` picks the deepest point into the zone (inspection
 * stance); otherwise the shallowest (approach stance at the zone edge).
 */
function searchPadAnchor(
  zoneId: LabZoneId,
  preferDeep: boolean,
): [number, number, number] | null {
  const pad = zoneInspectionPad(zoneId);
  const zone = LAB_ZONES.find((z) => z.id === zoneId);
  if (!pad || !zone) return null;
  const [cx, cz] = zoneCenterToScene(zone.center);
  const [, zd] = zone.size;
  const innerZ = cz < 0 ? cz + zd / 2 : cz - zd / 2;
  const dir = cz < 0 ? -1 : 1;
  const rects = effectiveWalkRects();

  let best: [number, number] | null = null;
  let bestScore = -Infinity;
  const step = 0.4;
  for (let x = pad.x[0] + 0.3; x <= pad.x[1] - 0.3; x += step) {
    for (let z = pad.z[0] + 0.3; z <= pad.z[1] - 0.3; z += step) {
      if (!pointInRects(x, z, rects)) continue;
      const clear = obstacleClearance(x, z);
      if (clear < 0.7) continue; // agent radius 0.35 + margin
      const depth = dir * (z - innerZ); // >0 = inside zone, <0 = atrium side
      const centrality = -Math.abs(x - cx);
      const score =
        (preferDeep ? depth : -depth) * 2 + centrality * 0.4 + clear * 0.2;
      if (score > bestScore) {
        bestScore = score;
        best = [x, z];
      }
    }
  }
  return best ? [best[0], 0, best[1]] : null;
}

/**
 * Inspection anchor — where the actor stands to inspect a zone's
 * signature equipment: deepest walkable, obstacle-clear point inside
 * the zone. Falls back to the approach anchor when fully obstructed.
 */
export function zoneInspectionAnchor(zoneId: LabZoneId): [number, number, number] {
  return searchPadAnchor(zoneId, true) ?? zoneApproachAnchor(zoneId);
}

/** Zone → walkable approach anchor [x, y, z] (scene coords).
 *  Obstacle-aware: shallowest clear point in the zone's search pad
 *  (stands at the zone edge, clear of carved prop footprints). */
export function zoneApproachAnchor(zoneId: LabZoneId): [number, number, number] {
  const found = searchPadAnchor(zoneId, false);
  if (found) return found;
  const zone = LAB_ZONES.find((z) => z.id === zoneId);
  if (!zone) throw new Error(`unknown lab zone: ${zoneId}`);
  const [cx, cz] = zoneCenterToScene(zone.center);
  const [, zd] = zone.size;
  // Atrium-facing edge (same innerZ rule as LabZoneSet), pulled 0.9 m
  // toward the atrium so the actor stands off the equipment.
  const innerZ = cz < 0 ? cz + zd / 2 : cz - zd / 2;
  const az = cz < 0 ? innerZ + 0.9 : innerZ - 0.9;
  return [cx, 0, az];
}

/** Yaw that faces the actor from `from` toward `to` (radians, +z fwd). */
export function yawToward(
  from: readonly [number, number, number],
  to: readonly [number, number, number],
): number {
  return Math.atan2(to[0] - from[0], to[2] - from[2]);
}

// ---------------------------------------------------------------------------
// Navmesh singleton — built once, lazily, off the render path.
// ---------------------------------------------------------------------------

let navMeshPromise: Promise<NavMeshQuery | null> | null = null;

/**
 * Drop all cached navigation state. Needed by tests (module singletons
 * otherwise leak state across cases) and by HMR, where a hot-reloaded
 * LAB_ZONES geometry must not keep serving a stale navmesh.
 */
export function resetNavCache(): void {
  effectiveRects = null;
  obstacleRects = null;
  navMeshPromise = null;
  // Obstacle/geometry changes invalidate cached patrol paths too (Req 15).
  resetLabPathCache();
}

function rectsToGeometry(): { positions: number[]; indices: number[] } {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const r of effectiveWalkRects()) {
    const [x0, x1] = r.x;
    const [z0, z1] = r.z;
    const base = positions.length / 3;
    // Two triangles per rect, y=0.
    positions.push(x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1);
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  return { positions, indices };
}

/**
 * Build (once) and return a NavMeshQuery over the lab walkable surface.
 * Returns null when wasm init or mesh generation fails — callers must
 * degrade to straight-line movement, never crash the stage.
 */
export function getLabNavQuery(): Promise<NavMeshQuery | null> {
  if (!navMeshPromise) {
    navMeshPromise = (async () => {
      try {
        await init();
        const { positions, indices } = rectsToGeometry();
        const result = generateSoloNavMeshData(positions, indices, {
          cs: 0.2,
          ch: 0.2,
          walkableSlopeAngle: 45,
          walkableHeight: 1.6,
          walkableClimb: 0.3,
          walkableRadius: 0.35,
          maxEdgeLen: 4,
          maxSimplificationError: 1.3,
          minRegionArea: 4,
          mergeRegionArea: 20,
          maxVertsPerPoly: 6,
          detailSampleDist: 4,
          detailSampleMaxError: 1,
        });
        if (!result.success || !result.navMeshData) return null;
        const navMesh = new NavMesh();
        if (!navMesh.initSolo(result.navMeshData)) return null;
        return new NavMeshQuery(navMesh);
      } catch (err) {
        console.warn("[lab-navigation] navmesh build failed", err);
        return null;
      }
    })();
  }
  return navMeshPromise;
}

const _start: Vector3 = { x: 0, y: 0, z: 0 };
const _end: Vector3 = { x: 0, y: 0, z: 0 };
const _npA: Vector3 = { x: 0, y: 0, z: 0 };
const _npB: Vector3 = { x: 0, y: 0, z: 0 };
const _halfExtents: Vector3 = { x: 2, y: 4, z: 2 };

/**
 * String-pulling-lite path smoothing (navcat `findSmoothPath` pattern):
 * greedily skip intermediate waypoints whenever the navmesh raycast
 * between anchor and candidate stays on the mesh (t ≈ 1 = reached end,
 * t < 1 = clipped by a polygon border/wall). Removes the robotic
 * corner-hugging of the raw funnel path while never leaving walkable
 * space — every accepted segment is verified against the navmesh.
 */
function smoothLabPath(
  query: NavMeshQuery,
  pts: readonly [number, number, number][],
): [number, number, number][] {
  if (pts.length <= 2) return [...pts];

  const toV3 = (p: readonly [number, number, number], out: Vector3): Vector3 => {
    out.x = p[0]; out.y = p[1] + 0.5; out.z = p[2];
    return out;
  };
  const segmentVisible = (
    a: readonly [number, number, number],
    b: readonly [number, number, number],
  ): boolean => {
    const start = query.findNearestPoly(toV3(a, _npA), { halfExtents: _halfExtents });
    if (!start.success || start.nearestRef === 0) return false;
    const hit = query.raycast(start.nearestRef, toV3(a, _npA), toV3(b, _npB));
    // t === 1 → ray reached the end position without crossing a border.
    return hit.success && hit.t >= 0.999;
  };

  const out: [number, number, number][] = [[...pts[0]]];
  let anchor = 0;
  for (let i = 1; i < pts.length - 1;) {
    // Furthest visible waypoint from the anchor wins.
    let next = i;
    for (let j = pts.length - 1; j > i; j--) {
      if (segmentVisible(pts[anchor], pts[j])) {
        next = j;
        break;
      }
    }
    out.push(pts[next]);
    anchor = next;
    i = next + 1;
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Compute a walkable path between two scene positions. Falls back to a
 * straight two-point path when the navmesh is unavailable or no route
 * exists — the actor still moves, just without obstacle avoidance.
 */
export async function findLabPath(
  from: readonly [number, number, number],
  to: readonly [number, number, number],
): Promise<readonly [number, number, number][]> {
  const fallback: [number, number, number][] = [
    [from[0], from[1], from[2]],
    [to[0], to[1], to[2]],
  ];
  const query = await getLabNavQuery();
  if (!query) return fallback;
  try {
    _start.x = from[0]; _start.y = from[1] + 0.5; _start.z = from[2];
    _end.x = to[0]; _end.y = to[1] + 0.5; _end.z = to[2];
    const result = query.computePath(_start, _end, {
      halfExtents: { x: 2, y: 4, z: 2 },
      maxPathPolys: 256,
      maxStraightPathPoints: 256,
    });
    if (!result.success || result.path.length === 0) return fallback;
    const pts = result.path.map(
      (p) => [p.x, 0, p.z] as [number, number, number]
    );
    // Guarantee exact endpoints for the mover, then smooth corners via
    // navmesh-verified string pulling (spec: path quality upgrade).
    pts[0] = [from[0], from[1], from[2]];
    pts[pts.length - 1] = [to[0], to[1], to[2]];
    try {
      return smoothLabPath(query, pts);
    } catch {
      return pts;
    }
  } catch {
    return fallback;
  }
}
