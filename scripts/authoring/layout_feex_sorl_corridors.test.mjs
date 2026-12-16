/**
 * layout_feex_sorl_corridors.test.mjs — constraint-solved corridor layout
 * contract (spec feex-sorl-env-fit task 1.8; replaces the v1 hand-placed
 * atrium-edge runs from feex-sorl-env-assets). Node env, authoring project.
 */

import { describe, it, expect } from "vitest";
import {
  buildCorridorRuns,
  solveCorridorLayout,
  acceptCandidate,
  moduleWorldAABB,
  MODULE_ASSET,
  MODULE_LOCAL_BOUNDS,
} from "./layout_feex_sorl_corridors.mjs";
import {
  LAB_ZONE_IDS,
  aabbOverlapsPositive,
} from "./lib/lab-keepouts.mjs";

const MAX_SEGMENTS = 40;

describe("moduleWorldAABB", () => {
  it("maps local bounds through yaw correctly", () => {
    const a0 = moduleWorldAABB([10, 0, -5], 0);
    expect(a0.min[0]).toBeCloseTo(10 - 2.25, 6);
    expect(a0.max[0]).toBeCloseTo(10 + 2.25, 6);
    expect(a0.min[1]).toBeCloseTo(0, 6);
    expect(a0.max[1]).toBeCloseTo(3.2, 6);
    expect(a0.min[2]).toBeCloseTo(-5 - 1.2, 6);
    expect(a0.max[2]).toBeCloseTo(-5 + 1.2, 6);
  });

  it("rotY=PI/2 swaps length onto the z axis", () => {
    const a = moduleWorldAABB([0, 0, 0], Math.PI / 2);
    expect(a.max[0] - a.min[0]).toBeCloseTo(2.4, 6); // width along x
    expect(a.max[2] - a.min[2]).toBeCloseTo(4.5, 6); // length along z
  });
});

describe("solveCorridorLayout", () => {
  const doc = solveCorridorLayout();
  const runs = doc.runs;
  const total = runs.reduce((n, r) => n + r.segments.length, 0);

  it("emits manifest-shaped runs with canonical zoneIds", () => {
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs) {
      expect(run.asset).toBe(MODULE_ASSET);
      expect(LAB_ZONE_IDS).toContain(run.zoneId);
      expect(typeof run.kind).toBe("string");
      expect(run.envelope.min).toHaveLength(3);
      expect(run.envelope.max).toHaveLength(3);
      expect(run.segments.length).toBeGreaterThan(0);
      for (const seg of run.segments) {
        expect(seg.offset).toHaveLength(3);
        expect(typeof seg.rotY).toBe("number");
      }
    }
  });

  it("only accepts segments that satisfy every keep-out constraint", () => {
    for (const run of runs) {
      for (const seg of run.segments) {
        const aabb = moduleWorldAABB(seg.offset, seg.rotY);
        expect(
          acceptCandidate(aabb, run.zoneId, run.kind),
          `${run.runId} segment ${JSON.stringify(seg.offset)} must pass acceptCandidate`,
        ).toBeNull();
      }
    }
  });

  it("envelope AABB contains every accepted segment AABB", () => {
    for (const run of runs) {
      for (const seg of run.segments) {
        const a = moduleWorldAABB(seg.offset, seg.rotY);
        for (let i = 0; i < 3; i++) {
          expect(a.min[i]).toBeGreaterThanOrEqual(run.envelope.min[i] - 1e-6);
          expect(a.max[i]).toBeLessThanOrEqual(run.envelope.max[i] + 1e-6);
        }
      }
    }
  });

  it("never overlaps two accepted segments", () => {
    const boxes = [];
    for (const run of runs) {
      for (const seg of run.segments) {
        boxes.push({ id: `${run.runId}`, aabb: moduleWorldAABB(seg.offset, seg.rotY) });
      }
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        expect(
          aabbOverlapsPositive(boxes[i].aabb, boxes[j].aabb),
          `${boxes[i].id} overlaps ${boxes[j].id}`,
        ).toBe(false);
      }
    }
  });

  it("audits every rejection with runId, candidate and reason", () => {
    expect(doc.rejected.length).toBeGreaterThan(0);
    for (const r of doc.rejected) {
      expect(typeof r.runId).toBe("string");
      expect(LAB_ZONE_IDS).toContain(r.zoneId);
      expect(r.candidate.offset).toHaveLength(3);
      expect(typeof r.candidate.rotY).toBe("number");
      expect(typeof r.reason).toBe("string");
      expect(r.reason.length).toBeGreaterThan(0);
    }
    // Candidates considered but absent from both lists would be a silent drop.
    expect(doc.totals.rejected).toBe(doc.rejected.length);
  });

  it("stays within the 40-segment budget", () => {
    expect(total).toBeLessThanOrEqual(MAX_SEGMENTS);
    expect(doc.totals.segments).toBe(total);
  });

  it("declares the canonical module local bounds", () => {
    expect(MODULE_LOCAL_BOUNDS.min).toEqual([-2.25, 0, -1.2]);
    expect(MODULE_LOCAL_BOUNDS.max).toEqual([2.25, 3.2, 1.2]);
  });

  it("is deterministic and matches the golden snapshot", () => {
    const again = solveCorridorLayout();
    expect(again).toEqual(doc);
    // Golden: constraint-solved layout yields 5 runs / 8 segments.
    // Bump deliberately when candidate generation or tolerances change.
    expect(doc.totals.runs).toBe(5);
    expect(doc.totals.segments).toBe(8);
    expect(doc.runs.map((r) => r.runId)).toEqual([
      "command-centre-zone-return-back-wall",
      "ai-research-zone-return-back-wall",
      "robotics-sim-zone-return-back-wall",
      "engineering-workshop-zone-return-back-wall",
      "observation-gallery-portal-flank-inside-edge",
    ]);
  });
});

describe("buildCorridorRuns (back-compat surface)", () => {
  it("returns the run subset in manifest shape", () => {
    const runs = buildCorridorRuns();
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs) {
      expect(run.asset).toBe(MODULE_ASSET);
      expect(LAB_ZONE_IDS).toContain(run.zoneId);
      expect(run.segments.length).toBeGreaterThan(0);
    }
  });
});
