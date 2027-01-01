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
import {
  initialAnimationState,
  reduce,
  type AnimationEvent,
  type AnimationMachineState,
} from "./actor-state-machine";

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
  /** P2.9: semantic animation machine — every ActorEvent reduces into
   *  this deterministic state (auditable; clip changes only on events). */
  animation: AnimationMachineState;
  /** Resolved clip name driven by the latest semantic event, or null when
   *  no semantic clip should override the mode/prop clip. */
  semanticClip: string | null;
  /** True while `semanticClip` is a one-shot awaiting CLIP_ENDED/TICK. */
  semanticClipOneShot: boolean;
  /** True between TASK_STARTED and TASK_COMPLETED/STOP — drives the
   *  camera rig's task-follow framing without a React subscription. */
  taskActive: boolean;
  /** Active world-space physical beat (touch/search/toggle) stamped by
   *  the dock on interaction arrival; LabPhysicalInteractionsRig renders
   *  it and clears it at `until`. Null = no effect in flight. */
  physicalAction: {
    verb: string;
    tone: "scan" | "contact" | "toggle";
    /** Interaction target point in scene coords (effect & IK anchor). */
    point: [number, number, number];
    /** Live LAB_ENV_ASSETS equipment id, when targeting a discrete prop. */
    assetId?: string;
    /** Active body animation clip held while the physical beat is live. */
    clip?: string;
    /** performance.now() ms deadline — rig clears on expiry. */
    until: number;
  } | null;
}

/** Semantic + lifecycle events the actor runtime understands (Req 30). */
export type ActorEvent = AnimationEvent;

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
  animation: initialAnimationState("idle"),
  semanticClip: null,
  semanticClipOneShot: false,
  taskActive: false,
  physicalAction: null,
  ...ACTOR_IDLE_STATE,
};

/**
 * P2.9 — dispatch a semantic ActorEvent through the animation state
 * machine and mirror it onto the runtime clip channel.
 *
 * The machine (`labActor.animation`) is the auditable record; the clip
 * channel (`semanticClip`) is what HumanoidModel reads. Sustained intents
 * map onto labActor.mode where a mode exists (listening/talking/analyzing)
 * so the existing mode→clip path stays authoritative; discrete beats
 * (arrival inspect, task think, gesture one-shots) ride semanticClip.
 * Clip changes therefore fire only on semantic state change — never per
 * render or frame (TICK only advances the one-shot budget).
 */
export function emitActorEvent(event: ActorEvent): void {
  labActor.animation = reduce(labActor.animation, event, labActor.mode);
  const a = labActor.animation;
  switch (event.type) {
    case "USER_ENGAGED":
      if (labActor.mode === "idle") labActor.mode = "listening";
      labActor.semanticClip = null;
      labActor.semanticClipOneShot = false;
      break;
    case "NAVIGATION_STARTED":
      labActor.semanticClip = null;
      labActor.semanticClipOneShot = false;
      break;
    case "ARRIVED":
      // Arrival inspect is a discrete glance — one-shot so the actor
      // returns to its mode base instead of holding Inspect forever.
      labActor.semanticClip = a.clip;
      labActor.semanticClipOneShot = true;
      break;
    case "TASK_STARTED":
      labActor.semanticClip = a.clip;
      labActor.semanticClipOneShot = false;
      labActor.taskActive = true;
      break;
    case "TASK_COMPLETED":
      labActor.semanticClip = null;
      labActor.semanticClipOneShot = false;
      labActor.taskActive = false;
      if (labActor.mode === "analyzing") labActor.mode = "idle";
      break;
    case "SPEECH_STARTED":
      labActor.semanticClip = null;
      labActor.semanticClipOneShot = false;
      break;
    case "SPEECH_INTERRUPTED":
      labActor.semanticClip = null;
      labActor.semanticClipOneShot = false;
      if (labActor.mode === "talking") labActor.mode = "listening";
      break;
    case "SPEECH_ENDED":
      labActor.semanticClip = null;
      labActor.semanticClipOneShot = false;
      if (labActor.mode === "talking") labActor.mode = "idle";
      break;
    case "STOP":
      labActor.semanticClip = null;
      labActor.semanticClipOneShot = false;
      labActor.taskActive = false;
      break;
    case "CLIP_ENDED":
      if (labActor.semanticClipOneShot) {
        labActor.semanticClip = null;
        labActor.semanticClipOneShot = false;
      }
      break;
    case "INTENT":
      labActor.semanticClip = a.clip;
      labActor.semanticClipOneShot = a.oneShotPending;
      break;
    case "MODE_CHANGED":
      labActor.semanticClip = null;
      labActor.semanticClipOneShot = false;
      break;
    case "TICK":
      // Budget-only event — clip channel untouched.
      break;
  }
}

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
  emitActorEvent({ type: "NAVIGATION_STARTED" });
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
  emitActorEvent({ type: "STOP" });
}

// Dev-only read handle for E2E probes and headless diagnostics — the
// runtime is otherwise module-private. Never exposed in production builds.
if (import.meta.env?.DEV && typeof window !== "undefined") {
  (window as unknown as { __labActor?: LabActorRuntime }).__labActor =
    labActor;
}
