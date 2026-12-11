import { describe, expect, it } from "vitest";
import {
  HUMANOID_DPR_BREAKPOINT,
  resolveHumanoidDpr,
} from "./humanoid-dpr";

/**
 * P1.4 — Req 12: the lab/humanoid canvas DPR cap is adaptive — 1.5 below
 * the 768 px mobile breakpoint, 2 above — never above 2 anywhere.
 */

describe("resolveHumanoidDpr", () => {
  it("caps DPR at 1.5 below the mobile breakpoint", () => {
    expect(resolveHumanoidDpr(0)).toEqual([1, 1.5]);
    expect(resolveHumanoidDpr(375)).toEqual([1, 1.5]);
    expect(resolveHumanoidDpr(HUMANOID_DPR_BREAKPOINT - 1)).toEqual([1, 1.5]);
  });

  it("allows DPR up to 2 at and above the breakpoint", () => {
    expect(resolveHumanoidDpr(HUMANOID_DPR_BREAKPOINT)).toEqual([1, 2]);
    expect(resolveHumanoidDpr(1024)).toEqual([1, 2]);
    expect(resolveHumanoidDpr(2560)).toEqual([1, 2]);
  });

  it("never exceeds 2 on any viewport", () => {
    for (const w of [320, 768, 1440, 3840, 10000]) {
      const [, max] = resolveHumanoidDpr(w);
      expect(max).toBeLessThanOrEqual(2);
    }
  });
});
