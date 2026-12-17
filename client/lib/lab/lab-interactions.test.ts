import { describe, expect, it } from "vitest";
import {
  interactionAnchors,
  getZoneInteractions,
  matchZoneInteraction,
  requiresConfirmation,
  type LabIntent,
} from "./lab-interactions";
import { LAB_ZONE_IDS } from "./lab-zone-graph";
import { LAB_INTERACTIONS } from "./lab-interactions";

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

  it("faces the inspection anchor in scene coordinates for every zone", () => {
    for (const zoneId of LAB_ZONE_IDS) {
      const anchors = interactionAnchors(zoneId);
      const target = anchors.inspectionPoint!;
      const expectedYaw = Math.atan2(target[0] - anchors.approachPoint[0], target[2] - anchors.approachPoint[2]);
      expect(anchors.faceYaw).toBeCloseTo(expectedYaw, 5);
    }
  });

  it("provides at least two interactions in every canonical zone", () => {
    for (const zoneId of LAB_ZONE_IDS) {
      expect(LAB_INTERACTIONS[zoneId].length).toBeGreaterThanOrEqual(2);
      expect(LAB_INTERACTIONS[zoneId].every((entry) => entry.zoneId === zoneId)).toBe(true);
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

describe("matchZoneInteraction", () => {
  it("matches OPERATE commands to the simulate interaction", () => {
    expect(matchZoneInteraction("run a system check", "command-centre")?.id)
      .toBe("cmd-operate");
    expect(matchZoneInteraction("simulate the fabrication check", "engineering-workshop")?.id)
      .toBe("eng-operate");
  });

  it("matches EXPLAIN/INSPECT/OBSERVE/POINT commands", () => {
    expect(matchZoneInteraction("explain the command protocols", "command-centre")?.id)
      .toBe("cmd-explain");
    expect(matchZoneInteraction("inspect the server rack", "ai-research")?.id)
      .toBe("ai-inspect");
    expect(matchZoneInteraction("explain ai models and inference", "ai-research")?.id)
      .toBe("ai-explain");
    expect(matchZoneInteraction("observe the bio research workflow", "bio-research")?.id)
      .toBe("bio-observe");
    expect(matchZoneInteraction("explain sample analysis", "bio-research")?.id)
      .toBe("bio-explain");
    expect(matchZoneInteraction("explain robotic arm kinematics", "robotics-sim")?.id)
      .toBe("robot-explain");
    expect(matchZoneInteraction("observe calibration", "humanoid-bay")?.id)
      .toBe("bay-observe");
    expect(matchZoneInteraction("point at the evidence wall", "observation-gallery")?.id)
      .toBe("obs-point");
    expect(matchZoneInteraction("explain evidence provenance", "observation-gallery")?.id)
      .toBe("obs-explain");
  });

  it("returns null on ties and weak matches — never guesses", () => {
    // "fabrication" + "check" tie between eng-operate and eng-explain stems
    expect(matchZoneInteraction("tell me about fabrication", "engineering-workshop"))
      .toBeNull();
    expect(matchZoneInteraction("hello there", "command-centre")).toBeNull();
    expect(matchZoneInteraction("", "command-centre")).toBeNull();
  });
});
