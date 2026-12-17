import { describe, expect, it } from "vitest";
import {
  LAB_ENV_ASSETS,
  LAB_ENV_CORRIDOR_RUNS,
  LAB_ENV_ZONE_PLACEMENTS,
} from "./lab-manifest";
import { LAB_ZONES, type LabZoneId } from "./lab-zones";

/**
 * lab-manifest env registry invariants — Gate 5 evidence.
 *
 * Codifies the *honest* coverage state so it cannot silently regress:
 * five zones carry promoted env shells; ai-research and bio-research are
 * DOCUMENTED exclusions from the donor pipeline
 * (assets/feex-sorl/env/staging/env-normalization-manifest.candidate.json —
 * coverage-gate failures, not oversights). Any change to this coverage
 * must update this test deliberately.
 */

const ZONE_IDS = new Set<LabZoneId>(LAB_ZONES.map((z) => z.id));

/** Zones with a promoted zone-shell placement. */
const SHELL_COVERED = new Set<LabZoneId>([
  "command-centre",
  "engineering-workshop",
  "humanoid-bay",
  "robotics-sim",
  "observation-gallery",
]);

/** Documented donor-pipeline exclusions (see normalization manifest). */
const SHELL_EXCLUDED: ReadonlySet<LabZoneId> = new Set([
  "ai-research",
  "bio-research",
]);

const BUDGETS = {
  "zone-shell": { maxTriangles: 120_000, maxBytes: 2 * 1024 * 1024 },
  prop: { maxTriangles: 20_000, maxBytes: 600 * 1024 },
  "corridor-module": { maxTriangles: 8_000, maxBytes: 350 * 1024 },
} as const;

describe("LAB_ENV_ASSETS registry", () => {
  it("every entry stays inside its declared kind budget and env path", () => {
    for (const [key, asset] of Object.entries(LAB_ENV_ASSETS)) {
      expect(asset.src, key).toMatch(/^\/models\/feex-sorl\/env\/.+\.glb$/);
      const budget = BUDGETS[asset.kind];
      expect(asset.maxTriangles, key).toBeLessThanOrEqual(budget.maxTriangles);
      expect(asset.maxBytes, key).toBeLessThanOrEqual(budget.maxBytes);
      if (asset.zoneId) expect(ZONE_IDS.has(asset.zoneId), key).toBe(true);
    }
  });

  it("zone-shell coverage matches the documented exclusion set exactly", () => {
    const shellZones = new Set<LabZoneId>();
    for (const [key, asset] of Object.entries(LAB_ENV_ASSETS)) {
      if (asset.kind === "zone-shell" && asset.zoneId) {
        shellZones.add(asset.zoneId);
        // key must follow the env-shell-<zone> convention
        expect(key).toBe(`env-shell-${asset.zoneId}`);
      }
    }
    expect(shellZones).toEqual(SHELL_COVERED);
    // Every zone is either shell-covered or a documented exclusion —
    // no third, silent state.
    for (const z of LAB_ZONES) {
      const covered = shellZones.has(z.id);
      const excluded = SHELL_EXCLUDED.has(z.id);
      expect(covered !== excluded, `${z.id} shell state`).toBe(true);
    }
  });
});

describe("LAB_ENV_ZONE_PLACEMENTS / LAB_ENV_CORRIDOR_RUNS", () => {
  it("every placement references a registered asset of the right kind", () => {
    for (const p of LAB_ENV_ZONE_PLACEMENTS) {
      const asset = LAB_ENV_ASSETS[p.asset];
      expect(asset, `placement ${p.asset}`).toBeDefined();
      expect(ZONE_IDS.has(p.zoneId), `placement zone ${p.zoneId}`).toBe(true);
      // Shell placements anchor at zone centre; props may offset.
      if (asset.kind === "zone-shell") {
        expect(p.offset, `shell offset ${p.asset}`).toEqual([0, 0, 0]);
        expect(p.zoneId).toBe(asset.zoneId);
      }
    }
  });

  it("every corridor run references a corridor-module asset", () => {
    for (const run of LAB_ENV_CORRIDOR_RUNS) {
      const asset = LAB_ENV_ASSETS[run.asset];
      expect(asset?.kind, `run asset ${run.asset}`).toBe("corridor-module");
      expect(ZONE_IDS.has(run.zoneId), `run zone ${run.zoneId}`).toBe(true);
      expect(run.segments.length).toBeGreaterThan(0);
      for (const seg of run.segments) {
        expect(seg.offset).toHaveLength(3);
      }
    }
  });

  it("corridor segments stay inside the 30x30 lab shell", () => {
    // Scene coords: |x|,|z| <= 15 (perimeter walls). Corridor modules are
    // ~4.5 m long; keep segment origins comfortably inside.
    for (const run of LAB_ENV_CORRIDOR_RUNS) {
      for (const seg of run.segments) {
        expect(Math.abs(seg.offset[0]), `${run.zoneId} x`).toBeLessThan(14);
        expect(Math.abs(seg.offset[2]), `${run.zoneId} z`).toBeLessThan(14);
      }
    }
  });
});
