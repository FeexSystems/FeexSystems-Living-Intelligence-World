/**
 * actor-runtime.ts — mutable FEEX-SORL actor runtime singleton.
 *
 * Frame-rate state shared between the R3F actor rig, the camera rig and
 * DOM-side hooks WITHOUT React re-renders (same pattern as speechLevel).
 * The group reference is registered by SovereignCharacter; position/yaw
 * are written every frame by ActorNavigationRig.
 */

import * as THREE from "three";
import type { ActorRuntimeState } from "./actor-contracts";
import { ACTOR_IDLE_STATE } from "./actor-contracts";
import { LAB_HUMANOID_STAGING } from "./lab-zones";

export interface LabActorRuntime extends ActorRuntimeState {
  /** Registered scene-graph group (set by SovereignCharacter). */
  group: THREE.Group | null;
  /** World position mirror — updated per frame. */
  position: THREE.Vector3;
  /** Facing yaw (radians). */
  yaw: number;
  /** Walk speed m/s. */
  speed: number;
  /** Pending destination in scene coords, or null. */
  destination: [number, number, number] | null;
  /** Computed navmesh path (scene coords). */
  path: [number, number, number][];
  pathIndex: number;
  /** Fired once when the current path completes. */
  onArrive: (() => void) | null;
  /** True while a path is being computed (async navmesh query). */
  pathPending: boolean;
  /** Incremented on every arrival — lets React poll cheaply. */
  arrivalCount: number;
  /** Post-arrival facing target (e.g. toward equipment); null = free. */
  desiredYaw: number | null;
  /** Facing requested with the current navigation (wins over travel dir). */
  pendingFaceYaw: number | null;
  /** Last navigation failure reason ("ROUTE UNREACHABLE"), or null. */
  lastNavError: string | null;
  /** Monotonic nav-failure counter — DOM polls this cheaply (like
   *  arrivalCount) to surface the cue without React re-renders. */
  navErrorCount: number;
}

export const labActor: LabActorRuntime = {
  group: null,
  position: new THREE.Vector3(
    LAB_HUMANOID_STAGING[0],
    LAB_HUMANOID_STAGING[1],
    LAB_HUMANOID_STAGING[2],
  ),
  yaw: 0.15,
  speed: 1.35,
  destination: null,
  path: [],
  pathIndex: 0,
  onArrive: null,
  pathPending: false,
  arrivalCount: 0,
  desiredYaw: null,
  pendingFaceYaw: null,
  lastNavError: null,
  navErrorCount: 0,
  ...ACTOR_IDLE_STATE,
};

export function requestActorNavigate(
  destination: [number, number, number],
  onArrive?: () => void,
  faceYaw?: number,
): void {
  labActor.destination = destination;
  labActor.path = [];
  labActor.pathIndex = 0;
  labActor.onArrive = onArrive ?? null;
  labActor.pathPending = true;
  labActor.mode = "walking";
  labActor.isMoving = true;
  labActor.desiredYaw = null;
  labActor.pendingFaceYaw = faceYaw ?? null;
  labActor.lastNavError = null;
  labActor.targetZone = null;
  labActor.targetAsset = null;
  labActor.currentIntent = null;
}

export function stopActor(): void {
  labActor.destination = null;
  labActor.path = [];
  labActor.pathIndex = 0;
  labActor.pathPending = false;
  labActor.isMoving = false;
  labActor.desiredYaw = null;
  labActor.mode = "idle";
  labActor.currentIntent = { type: "STOP" };
}
