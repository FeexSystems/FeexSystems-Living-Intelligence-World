import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import type { LabNavigation } from "../../../hooks/lab/useLabNavigation";
import { labActor } from "../../../lib/lab/actor-runtime";
import { LAB_WAYPOINTS } from "../../../lib/lab/lab-zone-graph";
import { getLabZone, zoneCenterToScene } from "../../../lib/lab/lab-zones";

/**
 * P1.12 — SorlCameraRig coverage: anchor / follow / inspect mode
 * resolution and damped (never teleporting) camera movement.
 *
 * useFrame is mocked to capture the frame callback; useThree hands the
 * rig a real THREE.PerspectiveCamera so position/lookAt math runs for
 * real in jsdom.
 */

const h = vi.hoisted(() => ({
  frameCb: null as null | ((state: unknown, delta: number) => void),
  camera: null as unknown as THREE.PerspectiveCamera,
}));

vi.mock("@react-three/fiber", () => ({
  useFrame: (cb: (state: unknown, delta: number) => void) => {
    h.frameCb = cb;
  },
  useThree: (sel: (s: { camera: THREE.PerspectiveCamera }) => unknown) =>
    sel({ camera: h.camera }),
}));

import { SorlCameraRig } from "./SorlCameraRig";

const DT = 1 / 60;

function makeNav(
  targetZone: string | null,
  phase: "idle" | "traveling" | "arrived" | "disabled" = "idle",
): LabNavigation {
  return {
    state: { phase, targetZone, transitionId: 0 },
    path: [],
    progress: 0,
    navigate: vi.fn(),
    reset: vi.fn(),
    arrive: vi.fn(),
    actorDriven: true,
  } as unknown as LabNavigation;
}

function stepFrames(n: number) {
  for (let i = 0; i < n; i++) {
    act(() => {
      h.frameCb?.(null, DT);
    });
  }
}

function lookTarget(camera: THREE.PerspectiveCamera): THREE.Vector3 {
  return (camera.userData as { lookTarget?: THREE.Vector3 }).lookTarget!;
}

beforeEach(() => {
  h.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  h.camera.position.set(0, 0, 0);
  h.frameCb = null;
  labActor.isMoving = false;
  labActor.pathPending = false;
  labActor.position.set(0, 0, 5);
  labActor.yaw = 0;
});

describe("SorlCameraRig", () => {
  it("anchor mode snaps to the humanoid waypoint on first frame", () => {
    render(<SorlCameraRig nav={makeNav(null)} />);
    stepFrames(1);

    const wp = LAB_WAYPOINTS.humanoid;
    expect(h.camera.position.x).toBeCloseTo(wp.position[0], 5);
    expect(h.camera.position.y).toBeCloseTo(wp.position[1], 5);
    expect(h.camera.position.z).toBeCloseTo(wp.position[2], 5);
  });

  it("overview target anchors on the overview waypoint, not humanoid", () => {
    render(<SorlCameraRig nav={makeNav("overview")} />);
    stepFrames(1);

    const wp = LAB_WAYPOINTS.overview;
    expect(h.camera.position.x).toBeCloseTo(wp.position[0], 5);
    expect(h.camera.position.z).toBeCloseTo(wp.position[2], 5);
  });

  it("follow mode chases behind the moving actor with a heading-biased look", () => {
    labActor.isMoving = true;
    labActor.position.set(2, 0, -3);
    labActor.yaw = 0; // forward = +z
    render(<SorlCameraRig nav={makeNav(null)} />);

    // First frame initializes at the follow pose directly; the second
    // frame populates userData.lookTarget via the damped look-at path.
    stepFrames(2);
    // Desired: behind actor (pz - FOLLOW_DIST), raised, looking ahead.
    expect(h.camera.position.x).toBeCloseTo(2, 4);
    expect(h.camera.position.y).toBeCloseTo(2.5, 4);
    expect(h.camera.position.z).toBeCloseTo(-3 - 4.6, 4);
    const lt = lookTarget(h.camera);
    expect(lt.x).toBeCloseTo(2, 4);
    expect(lt.y).toBeCloseTo(1.35, 4);
    expect(lt.z).toBeCloseTo(-3 + 0.8, 4);
  });

  it("inspect mode frames the actor↔zone midpoint after arrival", () => {
    labActor.position.set(0, 0, 4);
    labActor.yaw = 0;
    const zone = getLabZone("robotics-sim");
    const [zx, zz] = zoneCenterToScene(zone.center);
    render(
      <SorlCameraRig nav={makeNav("robotics-sim", "arrived")} />
    );
    stepFrames(2); // frame 2 populates userData.lookTarget

    // Look target = midpoint of actor chest and zone centre, y biased +0.4.
    const lt = lookTarget(h.camera);
    expect(lt.x).toBeCloseTo((0 + zx) / 2, 4);
    expect(lt.z).toBeCloseTo((4 + zz) / 2, 4);
    expect(lt.y).toBeCloseTo((1.1 + 1.2) / 2 + 0.4, 4);
  });

  it("transitions are damped — the camera never teleports between modes", () => {
    const nav = makeNav(null);
    render(<SorlCameraRig nav={nav} />);
    stepFrames(1); // anchor → humanoid waypoint

    const anchorPos = h.camera.position.clone();
    labActor.isMoving = true;
    labActor.position.set(2, 0, -3);
    labActor.yaw = 0;

    // One frame later the camera must still be far closer to the anchor
    // pose than to the follow desired pose — exponential damp, no cut.
    stepFrames(1);
    const followDesired = new THREE.Vector3(2, 2.5, -7.6);
    const dAnchor = h.camera.position.distanceTo(anchorPos);
    const dFollow = h.camera.position.distanceTo(followDesired);
    expect(dAnchor).toBeLessThan(dFollow);
    expect(dAnchor).toBeGreaterThan(0.001); // and it did start moving
  });
});
