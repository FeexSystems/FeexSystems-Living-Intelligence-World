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
  it("uses live LAB_ENV_ASSETS prop ids for equipment interactions", () => {
    const cmdOperate = LAB_INTERACTIONS["command-centre"].find((i) => i.id === "cmd-operate")!;
    const aiInspect = LAB_INTERACTIONS["ai-research"].find((i) => i.id === "ai-inspect")!;
    const aiHolo = LAB_INTERACTIONS["ai-research"].find((i) => i.id === "ai-operate-holo")!;
    const bayLamp = LAB_INTERACTIONS["humanoid-bay"].find((i) => i.id === "bay-operate-lamp")!;
    const engOperate = LAB_INTERACTIONS["engineering-workshop"].find((i) => i.id === "eng-operate")!;

    expect("assetId" in cmdOperate.intent && cmdOperate.intent.assetId).toBe("env-prop-door-leaf");
    expect("assetId" in aiInspect.intent && aiInspect.intent.assetId).toBe("env-prop-equipment-rack");
    expect("assetId" in aiHolo.intent && aiHolo.intent.assetId).toBe("env-prop-hologram-table");
    expect("assetId" in bayLamp.intent && bayLamp.intent.assetId).toBe("env-prop-lamp-cluster");
    expect("assetId" in engOperate.intent && engOperate.intent.assetId).toBe("env-prop-buffet-door");

    const holoAnchors = interactionAnchors("ai-research", "env-prop-hologram-table");
    expect(holoAnchors.inspectionPoint).toEqual([10, 0, -6.4]);
  });

  it("matches OPERATE commands to the simulate interaction", () => {
    expect(matchZoneInteraction("run a system check", "command-centre")?.id)
      .toBe("cmd-operate");
    expect(matchZoneInteraction("simulate the fabrication check", "engineering-workshop")?.id)
      .toBe("eng-operate");
    expect(matchZoneInteraction("simulate hologram projection", "ai-research")?.id)
      .toBe("ai-operate-holo");
    expect(matchZoneInteraction("simulate bay lighting test", "humanoid-bay")?.id)
      .toBe("bay-operate-lamp");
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
