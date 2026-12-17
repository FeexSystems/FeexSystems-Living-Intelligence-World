import { beforeEach, describe, expect, it } from "vitest";
import { LAB_ZONE_IDS } from "./lab-zone-graph";
import {
  nextProactivePrompt,
  PROACTIVE_PROMPTS,
  resetProactiveCursors,
} from "./proactive-intent";

describe("proactive-intent", () => {
  beforeEach(() => resetProactiveCursors());

  it("covers every lab zone plus atrium", () => {
    for (const id of LAB_ZONE_IDS) {
      expect(PROACTIVE_PROMPTS[id as keyof typeof PROACTIVE_PROMPTS]).toBeDefined();
    }
    expect(PROACTIVE_PROMPTS.atrium.length).toBeGreaterThan(0);
  });

  it("rotates prompts deterministically per zone", () => {
    const a = nextProactivePrompt("robotics-sim");
    const b = nextProactivePrompt("robotics-sim");
    const prompts = PROACTIVE_PROMPTS["robotics-sim"];
    expect(prompts).toContain(a);
    expect(prompts).toContain(b);
    if (prompts.length > 1) expect(a).not.toBe(b);
  });

  it("cycles back to the first prompt", () => {
    const prompts = PROACTIVE_PROMPTS["atrium"];
    const seen = Array.from({ length: prompts.length + 1 }, () =>
      nextProactivePrompt("atrium"),
    );
    expect(seen[0]).toBe(seen[prompts.length]);
  });
});
