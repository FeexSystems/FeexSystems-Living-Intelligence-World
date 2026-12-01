import { describe, it, expect } from "vitest";
import {
  getLabZoneEvidence,
  getLabCharacterEvidence,
  getLabRegistryRevision,
  isLabProjectionStale,
  LAB_ZONE_WORLD_LINKS,
} from "@/lib/lab/lab-world-model";
import { LAB_ZONE_IDS } from "@/lib/lab/lab-zone-graph";
import { LAB_ASSET_FILES, LAB_ASSET_SHA256, LAB_ZONE_ASSETS } from "@/lib/lab/lab-manifest";
import { getWorlds } from "@/landing/world/WorldModel";

describe("lab-world-model projection", () => {
  it("every zone has at least one canonical world link", () => {
    const worldIds = new Set(getWorlds().map((w) => w.id));
    for (const zoneId of LAB_ZONE_IDS) {
      const links = LAB_ZONE_WORLD_LINKS[zoneId];
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) {
        expect(worldIds.has(link.worldId)).toBe(true);
      }
    }
  });

  it("zone evidence refs trace to canonical world evidence", () => {
    for (const zoneId of LAB_ZONE_IDS) {
      const refs = getLabZoneEvidence(zoneId);
      const worldRefs = refs.filter((r) => r.kind === "world");
      expect(worldRefs.length).toBeGreaterThan(0);
      for (const ref of worldRefs) {
        // Every world ref must carry provenance fields from the registry.
        expect(ref.evidenceClass).toBeTruthy();
        expect(ref.source).toBeTruthy();
        expect(typeof ref.verified).toBe("boolean");
      }
    }
  });

  it("zone asset refs resolve through the pinned prop registries", () => {
    for (const zoneId of LAB_ZONE_IDS) {
      const asset = getLabZoneEvidence(zoneId).find((r) => r.kind === "asset");
      expect(asset).toBeDefined();
      const assetId = LAB_ZONE_ASSETS[zoneId]!;
      expect(assetId, `${zoneId} has no prop binding`).toBeTruthy();
      // The prop is tracked and its digest recorded, so the ref must resolve
      // to ASSET_PINNED — never CANONICAL, never UNAVAILABLE.
      expect(asset!.id).toBe(assetId);
      expect(asset!.evidenceClass).toBe("ASSET_PINNED");
      expect(asset!.verified).toBe(true);
      expect(asset!.verificationScope).toBe("bytes-only");
      expect(asset!.reference).toBe(LAB_ASSET_SHA256[assetId]);
      expect(asset!.reference).toMatch(/^[0-9a-f]{64}$/);
      expect(asset!.url).toBe(LAB_ASSET_FILES[assetId].src);
    }
  });

  it("character evidence is bytes-pinned, not CANONICAL, before visual sign-off", () => {
    const ref = getLabCharacterEvidence();
    expect(ref.kind).toBe("asset");
    // A content hash proves the bytes only; art approval is still pending.
    expect(ref.evidenceClass).toBe("ASSET_PINNED");
    expect(ref.verified).toBe(true);
    expect(ref.verificationScope).toBe("bytes-only");
    expect(ref.reference).toMatch(/^[0-9a-f]{64}$/);
  });

  it("registry revision is deterministic and not stale at baseline", () => {
    const r1 = getLabRegistryRevision();
    const r2 = getLabRegistryRevision();
    expect(r1).toBe(r2);
    expect(r1).toMatch(/^wm-[0-9a-f]{8}$/);
    expect(isLabProjectionStale()).toBe(false);
  });
});
