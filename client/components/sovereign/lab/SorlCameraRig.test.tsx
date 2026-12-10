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

import { SorlCameraRig, resolveCameraMode } from "./SorlCameraRig";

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
  labActor.isSpeaking = false;
  labActor.mode = "idle";
  labActor.desiredYaw = null;
  labActor.path = [];
  labActor.destination = null;
  labActor.targetZone = null;
  labActor.taskActive = false;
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

  it("follow mode frames the whole travel corridor, not a close chase", () => {
    h.camera.fov = 35; // stage-authored FOV so travel widening is observable
    labActor.isMoving = true;
    labActor.position.set(2, 0, -3);
    labActor.yaw = 0;
    // Journey: actor at z=-3 walking a path ending at z=-8.
    labActor.path = [
      [2, 0, -4],
      [2, 0, -6],
      [2, 0, -8],
    ];
    labActor.destination = [2, 0, -8];
    render(<SorlCameraRig nav={makeNav(null)} />);

    // First frame snaps to the wide desired pose; second populates lookTarget.
    stepFrames(2);
    // Corridor mid = (2, -5.5); span 5 → clamped to TRAVEL_MIN_DIST 14.
    expect(h.camera.position.x).toBeCloseTo(2, 4);
    expect(h.camera.position.y).toBeCloseTo(1 + 14 * 0.45, 4);
    expect(h.camera.position.z).toBeCloseTo(-5.5 + 14 * 0.92, 4);
    const lt = lookTarget(h.camera);
    expect(lt.x).toBeCloseTo(2, 4);
    expect(lt.y).toBeCloseTo(1, 4);
    expect(lt.z).toBeCloseTo(-5.5, 4);

    // FOV widens toward TRAVEL_FOV (46) while travelling — damped, so a
    // handful of frames only moves partway.
    stepFrames(80);
    expect(h.camera.fov).toBeGreaterThan(45);
    expect(h.camera.fov).toBeLessThanOrEqual(46.01);
  });

  it("follow mode restores the base FOV after the actor stops", () => {
    h.camera.fov = 35;
    labActor.isMoving = true;
    labActor.position.set(2, 0, -3);
    render(<SorlCameraRig nav={makeNav(null)} />);
    stepFrames(80);
    expect(h.camera.fov).toBeGreaterThan(45);

    labActor.isMoving = false;
    labActor.path = [];
    labActor.destination = null;
    stepFrames(80);
    expect(h.camera.fov).toBeCloseTo(35, 1);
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
    // pose than to the travel desired pose — exponential damp, no cut.
    // Point journey (no path/destination) → span floor → MIN_DIST framing.
    stepFrames(1);
    const followDesired = new THREE.Vector3(2, 1 + 14 * 0.45, -3 + 14 * 0.92);
    const dAnchor = h.camera.position.distanceTo(anchorPos);
    const dFollow = h.camera.position.distanceTo(followDesired);
    expect(dAnchor).toBeLessThan(dFollow);
    expect(dAnchor).toBeGreaterThan(0.001); // and it did start moving
  });

  it("engage mode frames a front three-quarter upper-body two-shot", () => {
    labActor.position.set(0, 0, 5);
    render(<SorlCameraRig nav={makeNav(null)} engaged />);
    stepFrames(2); // frame 2 populates userData.lookTarget

    // Visitor side = humanoid waypoint (0, 1.7, 3.2) → actor faces -z,
    // camera sits front-right at chest height.
    expect(h.camera.position.x).toBeCloseTo(-0.55, 3);
    expect(h.camera.position.y).toBeCloseTo(1.55, 3);
    expect(h.camera.position.z).toBeCloseTo(2.7, 3);
    const lt = lookTarget(h.camera);
    expect(lt.x).toBeCloseTo(0, 4);
    expect(lt.y).toBeCloseTo(1.32, 4);
    expect(lt.z).toBeCloseTo(5, 4);
    // Actor was asked to face the visitor via the damped facing channel.
    expect(labActor.desiredYaw).not.toBeNull();
  });

  it("engage mode releases the facing request when disengaged", () => {
    const nav = makeNav(null);
    const { rerender } = render(<SorlCameraRig nav={nav} engaged />);
    stepFrames(1);
    expect(labActor.desiredYaw).not.toBeNull();

    labActor.desiredYaw = 1.2; // simulate the rig's request persisting
    rerender(<SorlCameraRig nav={nav} engaged={false} />);
    stepFrames(1);
    expect(labActor.desiredYaw).toBeNull();
  });
});

describe("resolveCameraMode", () => {
  const actor = {
    isMoving: false,
    pathPending: false,
    isSpeaking: false,
    mode: "idle",
  };

  it("anchor when idle and unengaged", () => {
    expect(
      resolveCameraMode({ nav: makeNav(null), actor }),
    ).toBe("anchor");
  });

  it("engage on explicit engagement or engaged actor modes", () => {
    expect(
      resolveCameraMode({ nav: makeNav(null), actor, engaged: true }),
    ).toBe("engage");
    expect(
      resolveCameraMode({
        nav: makeNav(null),
        actor: { ...actor, mode: "talking" },
      }),
    ).toBe("engage");
    expect(
      resolveCameraMode({
        nav: makeNav(null),
        actor: { ...actor, isSpeaking: true },
      }),
    ).toBe("engage");
  });

  it("follow wins over engage while moving or on task", () => {
    expect(
      resolveCameraMode({
        nav: makeNav(null),
        actor: { ...actor, isMoving: true },
        engaged: true,
      }),
    ).toBe("follow");
    expect(
      resolveCameraMode({
        nav: makeNav(null),
        actor,
        engaged: true,
        taskActive: true,
      }),
    ).toBe("follow");
  });

  it("inspect on zone arrival beats engage", () => {
    expect(
      resolveCameraMode({
        nav: makeNav("robotics-sim", "arrived"),
        actor,
        engaged: true,
      }),
    ).toBe("inspect");
  });
});
