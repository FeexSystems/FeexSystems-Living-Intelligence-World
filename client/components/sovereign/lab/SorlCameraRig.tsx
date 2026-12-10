import { useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { LabNavigation } from "../../../hooks/lab/useLabNavigation";
import { labActor } from "../../../lib/lab/actor-runtime";
import { LAB_WAYPOINTS, LAB_ZONE_IDS, type LabNodeId } from "../../../lib/lab/lab-zone-graph";
import { LAB_ZONES, zoneCenterToScene, type LabZoneId } from "../../../lib/lab/lab-zones";

/**
 * SorlCameraRig — spec §5 camera controller.
 *
 * One Canvas, four modes derived from actor + navigation + engagement state:
 *   anchor   — parked on the active node's camera preset (LAB_WAYPOINTS)
 *   engage   — front three-quarter upper-body two-shot while the visitor is
 *              engaged (conversation/inspection), Req 34
 *   follow   — chase camera behind the moving actor
 *   inspect  — closer two-shot of actor + zone equipment on arrival
 *
 * All transitions are exponential damped — the camera never teleports.
 */

export type SorlCameraMode = "anchor" | "engage" | "follow" | "inspect";

const _desired = new THREE.Vector3();
const _look = new THREE.Vector3();
const _actorHead = new THREE.Vector3();
const _zoneCenter = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _actorPos = new THREE.Vector3();

const FOLLOW_DIST = 4.6;
const FOLLOW_HEIGHT = 2.5;
const INSPECT_DIST = 3.4;
const INSPECT_HEIGHT = 1.9;
// Req 34 engage framing: front three-quarter upper-body two-shot. The
// camera sits off the actor's front-right at chest height and looks at the
// upper body — never scales or dollies through the model.
const ENGAGE_DIST = 2.3;
const ENGAGE_HEIGHT = 1.55;
const ENGAGE_SIDE = 0.55;
const ENGAGE_LOOK_Y = 1.32;
const POSITION_LAMBDA = 4.5;
const LOOK_LAMBDA = 6.0;

/** Actor modes that count as visitor engagement for the engage camera. */
const ENGAGED_MODES = new Set([
  "talking",
  "listening",
  "observing",
  "analyzing",
  "operating",
  "pointing",
  "interacting",
]);

export interface CameraModeInput {
  nav: LabNavigation;
  actor: {
    isMoving: boolean;
    pathPending: boolean;
    isSpeaking: boolean;
    mode: string;
  };
  /** Explicit engagement override (semantic USER_ENGAGED wiring, P2.9). */
  engaged?: boolean;
  /** A semantic task is in flight — camera prefers follow/inspect framing. */
  taskActive?: boolean;
}

/**
 * Pure mode resolver (Req 34.1): anchor → engage on first interaction →
 * follow on task start/movement → inspect on arrival → engage/anchor on
 * completion. Priority: movement always wins (follow), then arrival
 * inspection, then engagement, then the parked anchor.
 */
export function resolveCameraMode({
  nav,
  actor,
  engaged,
  taskActive,
}: CameraModeInput): SorlCameraMode {
  const target = nav.state.targetZone;
  const isZone = !!target && (LAB_ZONE_IDS as readonly string[]).includes(target);
  if (actor.isMoving || actor.pathPending) return "follow";
  if (taskActive) return "follow";
  if (isZone && nav.state.phase !== "traveling") return "inspect";
  const isEngaged =
    engaged ?? (actor.isSpeaking || ENGAGED_MODES.has(actor.mode));
  if (isEngaged) return "engage";
  return "anchor";
}

export function SorlCameraRig({
  nav,
  engaged,
  taskActive,
}: {
  nav: LabNavigation;
  engaged?: boolean;
  taskActive?: boolean;
}) {
  const camera = useThree((s) => s.camera);
  const modeRef = useRef<SorlCameraMode>("anchor");
  const initialized = useRef(false);
  const engageOwned = useRef(false);

  useFrame((_, delta) => {
    const actor = labActor;
    const mode = resolveCameraMode({
      nav,
      actor,
      engaged,
      taskActive: taskActive ?? actor.taskActive,
    });
    modeRef.current = mode;
    // Release the engage facing request when the mode exits so a stale
    // desiredYaw can't keep steering the actor after disengagement.
    if (mode !== "engage" && engageOwned.current) {
      engageOwned.current = false;
      if (!actor.isMoving) actor.desiredYaw = null;
    }

    if (mode === "anchor") {
      // Camera preset = the active node's registered waypoint. Zones use
      // the inspect two-shot instead; "overview" frames the wide facility
      // shot, "humanoid" (and the initial null target, which seeds as the
      // humanoid hero per LAB_INITIAL_NODE) frames the hero staging shot.
      const node: LabNodeId =
        nav.state.targetZone === "overview" ? "overview" : "humanoid";
      const wp = LAB_WAYPOINTS[node];
      _desired.set(wp.position[0], wp.position[1], wp.position[2]);
      _look.set(wp.target[0], wp.target[1], wp.target[2]);
    } else {
      const px = actor.position.x;
      const pz = actor.position.z;
      // Actor forward on the ground plane from yaw.
      const fx = Math.sin(actor.yaw);
      const fz = Math.cos(actor.yaw);

      if (mode === "engage") {
        // Req 34.2 — front three-quarter upper-body two-shot. The actor
        // turns to face the visitor; the visitor side is the humanoid
        // hero waypoint (the parked conversation viewpoint), so the
        // azimuth is stable and never feedback-loops through the camera.
        const wp = LAB_WAYPOINTS.humanoid.position;
        const az = Math.atan2(wp[0] - px, wp[2] - pz);
        const yawToCam = Math.atan2(Math.sin(az), Math.cos(az));
        // desiredYaw is the damped post-arrival facing channel — the
        // actor eases toward the visitor without teleporting.
        labActor.desiredYaw = yawToCam;
        engageOwned.current = true;
        const fx2 = Math.sin(yawToCam);
        const fz2 = Math.cos(yawToCam);
        // Right vector of the facing direction for the three-quarter offset.
        const rx = fz2;
        const rz = -fx2;
        _desired.set(
          px + fx2 * ENGAGE_DIST + rx * ENGAGE_SIDE,
          actor.position.y + ENGAGE_HEIGHT,
          pz + fz2 * ENGAGE_DIST + rz * ENGAGE_SIDE,
        );
        _actorHead.set(px, actor.position.y + ENGAGE_LOOK_Y, pz);
        _look.copy(_actorHead);
      } else if (mode === "follow") {
        _desired.set(
          px - fx * FOLLOW_DIST,
          actor.position.y + FOLLOW_HEIGHT,
          pz - fz * FOLLOW_DIST,
        );
        _actorHead.set(px, actor.position.y + 1.35, pz);
        _look.copy(_actorHead);
        // Bias the look slightly ahead of the actor's heading.
        _look.x += fx * 0.8;
        _look.z += fz * 0.8;
      } else {
        // inspect — frame actor + zone equipment midpoint
        const zoneId = nav.state.targetZone as LabZoneId | null;
        const zone = zoneId ? LAB_ZONES.find((z) => z.id === zoneId) : null;
        if (zone) {
          const [zx, zz] = zoneCenterToScene(zone.center);
          _zoneCenter.set(zx, 1.2, zz);
          _actorPos.set(px, 1.1, pz);
          _mid.addVectors(_actorPos, _zoneCenter).multiplyScalar(0.5);
          // Camera on the atrium side, pulled back and up.
          const toCam = Math.sign(zz - pz) || 1;
          _desired.set(
            _mid.x,
            _mid.y + INSPECT_HEIGHT * 0.55,
            _mid.z + toCam * INSPECT_DIST,
          );
          _look.copy(_mid);
          _look.y += 0.4;
        } else {
          _desired.set(px - fx * INSPECT_DIST, actor.position.y + INSPECT_HEIGHT, pz - fz * INSPECT_DIST);
          _actorHead.set(px, actor.position.y + 1.35, pz);
          _look.copy(_actorHead);
        }
      }
    }

    const posLerp = 1 - Math.exp(-POSITION_LAMBDA * delta);
    const lookLerp = 1 - Math.exp(-LOOK_LAMBDA * delta);
    if (!initialized.current) {
      initialized.current = true;
      camera.position.copy(_desired);
      _actorHead.copy(_look);
      camera.lookAt(_look);
      return;
    }
    camera.position.lerp(_desired, posLerp);
    // Smooth look-at via a stored target vector on the camera object.
    const camAny = camera as THREE.PerspectiveCamera & { userData: { lookTarget?: THREE.Vector3 } };
    camAny.userData.lookTarget ??= new THREE.Vector3().copy(_look);
    camAny.userData.lookTarget.lerp(_look, lookLerp);
    camera.lookAt(camAny.userData.lookTarget);
  });

  return null;
}
