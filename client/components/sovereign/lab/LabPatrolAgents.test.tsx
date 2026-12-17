import { act, render } from "@testing-library/react";
import type * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * P1.6 — Req 15: patrol drones must route path queries through the TTL
 * cache — at most one navmesh computation per agent per TTL window, no
 * matter how often pickTarget fires.
 *
 * useFrame is mocked to capture the frame callback; lab-navigation is
 * mocked so findLabPath is a counting spy while the REAL nav-path-cache
 * module provides the TTL behaviour under test. Date is frozen so the
 * 500 ms TTL never expires during the simulated frames — every repeat
 * pick for the same agent+target must be a cache hit.
 */

let frameCb: ((state: unknown, delta: number) => void) | null = null;

vi.mock("@react-three/fiber", () => ({
  useFrame: (cb: (state: unknown, delta: number) => void) => {
    frameCb = cb;
  },
}));

const findLabPathSpy = vi.fn(async () => [] as [number, number, number][]);
const FIXED_TARGET: [number, number, number] = [4, 0, -6];

vi.mock("../../../lib/lab/lab-navigation", () => ({
  findLabPath: (...args: unknown[]) => findLabPathSpy(...args),
  zoneInspectionAnchor: () => FIXED_TARGET,
  zoneApproachAnchor: () => FIXED_TARGET,
}));

import { LabPatrolAgents, labPatrolDrones } from "./LabPatrolAgents";
import { resetLabPathCache } from "../../../lib/lab/nav-path-cache";

const DT = 0.1;

function stepFrames(n: number) {
  for (let i = 0; i < n; i++) {
    act(() => {
      frameCb?.(null, DT);
    });
  }
}

async function flush() {
  await act(async () => { });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  vi.spyOn(Math, "random").mockReturnValue(0); // fixed zone + deep anchor
  findLabPathSpy.mockClear();
  findLabPathSpy.mockResolvedValue([]); // empty path → repick every frame
  resetLabPathCache();
  frameCb = null;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("LabPatrolAgents navmesh cache", () => {
  it("computes at most one path per agent per TTL window under repeated picks", async () => {
    render(<LabPatrolAgents />);
    // jsdom renders R3F host elements as DOM nodes — the ref callback
    // stores a DOM element lacking .position/.rotation. Inject minimal
    // group doubles so the frame loop actually patrols.
    for (const d of labPatrolDrones) {
      d.group = {
        position: { set: vi.fn() },
        rotation: { set: vi.fn() },
      } as unknown as THREE.Group;
    }
    await flush();

    // Mount effect issues one pick per drone (3 agents).
    expect(findLabPathSpy).toHaveBeenCalledTimes(3);

    // ~6 simulated seconds: dwell timers expire and pickTarget refires
    // continuously (empty paths never arrive). Without the cache this
    // would be hundreds of navmesh queries.
    stepFrames(60);
    await flush();
    stepFrames(60);
    await flush();

    // Frozen clock → TTL never expires → still exactly one computation
    // per agent.
    expect(findLabPathSpy).toHaveBeenCalledTimes(3);
  });

  it("backs off exponentially when paths are unreachable", async () => {
    render(<LabPatrolAgents />);
    for (const d of labPatrolDrones) {
      d.group = {
        position: { set: vi.fn() },
        rotation: { set: vi.fn() },
      } as unknown as THREE.Group;
    }
    await flush();

    // Every mount pick resolved [] → failStreak 1 and a positive dwell
    // backoff instead of an immediate next-frame repick.
    for (const d of labPatrolDrones) {
      expect(d.failStreak).toBe(1);
      expect(d.dwell).toBeGreaterThan(0);
    }
    const firstBackoff = labPatrolDrones.map((d) => d.dwell);

    // ~4 simulated seconds: the first backoff (1.5–3 s) expires once per
    // drone → one repick (cache hit under the frozen clock) → failStreak 2
    // with a strictly longer dwell. A third repick cannot fit in the window.
    stepFrames(40);
    await flush();

    for (let i = 0; i < labPatrolDrones.length; i++) {
      const d = labPatrolDrones[i];
      expect(d.failStreak).toBe(2);
      expect(d.dwell).toBeGreaterThan(firstBackoff[i]);
    }
    // Cache hits mean no additional navmesh computations were needed.
    expect(findLabPathSpy).toHaveBeenCalledTimes(3);
  });

  it("clears mutable patrol state on unmount", async () => {
    const { unmount } = render(<LabPatrolAgents />);
    await flush();

    for (const d of labPatrolDrones) {
      d.pathPending = true;
      d.path = [[0, 0, 0], [1, 0, 0]];
      d.group = {} as THREE.Group;
    }

    unmount();

    for (const d of labPatrolDrones) {
      expect(d.path).toEqual([]);
      expect(d.pathPending).toBe(false);
      expect(d.group).toBeNull();
    }
  });
});
