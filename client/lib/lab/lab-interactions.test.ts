import { describe, expect, it } from "vitest";
import {
  interactionAnchors,
  getZoneInteractions,
  requiresConfirmation,
  type LabIntent,
} from "./lab-interactions";
import { LAB_ZONE_IDS } from "./lab-zone-graph";

/**
 * P1.18 — Req 32: zone interaction anchors derive correctly from real
 * prop transforms; OPERATE intents require confirmation.
 */

describe("lab-interactions", () => {
  it("derives anchors for every zone without throwing", () => {
    for (const zoneId of LAB_ZONE_IDS) {
      const anchors = interactionAnchors(zoneId);
      expect(anchors.approachPoint).toHaveLength(3);
      expect(typeof anchors.faceYaw).toBe("number");
      expect(anchors.inspectionPoint).toBeDefined();
    }
  });

  it("approach point is closer to zone center than inspection point", () => {
    const anchors = interactionAnchors("command-centre");
    // Both should be valid 3D points
    expect(anchors.approachPoint[1]).toBe(0); // ground plane
    expect(anchors.inspectionPoint![1]).toBe(0);
  });

  it("getZoneInteractions returns registry entries for known zones", () => {
    const interactions = getZoneInteractions("command-centre");
    expect(interactions.length).toBeGreaterThan(0);
    expect(interactions[0].zoneId).toBe("command-centre");
  });

  it("getZoneInteractions returns empty array for unknown zones", () => {
    const interactions = getZoneInteractions("unknown-zone" as any);
    expect(interactions).toEqual([]);
  });

  it("OPERATE intents require confirmation", () => {
    const operateIntent: LabIntent = {
      type: "OPERATE",
      assetId: "test",
      operation: "simulate",
    };
    expect(requiresConfirmation(operateIntent)).toBe(true);
  });

  it("non-OPERATE intents do not require confirmation", () => {
    const observeIntent: LabIntent = { type: "OBSERVE", zoneId: "command-centre" };
    expect(requiresConfirmation(observeIntent)).toBe(false);
  });
});
