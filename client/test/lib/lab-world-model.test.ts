import { describe, it, expect } from "vitest";
import {
  getLabZoneEvidence,
  getLabCharacterEvidence,
  getLabRegistryRevision,
  isLabProjectionStale,
  LAB_ZONE_WORLD_LINKS,
} from "@/lib/lab/lab-world-model";
import { LAB_ZONE_IDS } from "@/lib/lab/lab-zone-graph";
import { LAB_ASSET_FILES, LAB_ASSET_SHA256, LAB_ENV_ASSETS, LAB_ENV_ZONE_PLACEMENTS, LAB_ZONE_ASSETS } from "@/lib/lab/lab-manifest";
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

  it("zone asset refs resolve through the pinned prop/env registries", () => {
    for (const zoneId of LAB_ZONE_IDS) {
      const asset = getLabZoneEvidence(zoneId).find((r) => r.kind === "asset");
      expect(asset).toBeDefined();
      const propId = LAB_ZONE_ASSETS[zoneId];
      const envShell = LAB_ENV_ZONE_PLACEMENTS.find(
        (p) => p.zoneId === zoneId && LAB_ENV_ASSETS[p.asset]?.kind === "zone-shell",
      )?.asset;
      if (propId) {
        // Tripo prop binding — pinned bytes.
        expect(asset!.id).toBe(propId);
        expect(asset!.evidenceClass).toBe("ASSET_PINNED");
        expect(asset!.verified).toBe(true);
        expect(asset!.verificationScope).toBe("bytes-only");
        expect(asset!.reference).toBe(LAB_ASSET_SHA256[propId]);
        expect(asset!.reference).toMatch(/^[0-9a-f]{64}$/);
        expect(asset!.url).toBe(LAB_ASSET_FILES[propId].src);
      } else if (envShell) {
        // Env-fit zone shell — pinned bytes.
        expect(asset!.id).toBe(envShell);
        expect(asset!.evidenceClass).toBe("ASSET_PINNED");
        expect(asset!.verified).toBe(true);
        expect(asset!.verificationScope).toBe("bytes-only");
        expect(asset!.reference).toBe(LAB_ASSET_SHA256[envShell]);
        expect(asset!.reference).toMatch(/^[0-9a-f]{64}$/);
        expect(asset!.url).toBe(LAB_ENV_ASSETS[envShell].src);
      } else {
        // No shell promoted for this zone (env-fit exclusions) — honest miss.
        expect(asset!.evidenceClass).toBe("UNAVAILABLE");
        expect(asset!.verified).toBe(false);
      }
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
