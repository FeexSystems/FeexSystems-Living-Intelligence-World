/**
 * lab-keepouts.mjs — shared FEEX-SORL scene contract + geometry predicates.
 *
 * Single implementation consumed by BOTH the corridor layout solver
 * (layout_feex_sorl_corridors.mjs) and the world-bounds verification gate
 * (verify-feex-sorl-env.mjs) so solver acceptance and gate enforcement can
 * never drift (spec .claude/specs/feex-sorl-env-fit, design §lab-keepouts).
 *
 * All constants are duplicated from the canonical TS sources — authoring
 * scripts cannot import client TS. The parity test
 * (lab-keepouts.test.mjs) asserts these duplicates match:
 *   client/lib/lab/lab-zones.ts        — zones, shell, staging, mapping
 *   client/lib/lab/lab-navigation.ts   — LAB_WALKABLE_RECTS, inspection pads
 *   client/lib/lab/lab-zone-graph.ts   — LAB_WAYPOINTS, CAM_HEIGHT, ZONE_CAM_DISTANCE
 *   client/components/sovereign/lab/SorlCameraRig.ts — camera mode constants
 *
 * Scene space: glTF/R3F Y-up, floor y=0, Blender (x,y) floor coords map to
 * scene (x,-y) via zoneCenterToScene.
 */

// ---------------------------------------------------------------------------
// Zone registry — duplicated from client/lib/lab/lab-zones.ts
// ---------------------------------------------------------------------------

export const LAB_ZONE_IDS = [
  "command-centre",
  "humanoid-bay",
  "ai-research",
  "robotics-sim",
  "bio-research",
  "engineering-workshop",
  "observation-gallery",
];

/** center/size in Blender floor coords (x, y); scene z = -y. */
export const LAB_ZONES = [
  { id: "command-centre", name: "Sovereign Command Centre", center: [-10, 7], size: [9, 8], faceDeg: 180 },
  { id: "humanoid-bay", name: "Humanoid Research Bay", center: [0, 8.6], size: [9, 6], faceDeg: 180 },
  { id: "ai-research", name: "AI Research Wing", center: [10, 7], size: [9, 8], faceDeg: 180 },
  { id: "robotics-sim", name: "Robotics & Simulation Lab", center: [-10, -7], size: [9, 8], faceDeg: 0 },
  { id: "bio-research", name: "Bio-Research / HoloKai Wing", center: [0, -8.6], size: [9, 6], faceDeg: 0 },
  { id: "engineering-workshop", name: "Engineering Workshop", center: [10, -7], size: [9, 8], faceDeg: 0 },
  { id: "observation-gallery", name: "Observation Gallery & Evidence Wall", center: [0, 13.4], size: [26, 3.2], faceDeg: 180 },
];

export const LAB_SHELL = { width: 30, depth: 30, ceilingHeight: 5.5 };

/** Blender (x,y) floor coords → scene coords: [x, -y]. */
export function zoneCenterToScene(center) {
  return [center[0], -center[1]];
}

export function getLabZone(id) {
  const zone = LAB_ZONES.find((z) => z.id === id);
  if (!zone) throw new Error(`unknown lab zone: ${id}`);
  return zone;
}

// ---------------------------------------------------------------------------
// Protected volumes — lab shell, actor staging, sightlines
// ---------------------------------------------------------------------------

/** LabEnvironment floor slab top is y=0; shell walls at |x|,|z| = 15. */
export const LAB_SHELL_AABB = {
  min: [-LAB_SHELL.width / 2, 0, -LAB_SHELL.depth / 2],
  max: [LAB_SHELL.width / 2, LAB_SHELL.ceilingHeight, LAB_SHELL.depth / 2],
};

/** Actor staging position (scene coords) — LAB_HUMANOID_STAGING. */
export const STAGING_POSITION = [0, 0, -6.8];
export const STAGING_RADIUS_M = 0.8;
export const STAGING_SPHERE = {
  center: STAGING_POSITION,
  radiusM: STAGING_RADIUS_M,
};

// ---------------------------------------------------------------------------
// Waypoints + protected sightlines — duplicated from lab-zone-graph.ts
// ---------------------------------------------------------------------------

const CAM_HEIGHT = 3.4;
const ZONE_CAM_DISTANCE = 7.0;

function zoneWaypoint(zoneId) {
  const zone = getLabZone(zoneId);
  const [zx, zz] = zoneCenterToScene(zone.center);
  const zd = zone.size[1];
  const camZ = zz < 0 ? zz + zd / 2 + ZONE_CAM_DISTANCE : zz - zd / 2 - ZONE_CAM_DISTANCE;
  return {
    id: zoneId,
    position: [zx, CAM_HEIGHT, camZ],
    target: [zx, 1.5, zz],
  };
}

/** All LAB_WAYPOINTS nodes (overview, humanoid, seven zones). */
export function labWaypoints() {
  return {
    overview: { id: "overview", position: [-13.5, 7.2, 10.5], target: [0, 1.2, -0.5] },
    humanoid: { id: "humanoid", position: [0, 1.7, 3.2], target: [STAGING_POSITION[0], 1.2, STAGING_POSITION[2]] },
    ...Object.fromEntries(LAB_ZONE_IDS.map((id) => [id, zoneWaypoint(id)])),
  };
}

/**
 * Protected sightline segments — camera→target for the two anchor-critical
 * waypoints named in env-normalization-manifest.json `protected.sightlines`
 * (humanoid-anchor, overview-anchor). Dynamic follow/inspect/engage camera
 * volumes are approximated by these static protected volumes plus the
 * walkable/staging keep-outs (design §Open risks).
 */
export const PROTECTED_SIGHTLINE_IDS = ["humanoid", "overview"];

export function sightlineSegments() {
  const wps = labWaypoints();
  return PROTECTED_SIGHTLINE_IDS.map((id) => ({
    id,
    camera: wps[id].position,
    target: wps[id].target,
  }));
}

/** Convenience: manifest-compatible protected sightline list. */
export const SIGHTLINE_SEGMENTS = sightlineSegments();

// ---------------------------------------------------------------------------
// Walkable rects + inspection pads — duplicated from lab-navigation.ts
// ---------------------------------------------------------------------------

/** Walkable floor rectangles (XZ only; y extent implied by floor/ceiling). */
export const LAB_WALKABLE_RECTS = [
  { x: [-4.6, 4.6], z: [-2.3, 2.3] },
  { x: [-0.8, 0.8], z: [-12.8, -2.3] },
  { x: [-0.8, 0.8], z: [2.3, 8.4] },
  { x: [-14, 14], z: [-4.0, -2.6] },
  { x: [-14, 14], z: [2.6, 4.0] },
  { x: [-14, -6], z: [-4.6, -2.4] },
  { x: [-4.5, 4.5], z: [-7.2, -5.2] },
  { x: [6, 14], z: [-4.6, -2.4] },
  { x: [-14, -6], z: [2.4, 4.6] },
  { x: [-4.5, 4.5], z: [5.2, 7.4] },
  { x: [6, 14], z: [2.4, 4.6] },
  { x: [-4.5, 4.5], z: [-13.0, -11.4] },
];

const INSPECTION_PAD_DEPTH = 2.6;
const INSPECTION_PAD_HALF_W = 1.7;
const INSPECTION_PAD_ATRIUM = 2.2;

function zoneInspectionPad(zoneId) {
  const zone = getLabZone(zoneId);
  const [cx, cz] = zoneCenterToScene(zone.center);
  const zd = zone.size[1];
  const innerZ = cz < 0 ? cz + zd / 2 : cz - zd / 2;
  const dir = cz < 0 ? -1 : 1;
  const zAtrium = innerZ - dir * INSPECTION_PAD_ATRIUM;
  const zZone = innerZ + dir * INSPECTION_PAD_DEPTH;
  return {
    x: [cx - INSPECTION_PAD_HALF_W, cx + INSPECTION_PAD_HALF_W],
    z: [Math.min(zAtrium, zZone), Math.max(zAtrium, zZone)],
  };
}

/** Zone-interior inspection pads (XZ rects reaching into each zone). */
export function inspectionPads() {
  return LAB_ZONE_IDS.map(zoneInspectionPad);
}

/** All walkable XZ rects: base rects + inspection pads (pre-obstacle). */
export function walkableRects() {
  return [...LAB_WALKABLE_RECTS, ...inspectionPads()];
}

// ---------------------------------------------------------------------------
// AABB helpers — bounds are { min:[x,y,z], max:[x,y,z] }
// ---------------------------------------------------------------------------

export function pointInAABB(point, aabb) {
  return (
    point[0] >= aabb.min[0] && point[0] <= aabb.max[0] &&
    point[1] >= aabb.min[1] && point[1] <= aabb.max[1] &&
    point[2] >= aabb.min[2] && point[2] <= aabb.max[2]
  );
}

export function aabbIntersectsAABB(a, b) {
  return (
    a.min[0] <= b.max[0] && a.max[0] >= b.min[0] &&
    a.min[1] <= b.max[1] && a.max[1] >= b.min[1] &&
    a.min[2] <= b.max[2] && a.max[2] >= b.min[2]
  );
}

/** True when `inner` is fully contained in `outer`. */
export function aabbInsideAABB(inner, outer, epsilon = 0) {
  return (
    inner.min[0] >= outer.min[0] - epsilon && inner.max[0] <= outer.max[0] + epsilon &&
    inner.min[1] >= outer.min[1] - epsilon && inner.max[1] <= outer.max[1] + epsilon &&
    inner.min[2] >= outer.min[2] - epsilon && inner.max[2] <= outer.max[2] + epsilon
  );
}

/** Inflate an AABB by `pad` on every axis. */
export function inflateAABB(aabb, pad) {
  return {
    min: aabb.min.map((v) => v - pad),
    max: aabb.max.map((v) => v + pad),
  };
}

/**
 * 3D segment ↔ AABB intersection (slab method). For clearance checks,
 * inflate the AABB by the desired radius first — segment∩inflated-AABB
 * approximates a capsule-vs-AABB test conservatively at corners.
 */
export function aabbIntersectsSegment(aabb, p0, p1) {
  const d = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  let tmin = 0;
  let tmax = 1;
  for (let i = 0; i < 3; i++) {
    const o = p0[i];
    const dir = d[i];
    if (Math.abs(dir) < 1e-12) {
      if (o < aabb.min[i] || o > aabb.max[i]) return false;
    } else {
      let t1 = (aabb.min[i] - o) / dir;
      let t2 = (aabb.max[i] - o) / dir;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return false;
    }
  }
  return true;
}

/**
 * Per-axis overlap depths between two AABBs: [ox, oy, oz] where each value
 * is min(max) - max(min) on that axis (negative = separated gap). The two
 * boxes intersect iff ALL three values are > 0. Callers choose their own
 * epsilon semantics (fitEpsilon for footprints, strict >0 for inflated
 * keep-outs, clearance radii via inflateAABB first).
 */
export function aabbAxisOverlaps(a, b) {
  return [0, 1, 2].map(
    (i) => Math.min(a.max[i], b.max[i]) - Math.max(a.min[i], b.min[i]),
  );
}

/** True when every axis overlap exceeds `eps` (strict interior intersection). */
export function aabbOverlapsBeyond(a, b, eps) {
  return aabbAxisOverlaps(a, b).every((o) => o > eps);
}

/** True when the boxes intersect with positive area/volume (touching faces don't count). */
export function aabbOverlapsPositive(a, b, eps = 1e-6) {
  return aabbOverlapsBeyond(a, b, eps);
}

/** AABB vs sphere (center + radius). */
export function aabbIntersectsSphere(aabb, center, radius) {
  let distSq = 0;
  for (let i = 0; i < 3; i++) {
    const v = center[i];
    const lo = aabb.min[i];
    const hi = aabb.max[i];
    const d = v < lo ? lo - v : v > hi ? v - hi : 0;
    distSq += d * d;
  }
  return distSq <= radius * radius;
}

/** Convenience: staging sphere as an AABB-free predicate. */
export function aabbIntersectsStaging(aabb, radiusM = STAGING_RADIUS_M) {
  return aabbIntersectsSphere(aabb, STAGING_POSITION, radiusM);
}

// ---------------------------------------------------------------------------
// Zone footprint AABBs (scene coords)
// ---------------------------------------------------------------------------

/**
 * Zone footprint AABB in scene coords: { min:[x,0,z], max:[x,ceiling,z] }.
 * Y is unbounded below floor here — callers combine with vertical checks.
 * Returns full 3D AABB with y spanning the lab shell for convenience.
 */
export function zoneFootprintAABB(zoneId) {
  const zone = getLabZone(zoneId);
  const [cx, cz] = zoneCenterToScene(zone.center);
  const [w, d] = zone.size;
  return {
    min: [cx - w / 2, 0, cz - d / 2],
    max: [cx + w / 2, LAB_SHELL.ceilingHeight, cz + d / 2],
  };
}

/** Zone footprint inset by `insetM` per side (XZ only, y unchanged). */
export function zoneFootprintInsetAABB(zoneId, insetM) {
  const aabb = zoneFootprintAABB(zoneId);
  return {
    min: [aabb.min[0] + insetM, aabb.min[1], aabb.min[2] + insetM],
    max: [aabb.max[0] - insetM, aabb.max[1], aabb.max[2] - insetM],
  };
}

/** Rect (XZ) → 3D AABB spanning the lab shell height. */
export function rectToAABB(rect) {
  return {
    min: [rect.x[0], 0, rect.z[0]],
    max: [rect.x[1], LAB_SHELL.ceilingHeight, rect.z[1]],
  };
}

/**
 * Central atrium band — the open floor between the four atrium-facing zone
 * edges. Derived from LAB_WALKABLE_RECTS atrium + spine rects; used by the
 * bounds gate to flag zone shells bleeding into the atrium.
 */
export const ATRIUM_BAND_AABB = {
  min: [-4.6, 0, -4.0],
  max: [4.6, LAB_SHELL.ceilingHeight, 4.0],
};
