/**
 * lab-keepouts.test.mjs — parity test asserting the duplicated scene
 * contract in scripts/authoring/lib/lab-keepouts.mjs matches the canonical
 * TS sources (spec .claude/specs/feex-sorl-env-fit, task 1.4).
 * Parses TS sources as text — authoring cannot import client runtime deps.
 * Runs under the `authoring` vitest project (node environment).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LAB_ZONES,
  LAB_ZONE_IDS,
  LAB_SHELL,
  LAB_SHELL_AABB,
  STAGING_POSITION,
  STAGING_RADIUS_M,
  STAGING_SPHERE,
  LAB_WALKABLE_RECTS,
  walkableRects,
  inspectionPads,
  labWaypoints,
  sightlineSegments,
  SIGHTLINE_SEGMENTS,
  zoneCenterToScene,
  zoneFootprintAABB,
  zoneFootprintInsetAABB,
  pointInAABB,
  aabbIntersectsAABB,
  aabbInsideAABB,
  aabbIntersectsSegment,
  aabbIntersectsSphere,
  inflateAABB,
  rectToAABB,
  aabbAxisOverlaps,
  aabbOverlapsBeyond,
  aabbOverlapsPositive,
  ATRIUM_BAND_AABB,
} from "./lab-keepouts.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLIENT = path.resolve(HERE, "..", "..", "..", "client");
const src = (p) => readFileSync(path.join(CLIENT, p), "utf8");

const zonesSrc = src("lib/lab/lab-zones.ts");
const navSrc = src("lib/lab/lab-navigation.ts");
const graphSrc = src("lib/lab/lab-zone-graph.ts");
const rigSrc = src("components/sovereign/lab/SorlCameraRig.tsx");

/** Pull every `{ id: "...", ... }` zone literal out of lab-zones.ts. */
function parseZones(source) {
  const out = [];
  const re = /id:\s*"([^"]+)"[\s\S]*?center:\s*\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\][\s\S]*?size:\s*\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\][\s\S]*?faceDeg:\s*(-?\d+)/g;
  let m;
  while ((m = re.exec(source))) {
    out.push({
      id: m[1],
      center: [Number(m[2]), Number(m[3])],
      size: [Number(m[4]), Number(m[5])],
      faceDeg: Number(m[6]),
    });
  }
  return out;
}

function parseNumberConst(source, name) {
  const m = source.match(new RegExp(`${name}\\s*[:=]\\s*(-?[\\d.]+)`));
  return m ? Number(m[1]) : null;
}

function parseTriplet(source, name) {
  const m = source.match(new RegExp(`${name}[\\s\\S]*?\\[\\s*(-?[\\d.]+)\\s*,\\s*(-?[\\d.]+)\\s*,\\s*(-?[\\d.]+)\\s*,?\\s*\\]`));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

describe("lab-keepouts parity with canonical TS sources", () => {
  it("LAB_ZONES match lab-zones.ts exactly", () => {
    const canonical = parseZones(zonesSrc);
    expect(canonical.length).toBe(LAB_ZONES.length);
    for (const z of canonical) {
      const dup = LAB_ZONES.find((d) => d.id === z.id);
      expect(dup, `missing zone ${z.id}`).toBeTruthy();
      expect(dup.center).toEqual(z.center);
      expect(dup.size).toEqual(z.size);
      expect(dup.faceDeg).toBe(z.faceDeg);
    }
    expect(LAB_ZONE_IDS).toEqual(canonical.map((z) => z.id));
  });

  it("LAB_SHELL matches lab-zones.ts LAB_SHELL", () => {
    expect(LAB_SHELL.width).toBe(parseNumberConst(zonesSrc, "width"));
    expect(LAB_SHELL.depth).toBe(parseNumberConst(zonesSrc, "depth"));
    expect(LAB_SHELL.ceilingHeight).toBe(parseNumberConst(zonesSrc, "ceilingHeight"));
    expect(LAB_SHELL_AABB).toEqual({
      min: [-15, 0, -15],
      max: [15, 5.5, 15],
    });
  });

  it("staging position matches LAB_HUMANOID_STAGING", () => {
    expect(parseTriplet(zonesSrc, "LAB_HUMANOID_STAGING")).toEqual(STAGING_POSITION);
    expect(STAGING_SPHERE.center).toEqual(STAGING_POSITION);
    expect(STAGING_SPHERE.radiusM).toBe(STAGING_RADIUS_M);
    expect(STAGING_RADIUS_M).toBe(0.8);
  });

  it("zoneCenterToScene reproduces (x,y) -> (x,-y)", () => {
    expect(zoneCenterToScene([-10, 7])).toEqual([-10, -7]);
    expect(zoneCenterToScene([0, -8.6])).toEqual([0, 8.6]);
  });

  it("LAB_WALKABLE_RECTS match lab-navigation.ts", () => {
    // Extract each `{ x: [a, b], z: [c, d] }` literal in order.
    const re = /\{\s*x:\s*\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]\s*,\s*z:\s*\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]\s*\}/g;
    const canonical = [];
    let m;
    while ((m = re.exec(navSrc))) {
      canonical.push({ x: [Number(m[1]), Number(m[2])], z: [Number(m[3]), Number(m[4])] });
    }
    // The file may contain other rect literals (obstacle/inspection code);
    // LAB_WALKABLE_RECTS is the first contiguous block — take the first 12.
    expect(canonical.length).toBeGreaterThanOrEqual(LAB_WALKABLE_RECTS.length);
    expect(LAB_WALKABLE_RECTS).toEqual(canonical.slice(0, LAB_WALKABLE_RECTS.length));
  });

  it("inspection pad constants match lab-navigation.ts", () => {
    expect(parseNumberConst(navSrc, "INSPECTION_PAD_DEPTH")).toBe(2.6);
    expect(parseNumberConst(navSrc, "INSPECTION_PAD_HALF_W")).toBe(1.7);
    expect(parseNumberConst(navSrc, "INSPECTION_PAD_ATRIUM")).toBe(2.2);
    expect(inspectionPads().length).toBe(LAB_ZONE_IDS.length);
    for (const pad of inspectionPads()) {
      expect(pad.x[0]).toBeLessThan(pad.x[1]);
      expect(pad.z[0]).toBeLessThanOrEqual(pad.z[1]);
    }
    expect(walkableRects().length).toBe(
      LAB_WALKABLE_RECTS.length + LAB_ZONE_IDS.length,
    );
  });

  it("waypoints match lab-zone-graph.ts constants and formulas", () => {
    expect(parseNumberConst(graphSrc, "CAM_HEIGHT")).toBe(3.4);
    expect(parseNumberConst(graphSrc, "ZONE_CAM_DISTANCE")).toBe(7.0);
    const wps = labWaypoints();
    expect(wps.overview.position).toEqual([-13.5, 7.2, 10.5]);
    expect(wps.overview.target).toEqual([0, 1.2, -0.5]);
    expect(wps.humanoid.position).toEqual([0, 1.7, 3.2]);
    expect(wps.humanoid.target).toEqual([0, 1.2, -6.8]);
    // Zone waypoint formula: camZ = zz<0 ? zz+zd/2+7 : zz-zd/2-7, y=3.4.
    for (const z of LAB_ZONES) {
      const wp = wps[z.id];
      const [, zz] = zoneCenterToScene(z.center);
      const zd = z.size[1];
      const camZ = zz < 0 ? zz + zd / 2 + 7.0 : zz - zd / 2 - 7.0;
      expect(wp.position).toEqual([z.center[0], 3.4, camZ]);
      expect(wp.target).toEqual([z.center[0], 1.5, zz]);
    }
  });

  it("sightline segments derive from the protected waypoint ids", () => {
    expect(SIGHTLINE_SEGMENTS).toEqual(sightlineSegments());
    expect(sightlineSegments().map((s) => s.id)).toEqual(["humanoid", "overview"]);
    const hum = sightlineSegments().find((s) => s.id === "humanoid");
    expect(hum.camera).toEqual([0, 1.7, 3.2]);
    expect(hum.target).toEqual([0, 1.2, -6.8]);
    const ovr = sightlineSegments().find((s) => s.id === "overview");
    expect(ovr.camera).toEqual([-13.5, 7.2, 10.5]);
    expect(ovr.target).toEqual([0, 1.2, -0.5]);
  });

  it("SorlCameraRig constants referenced by tolerances still hold", () => {
    // INSPECT_DIST drives nothing in keepouts directly, but the manifest's
    // sightlineClearanceM derivation cites it — assert the source value.
    expect(parseNumberConst(rigSrc, "INSPECT_DIST")).toBe(3.4);
    expect(parseNumberConst(rigSrc, "TRAVEL_FOV")).toBe(46);
  });
});

describe("lab-keepouts geometry predicates", () => {
  const box = { min: [0, 0, 0], max: [2, 2, 2] };

  it("pointInAABB / aabbIntersectsAABB / aabbInsideAABB", () => {
    expect(pointInAABB([1, 1, 1], box)).toBe(true);
    expect(pointInAABB([3, 1, 1], box)).toBe(false);
    expect(aabbIntersectsAABB(box, { min: [1, 1, 1], max: [3, 3, 3] })).toBe(true);
    expect(aabbIntersectsAABB(box, { min: [3, 0, 0], max: [4, 1, 1] })).toBe(false);
    expect(aabbInsideAABB({ min: [0.5, 0.5, 0.5], max: [1.5, 1.5, 1.5] }, box)).toBe(true);
    expect(aabbInsideAABB(box, { min: [0.5, 0.5, 0.5], max: [1.5, 1.5, 1.5] })).toBe(false);
  });

  it("aabbIntersectsSegment detects crossings and misses", () => {
    expect(aabbIntersectsSegment(box, [-1, 1, 1], [3, 1, 1])).toBe(true);
    expect(aabbIntersectsSegment(box, [-1, 3, 1], [3, 3, 1])).toBe(false);
    expect(aabbIntersectsSegment(box, [1, 1, 1], [1, 1, 1])).toBe(true);
  });

  it("aabbIntersectsSphere respects radius", () => {
    expect(aabbIntersectsSphere(box, [3, 1, 1], 1.5)).toBe(true);
    expect(aabbIntersectsSphere(box, [3, 1, 1], 0.5)).toBe(false);
  });

  it("inflateAABB and rectToAABB behave", () => {
    expect(inflateAABB(box, 0.5).min).toEqual([-0.5, -0.5, -0.5]);
    const r = rectToAABB({ x: [-1, 1], z: [-2, 2] });
    expect(r.min).toEqual([-1, 0, -2]);
    expect(r.max[1]).toBe(5.5);
  });

  it("aabbAxisOverlaps reports per-axis depths (negative = gap)", () => {
    const a = { min: [0, 0, 0], max: [2, 2, 2] };
    const b = { min: [1, 1, 1], max: [3, 3, 3] };
    expect(aabbAxisOverlaps(a, b)).toEqual([1, 1, 1]);
    const c = { min: [2.5, 0, 0], max: [4, 2, 2] };
    expect(aabbAxisOverlaps(a, c)[0]).toBeCloseTo(-0.5);
  });

  it("aabbOverlapsBeyond / aabbOverlapsPositive epsilon semantics", () => {
    const a = { min: [0, 0, 0], max: [2, 2, 2] };
    const touch = { min: [2, 0, 0], max: [4, 2, 2] }; // face contact only
    expect(aabbOverlapsPositive(a, touch)).toBe(false);
    expect(aabbOverlapsBeyond(a, touch, -0.5)).toBe(true); // negative eps admits contact
    const deep = { min: [1.95, 0, 0], max: [4, 2, 2] };
    expect(aabbOverlapsBeyond(a, deep, 0.1)).toBe(false); // overlap 0.05 < eps
    expect(aabbOverlapsBeyond(a, deep, 0.01)).toBe(true);
  });
});

describe("zoneFootprintAABB", () => {
  it("command-centre footprint matches zone registry", () => {
    // center [-10,7] size [9,8] -> scene center (-10,-7): x[-14.5,-5.5], z[-11,-3]
    const aabb = zoneFootprintAABB("command-centre");
    expect(aabb.min[0]).toBeCloseTo(-14.5);
    expect(aabb.max[0]).toBeCloseTo(-5.5);
    expect(aabb.min[2]).toBeCloseTo(-11);
    expect(aabb.max[2]).toBeCloseTo(-3);
    expect(aabb.min[1]).toBe(0);
    expect(aabb.max[1]).toBe(5.5);
  });

  it("inset shrinks XZ only", () => {
    const aabb = zoneFootprintInsetAABB("humanoid-bay", 0.25);
    // humanoid-bay center (0,8.6) size [9,6] -> scene (0,-8.6): x[-4.5,4.5] z[-11.6,-5.6]
    expect(aabb.min[0]).toBeCloseTo(-4.25);
    expect(aabb.max[0]).toBeCloseTo(4.25);
    expect(aabb.min[2]).toBeCloseTo(-11.35);
    expect(aabb.max[2]).toBeCloseTo(-5.85);
    expect(aabb.min[1]).toBe(0);
    expect(aabb.max[1]).toBe(5.5);
  });

  it("atrium band is a valid AABB inside the shell", () => {
    expect(aabbInsideAABB(ATRIUM_BAND_AABB, LAB_SHELL_AABB)).toBe(true);
  });
});
