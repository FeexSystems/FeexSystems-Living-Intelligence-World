import { describe, expect, it, vi } from "vitest";
import {
  applyClipTransition,
  type ClipTransitionAction,
} from "./clip-transition";

/**
 * P1.15 — Req 30.2/30.3: actor-driven one-shots use a deterministic
 * stop → reset → full-weight play sequence. No gesture-to-gesture
 * crossfade is ever scheduled for a one-shot entry.
 */

const LOOP_ONCE = 2200;
const LOOP_REPEAT = 2201;

function mockAction(name: string) {
  const calls: string[] = [];
  const action: ClipTransitionAction = {
    loop: LOOP_REPEAT,
    clampWhenFinished: false,
    stop: vi.fn(() => {
      calls.push("stop");
      return action;
    }),
    reset: vi.fn(() => {
      calls.push("reset");
      return action;
    }),
    play: vi.fn(() => {
      calls.push("play");
      return action;
    }),
    fadeIn: vi.fn(() => {
      calls.push("fadeIn");
      return action;
    }),
    fadeOut: vi.fn(() => {
      calls.push("fadeOut");
      return action;
    }),
    setEffectiveWeight: vi.fn(() => {
      calls.push("setEffectiveWeight");
      return action;
    }),
    setEffectiveTimeScale: vi.fn(() => {
      calls.push("setEffectiveTimeScale");
      return action;
    }),
  };
  return { action, calls };
}

describe("applyClipTransition", () => {
  it("one-shot entry hard-stops previous and resets target to t=0 at full weight", () => {
    const prev = mockAction("prev");
    const next = mockAction("next");

    applyClipTransition({
      previous: prev.action,
      next: next.action,
      oneShot: true,
      loopOnce: LOOP_ONCE,
      loopRepeat: LOOP_REPEAT,
    });

    expect(prev.calls).toEqual(["stop"]);
    expect(prev.action.fadeOut).not.toHaveBeenCalled();
    expect(prev.action.fadeIn).not.toHaveBeenCalled();

    expect(next.calls).toEqual([
      "reset",
      "setEffectiveWeight",
      "setEffectiveTimeScale",
      "play",
    ]);
    expect(next.action.fadeIn).not.toHaveBeenCalled();
    expect(next.action.fadeOut).not.toHaveBeenCalled();
    expect(next.action.setEffectiveWeight).toHaveBeenCalledWith(1);
    expect(next.action.setEffectiveTimeScale).toHaveBeenCalledWith(1);
    expect(next.action.loop).toBe(LOOP_ONCE);
    expect(next.action.clampWhenFinished).toBe(true);
  });

  it("sustained transition keeps the crossfade grammar and clears one-shot flags", () => {
    const prev = mockAction("prev");
    const next = mockAction("next");
    next.action.loop = LOOP_ONCE;
    next.action.clampWhenFinished = true;

    applyClipTransition({
      previous: prev.action,
      next: next.action,
      oneShot: false,
      loopOnce: LOOP_ONCE,
      loopRepeat: LOOP_REPEAT,
    });

    expect(prev.calls).toEqual(["fadeOut"]);
    expect(next.calls).toEqual(["reset", "fadeIn", "play"]);
    expect(next.action.loop).toBe(LOOP_REPEAT);
    expect(next.action.clampWhenFinished).toBe(false);
  });

  it("same action re-selected is a no-op", () => {
    const same = mockAction("same");
    applyClipTransition({
      previous: same.action,
      next: same.action,
      oneShot: true,
      loopOnce: LOOP_ONCE,
      loopRepeat: LOOP_REPEAT,
    });
    expect(same.calls).toEqual([]);
  });

  it("null next leaves playback teardown to the caller", () => {
    const prev = mockAction("prev");
    applyClipTransition({
      previous: prev.action,
      next: null,
      oneShot: false,
      loopOnce: LOOP_ONCE,
      loopRepeat: LOOP_REPEAT,
    });
    expect(prev.calls).toEqual(["fadeOut"]);
  });

  it("null previous plays the next clip without touching a predecessor", () => {
    const next = mockAction("next");
    applyClipTransition({
      previous: null,
      next: next.action,
      oneShot: true,
      loopOnce: LOOP_ONCE,
      loopRepeat: LOOP_REPEAT,
    });
    expect(next.calls).toEqual([
      "reset",
      "setEffectiveWeight",
      "setEffectiveTimeScale",
      "play",
    ]);
  });
});
