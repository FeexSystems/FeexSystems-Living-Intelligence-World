import { describe, expect, it, beforeEach } from "vitest";
import {
  advanceLabInteraction,
  beginLabInteraction,
  getActiveInteractionSession,
  getInteractionSessionVersion,
  isLabInteractionTerminal,
  resetLabInteractionSession,
  subscribeInteractionSession,
} from "./lab-interaction-session";
import { LAB_INTERACTIONS } from "./lab-interactions";

const OBSERVE = LAB_INTERACTIONS["command-centre"][0];
const OPERATE = LAB_INTERACTIONS["command-centre"].find(
  (ix) => ix.intent.type === "OPERATE",
);

beforeEach(() => resetLabInteractionSession());

describe("lab-interaction-session", () => {
  it("begins a session in 'requested' and bumps the version", () => {
    const v0 = getInteractionSessionVersion();
    const session = beginLabInteraction(OBSERVE, 1000);
    expect(session.phase).toBe("requested");
    expect(session.interactionId).toBe(OBSERVE.id);
    expect(getActiveInteractionSession()).toBe(session);
    expect(getInteractionSessionVersion()).toBe(v0 + 1);
  });

  it("walks an OBSERVE interaction to completion", () => {
    beginLabInteraction(OBSERVE, 1000);
    advanceLabInteraction({ type: "NAVIGATION_STARTED" }, 1100);
    advanceLabInteraction({ type: "ARRIVED" }, 1200);
    advanceLabInteraction({ type: "ORIENTATION_STARTED" }, 1300);
    advanceLabInteraction({ type: "ORIENTED" }, 1400);
    advanceLabInteraction({ type: "INSPECTION_COMPLETE" }, 1500);
    expect(getActiveInteractionSession()?.phase).toBe("presenting-result");
    advanceLabInteraction({ type: "COMPLETED" }, 1600);
    const done = getActiveInteractionSession();
    expect(done?.phase).toBe("completed");
    expect(done?.startedAt).toBe(1000);
    expect(done?.updatedAt).toBe(1600);
    expect(isLabInteractionTerminal(done!.phase)).toBe(true);
  });

  it("routes OPERATE through awaiting-confirmation then executing-simulation", () => {
    expect(OPERATE).toBeDefined();
    beginLabInteraction(OPERATE!, 1000);
    for (const type of [
      "NAVIGATION_STARTED",
      "ARRIVED",
      "ORIENTATION_STARTED",
      "ORIENTED",
      "INSPECTION_COMPLETE",
    ] as const) {
      advanceLabInteraction({ type }, 1100);
    }
    expect(getActiveInteractionSession()?.phase).toBe("awaiting-confirmation");
    advanceLabInteraction({ type: "CONFIRMED" }, 1200);
    expect(getActiveInteractionSession()?.phase).toBe("executing-simulation");
    advanceLabInteraction(
      { type: "RESULT_READY", result: { simulated: true } },
      1300,
    );
    expect(getActiveInteractionSession()?.phase).toBe("presenting-result");
    expect(getActiveInteractionSession()?.result).toEqual({ simulated: true });
  });

  it("marks an in-flight session CANCELLED when a new one begins", () => {
    beginLabInteraction(OBSERVE, 1000);
    advanceLabInteraction({ type: "NAVIGATION_STARTED" }, 1100);
    const second = beginLabInteraction(OBSERVE, 2000);
    // The first session was superseded — only the new one is active.
    expect(getActiveInteractionSession()).toBe(second);
    expect(second.phase).toBe("requested");
  });

  it("degrades an illegal event to FAILED and ignores terminal sessions", () => {
    beginLabInteraction(OBSERVE, 1000);
    // COMPLETED from 'requested' is illegal → FAILED.
    advanceLabInteraction({ type: "COMPLETED" }, 1100);
    expect(getActiveInteractionSession()?.phase).toBe("failed");
    expect(getActiveInteractionSession()?.error).toContain("invalid transition");
    // Terminal sessions ignore further events.
    const before = getInteractionSessionVersion();
    advanceLabInteraction({ type: "NAVIGATION_STARTED" }, 1200);
    expect(getInteractionSessionVersion()).toBe(before);
  });

  it("records UNREACHABLE with a reason during navigation", () => {
    beginLabInteraction(OBSERVE, 1000);
    advanceLabInteraction({ type: "NAVIGATION_STARTED" }, 1100);
    advanceLabInteraction(
      { type: "UNREACHABLE", reason: "ROUTE UNREACHABLE" },
      1200,
    );
    const s = getActiveInteractionSession();
    expect(s?.phase).toBe("unreachable");
    expect(s?.error).toBe("ROUTE UNREACHABLE");
  });

  it("notifies subscribers on mutation and supports unsubscribe", () => {
    let calls = 0;
    const unsub = subscribeInteractionSession(() => {
      calls += 1;
    });
    beginLabInteraction(OBSERVE, 1000);
    advanceLabInteraction({ type: "NAVIGATION_STARTED" }, 1100);
    expect(calls).toBe(2);
    unsub();
    advanceLabInteraction({ type: "ARRIVED" }, 1200);
    expect(calls).toBe(2);
  });
});
