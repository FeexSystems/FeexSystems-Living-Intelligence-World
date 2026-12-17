import { describe, expect, it } from "vitest";
import {
  LAB_HUMANOID_STAGING,
  LAB_SHELL,
  LAB_ZONES,
  getLabZone,
  zoneCenterToScene,
  zoneSizeToScene,
} from "./lab-zones";

/**
 * Canonical registry invariants (llms.txt §12.1 / Gate 1). The zone table
 * is the machine contract mirrored by scripts/authoring/build_feex_sorl_zones.py
 * — these tests pin the values every consumer relies on.
 */

const SHELL_HALF = LAB_SHELL.width / 2;
const FP_TOLERANCE = 1e-6;

describe("lab-zones canonical registry", () => {
  it("contains exactly seven unique zones", () => {
    expect(LAB_ZONES).toHaveLength(7);
    expect(new Set(LAB_ZONES.map((zone) => zone.id)).size).toBe(7);
  });

  it("keeps the documented shell dimensions", () => {
    expect(LAB_SHELL.width).toBe(30);
    expect(LAB_SHELL.depth).toBe(30);
    expect(LAB_SHELL.ceilingHeight).toBe(5.5);
  });

  it("uses positive dimensions, unique shorts, and cardinal facing", () => {
    for (const zone of LAB_ZONES) {
      expect(zone.size[0]).toBeGreaterThan(0);
      expect(zone.size[1]).toBeGreaterThan(0);
      expect(zone.center.every(Number.isFinite)).toBe(true);
      expect([0, 180]).toContain(zone.faceDeg);
      expect(zone.signature.length).toBeGreaterThan(0);
    }
    expect(new Set(LAB_ZONES.map((zone) => zone.short)).size).toBe(
      LAB_ZONES.length,
    );
    expect(new Set(LAB_ZONES.map((zone) => zone.signature)).size).toBe(
      LAB_ZONES.length,
    );
  });

  it("keeps every zone footprint inside the shell bounds", () => {
    // The observation gallery is a documented exception: its north edge
    // lands exactly on the shell wall (balcony strip), so the bound is
    // inclusive within float tolerance.
    for (const zone of LAB_ZONES) {
      const [cx, cy] = zone.center;
      const [w, d] = zone.size;
      expect(Math.abs(cx) + w / 2).toBeLessThanOrEqual(
        SHELL_HALF + FP_TOLERANCE,
      );
      expect(Math.abs(cy) + d / 2).toBeLessThanOrEqual(
        SHELL_HALF + FP_TOLERANCE,
      );
    }
  });

  it("places humanoid staging inside the humanoid-bay footprint", () => {
    const bay = getLabZone("humanoid-bay");
    // Scene coords [x, 0, z] → floor coords [x, -z].
    const floorX = LAB_HUMANOID_STAGING[0];
    const floorY = -LAB_HUMANOID_STAGING[2];
    expect(Math.abs(floorX - bay.center[0])).toBeLessThanOrEqual(
      bay.size[0] / 2,
    );
    expect(Math.abs(floorY - bay.center[1])).toBeLessThanOrEqual(
      bay.size[1] / 2,
    );
  });
});

describe("lab coordinate conversion", () => {
  it("zoneCenterToScene maps floor [x, y] to scene [x, -y]", () => {
    expect(zoneCenterToScene([3, -4])).toEqual([3, 4]);
    expect(zoneCenterToScene([0, 13.4])).toEqual([0, -13.4]);
  });

  it("round-trips floor → scene → floor", () => {
    for (const zone of LAB_ZONES) {
      const scene = zoneCenterToScene(zone.center);
      expect(scene[0]).toBeCloseTo(zone.center[0], 10);
      expect(-scene[1]).toBeCloseTo(zone.center[1], 10);
    }
  });

  it("zoneSizeToScene preserves footprint extents", () => {
    expect(zoneSizeToScene([9, 8])).toEqual([9, 8]);
  });

  it("getLabZone throws on an unknown zone id", () => {
    expect(() => getLabZone("not-a-zone" as never)).toThrow(
      /unknown lab zone/,
    );
  });
});
