import { describe, it, expect } from "vitest";
import { LAB_ZONE_AMBIENCE } from "@/lib/lab/lab-ambience";
import { LAB_ZONE_PROPS, LAB_ASSET_FILES } from "@/lib/lab/lab-manifest";
import { LAB_ZONE_IDS } from "@/lib/lab/lab-zone-graph";

describe("lab ambience manifest (spec §6)", () => {
  it("covers every contract zone", () => {
    expect(Object.keys(LAB_ZONE_AMBIENCE).sort()).toEqual([...LAB_ZONE_IDS].sort());
  });

  it("references only assets that exist and are placed in that zone", () => {
    for (const zoneId of LAB_ZONE_IDS) {
      const placed = LAB_ZONE_PROPS[zoneId] ?? [];
      const counts = new Map<string, number>();
      for (const p of placed) counts.set(p.asset, (counts.get(p.asset) ?? 0) + 1);

      for (const spec of LAB_ZONE_AMBIENCE[zoneId].props) {
        expect(LAB_ASSET_FILES[spec.asset], `${zoneId}:${spec.asset}`).toBeDefined();
        const nth = spec.nth ?? 0;
        expect(nth, `${zoneId}:${spec.asset} nth`).toBeLessThan(counts.get(spec.asset) ?? 0);
      }
    }
  });

  it("keeps particle budgets small enough for one draw call per zone", () => {
    for (const zoneId of LAB_ZONE_IDS) {
      expect(LAB_ZONE_AMBIENCE[zoneId].particles).toBeLessThanOrEqual(48);
    }
  });
});
