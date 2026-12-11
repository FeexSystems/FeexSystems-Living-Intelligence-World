import { describe, it, expect } from "vitest";
import { detectZoneIntent } from "@/components/sovereign/lab/SorlConversationDock";

/**
 * Zone-intent contract: navigation triggers must be explicit commands.
 * Questions that merely mention a keyword ("the character model",
 * "server-side tools", "what does the drone see?") must NOT move the actor,
 * and negated commands must never navigate.
 */
describe("detectZoneIntent", () => {
  it("detects explicit zone commands", () => {
    expect(detectZoneIntent("take me to the command centre")).toBe("command-centre");
    expect(detectZoneIntent("show the robotics sim")).toBe("robotics-sim");
    expect(detectZoneIntent("walk to the observation gallery")).toBe("observation-gallery");
    expect(detectZoneIntent("open the AI research zone")).toBe("ai-research");
    expect(detectZoneIntent("go to the engineering workshop")).toBe("engineering-workshop");
    expect(detectZoneIntent("visit the humanoid bay")).toBe("humanoid-bay");
  });

  it("does not trigger on negated commands", () => {
    expect(detectZoneIntent("don't go to the command centre")).toBeNull();
    expect(detectZoneIntent("do not navigate to robotics sim")).toBeNull();
    expect(detectZoneIntent("never open the AI research zone")).toBeNull();
    expect(detectZoneIntent("take me anywhere without the command centre")).toBeNull();
  });

  it("ignores ambiguous keyword mentions", () => {
    expect(detectZoneIntent("show me the character model")).toBeNull();
    expect(detectZoneIntent("are there server-side tools?")).toBeNull();
    expect(detectZoneIntent("what does the drone see?")).toBeNull();
    expect(detectZoneIntent("switch to model view")).toBeNull();
  });

  it("still matches qualified drone/AI-model phrases", () => {
    expect(detectZoneIntent("walk the patrol drones")).toBe("robotics-sim");
    expect(detectZoneIntent("show the drone simulation")).toBe("robotics-sim");
    expect(detectZoneIntent("open the AI model bench")).toBe("ai-research");
  });
});
