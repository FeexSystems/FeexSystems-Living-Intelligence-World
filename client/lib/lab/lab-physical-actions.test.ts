import { describe, expect, it } from "vitest";
import { LAB_INTERACTIONS } from "./lab-interactions";
import { LAB_ZONES } from "./lab-zones";
import { physicalActionFor, type PhysicalVerb } from "./lab-physical-actions";

describe("physicalActionFor", () => {
  it("covers every registered zone interaction", () => {
    for (const zone of LAB_ZONES) {
      for (const ix of LAB_INTERACTIONS[zone.id]) {
        const spec = physicalActionFor(ix);
        expect(spec.verb).toBeTruthy();
        expect(spec.durationMs).toBeGreaterThanOrEqual(0);
        expect(["scan", "contact", "toggle"]).toContain(spec.tone);
      }
    }
  });

  it("maps OBSERVE/INSPECT to TOUCH with a contact beat", () => {
    const ix = LAB_INTERACTIONS["robotics-sim"].find(
      (i) => i.id === "robot-observe",
    )!;
    expect(physicalActionFor(ix)).toMatchObject({
      verb: "TOUCH",
      tone: "contact",
    });
  });

  it("maps OPERATE to TOGGLE with the longest beat", () => {
    const ix = LAB_INTERACTIONS["command-centre"].find(
      (i) => i.id === "cmd-operate",
    )!;
    const spec = physicalActionFor(ix);
    expect(spec.verb).toBe("TOGGLE");
    expect(spec.tone).toBe("toggle");
    expect(spec.durationMs).toBeGreaterThan(2000);
  });

  it("maps POINT to a scan beat", () => {
    const ix = LAB_INTERACTIONS["observation-gallery"].find(
      (i) => i.id === "obs-point",
    )!;
    // obs-point is SEARCH-overridden; still a scan-tone beat.
    const spec = physicalActionFor(ix);
    expect(["SEARCH", "POINT"] as PhysicalVerb[]).toContain(spec.verb);
    expect(spec.tone).toBe("scan");
  });

  it("EXPLAIN carries no world-space effect — speech is the action", () => {
    const ix = LAB_INTERACTIONS["bio-research"].find(
      (i) => i.id === "bio-explain",
    )!;
    expect(physicalActionFor(ix).durationMs).toBe(0);
  });

  it("scan-style intents resolve to SEARCH", () => {
    const ix = LAB_INTERACTIONS["bio-research"].find(
      (i) => i.id === "bio-observe",
    )!;
    expect(physicalActionFor(ix).verb).toBe("SEARCH");
  });
});
