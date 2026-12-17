import { describe, it, expect } from "vitest";
import {
  detectZoneIntent,
  detectZoneIntentCandidates,
} from "@/components/sovereign/lab/SorlConversationDock";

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

describe("detectZoneIntentCandidates", () => {
  it("returns a single candidate for unambiguous commands", () => {
    expect(detectZoneIntentCandidates("take me to the command centre")).toEqual([
      "command-centre",
    ]);
  });

  it("returns every matching zone for multi-zone text", () => {
    // "AI research" + "bio research" match two different zone rows.
    const c = detectZoneIntentCandidates(
      "compare the AI research wing and the bio research lab",
    );
    expect(c).toContain("ai-research");
    expect(c).toContain("bio-research");
    expect(c.length).toBeGreaterThan(1);
    // First-match behaviour is preserved for callers that need one zone.
    expect(detectZoneIntent("compare the AI research wing and the bio research lab"))
      .toBe(c[0]);
  });

  it("returns empty for negations and non-zone text", () => {
    expect(detectZoneIntentCandidates("don't go to the command centre")).toEqual([]);
    expect(detectZoneIntentCandidates("what is the weather?")).toEqual([]);
  });
});
