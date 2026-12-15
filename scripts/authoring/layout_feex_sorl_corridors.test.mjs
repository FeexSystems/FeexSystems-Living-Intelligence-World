/**
 * layout_feex_sorl_corridors.test.mjs — corridor-run layout contract
 * (spec feex-sorl-env-assets task 4.1). Node env, authoring project.
 */

import { describe, it, expect } from "vitest";
import { buildCorridorRuns, CORRIDOR_MODULE } from "./layout_feex_sorl_corridors.mjs";

const LAB_ZONE_IDS = [
  "command-centre", "humanoid-bay", "robotics-sim", "ai-research",
  "bio-research", "engineering-workshop", "observation-gallery",
];
const SHELL_HALF = 15; // 30x30 m footprint -> |x|,|z| <= 15

describe("buildCorridorRuns", () => {
  const runs = buildCorridorRuns();
  const total = runs.reduce((n, r) => n + r.segments.length, 0);

  it("emits manifest-shaped runs with canonical zoneIds", () => {
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs) {
      expect(run.asset).toBe(CORRIDOR_MODULE.asset);
      expect(LAB_ZONE_IDS).toContain(run.zoneId);
      expect(Array.isArray(run.segments)).toBe(true);
      expect(run.segments.length).toBeGreaterThan(0);
      for (const seg of run.segments) {
        expect(seg.offset).toHaveLength(3);
        expect(typeof seg.rotY).toBe("number");
      }
    }
  });

  it("covers every zone's atrium-facing edge", () => {
    const zoneRuns = runs.filter((r) => r.kind === "zone-edge");
    expect(zoneRuns.map((r) => r.zoneId).sort()).toEqual([...LAB_ZONE_IDS].sort());
  });

  it("stays within the 40-segment budget", () => {
    expect(total).toBeLessThanOrEqual(40);
  });

  it("keeps every segment inside the 30x30 m shell", () => {
    for (const run of runs) {
      for (const seg of run.segments) {
        const [x, , z] = seg.offset;
        expect(Math.abs(x)).toBeLessThanOrEqual(SHELL_HALF + 0.01);
        expect(Math.abs(z)).toBeLessThanOrEqual(SHELL_HALF + 0.01);
      }
    }
  });

  it("places corridors atrium-side of zone edges, not inside zones", () => {
    // North zones (faceDeg 180): corridor z must be > zone-edge z
    // (closer to atrium centre z=0). South zones: corridor z < edge z.
    // Spot-check command-centre: edge blender y=3 -> z=-3; corridor z=-1.
    const cc = runs.find((r) => r.zoneId === "command-centre" && r.kind === "zone-edge");
    expect(cc.segments[0].offset[2]).toBeCloseTo(-1, 3);
    const rs = runs.find((r) => r.zoneId === "robotics-sim" && r.kind === "zone-edge");
    expect(rs.segments[0].offset[2]).toBeCloseTo(1, 3);
  });

  it("is deterministic (golden snapshot of segment count + first offsets)", () => {
    const again = buildCorridorRuns();
    expect(again).toEqual(runs);
    expect(total).toBe(11); // 9 zone-edge segments (gallery=3) + 2 ring gaps
  });
});
