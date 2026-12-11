import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";

/**
 * P1.3 — Req 11.2/11.3/33.3: the navigation rig must bound path execution
 * (15 s), detect stuck movement (≤0.05 u over 3 consecutive ~1 s ticks),
 * re-path exactly once, and on second failure stop the actor, set
 * labActor.lastNavError, and never fire the arrival callback.
 *
 * useFrame is mocked to capture the frame callback so the rig's watchdog
 * is driven deterministically with synthetic deltas — no real RAF loop.
 */

let frameCb: ((state: unknown, delta: number) => void) | null = null;

vi.mock("@react-three/fiber", () => ({
  useFrame: (cb: (state: unknown, delta: number) => void) => {
    frameCb = cb;
  },
}));

const findLabPathMock = vi.fn();

vi.mock("../../../lib/lab/lab-navigation", () => ({
  findLabPath: (...args: unknown[]) => findLabPathMock(...args),
  yawToward: () => 0,
}));

import { ActorNavigationRig } from "./ActorNavigationRig";
import { labActor, requestActorNavigate } from "../../../lib/lab/actor-runtime";

const DT = 0.05;

function step(seconds: number) {
  const frames = Math.round(seconds / DT);
  for (let i = 0; i < frames; i++) {
    act(() => {
      frameCb?.(null, DT);
    });
  }
}

async function flush() {
  await act(async () => {});
}

function resetActor() {
  labActor.group = new THREE.Group();
  labActor.position.set(0, 0, 0);
  labActor.yaw = 0;
  labActor.speed = 1.35;
  labActor.destination = null;
  labActor.path = [];
  labActor.pathIndex = 0;
  labActor.onArrive = null;
  labActor.pathPending = false;
  labActor.isMoving = false;
  labActor.isSpeaking = false;
  labActor.mode = "idle";
  labActor.arrivalCount = 0;
  labActor.desiredYaw = null;
  labActor.pendingFaceYaw = null;
  labActor.targetZone = null;
  labActor.targetAsset = null;
  labActor.currentIntent = null;
  labActor.lastNavError = null;
  labActor.navErrorCount = 0;
}

beforeEach(() => {
  resetActor();
  findLabPathMock.mockReset();
  frameCb = null;
});

afterEach(() => {
  labActor.group = null;
});

describe("ActorNavigationRig resilience", () => {
  it("times out a hung path request, re-paths once, and recovers", async () => {
    findLabPathMock
      .mockImplementationOnce(() => new Promise(() => {})) // navmesh query hangs
      .mockResolvedValueOnce([
        [0, 0, 0],
        [5, 0, 0],
      ]);

    const onArrive = vi.fn();
    requestActorNavigate([5, 0, 0], onArrive);
    render(<ActorNavigationRig />);

    step(0.2);
    await flush();
    expect(findLabPathMock).toHaveBeenCalledTimes(1);
    expect(labActor.pathPending).toBe(true);

    // 15 s execution timeout → single re-path.
    step(15.2);
    await flush();
    step(0.2);
    await flush();
    expect(findLabPathMock).toHaveBeenCalledTimes(2);

    // Recovered path walks and arrives normally.
    step(10);
    await flush();
    expect(labActor.arrivalCount).toBe(1);
    expect(onArrive).toHaveBeenCalledTimes(1);
    expect(labActor.lastNavError).toBeNull();
    expect(labActor.isMoving).toBe(false);
  });

  it("detects stuck movement, re-paths, and recovers when motion resumes", async () => {
    findLabPathMock.mockResolvedValue([
      [0, 0, 0],
      [5, 0, 0],
    ]);

    const onArrive = vi.fn();
    requestActorNavigate([5, 0, 0], onArrive);
    render(<ActorNavigationRig />);
    step(0.2);
    await flush();
    expect(labActor.pathPending).toBe(false);

    // Simulate a stuck actor: zero speed freezes position while isMoving.
    labActor.speed = 0;
    step(3.6); // three ~1 s stuck ticks → re-path
    await flush();
    step(0.2);
    await flush();
    expect(findLabPathMock).toHaveBeenCalledTimes(2);

    // Motion resumes on the re-pathed route → normal arrival.
    labActor.speed = 1.35;
    step(10);
    await flush();
    expect(labActor.arrivalCount).toBe(1);
    expect(onArrive).toHaveBeenCalledTimes(1);
    expect(labActor.lastNavError).toBeNull();
  });

  it("stops the actor and sets lastNavError after the second failure", async () => {
    findLabPathMock.mockResolvedValue([
      [0, 0, 0],
      [5, 0, 0],
    ]);

    const onArrive = vi.fn();
    labActor.speed = 0; // permanently stuck
    requestActorNavigate([5, 0, 0], onArrive, 1.2);
    labActor.desiredYaw = 0.4;
    render(<ActorNavigationRig />);
    step(0.2);
    await flush();

    // First stuck detection → re-path; second → give up. Flush between
    // phases so the re-path promise resolves and walking resumes.
    step(3.6);
    await flush();
    step(0.2);
    await flush();
    step(3.6);
    await flush();

    expect(findLabPathMock).toHaveBeenCalledTimes(2);
    expect(labActor.lastNavError).toBe("ROUTE UNREACHABLE");
    expect(labActor.navErrorCount).toBe(1);
    expect(labActor.isMoving).toBe(false);
    expect(labActor.mode).toBe("idle");
    expect(labActor.desiredYaw).toBeNull();
    expect(labActor.arrivalCount).toBe(0); // deferred speak must not fire
    expect(onArrive).not.toHaveBeenCalled();
    expect(labActor.onArrive).toBeNull();
  });
});
