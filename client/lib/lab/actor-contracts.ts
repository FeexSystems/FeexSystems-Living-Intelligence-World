/**
 * actor-contracts.ts — FEEX-SORL embodied actor contracts.
 *
 * The actor is a scene-graph node the navigation and animation systems
 * drive. It is NOT the World Model: intents are validated against the
 * lab registries before they reach the actor.
 */

import type { LabZoneId } from "./lab-zones";

export type ActorMode =
  | "idle"
  | "turning"
  | "walking"
  | "listening"
  | "talking"
  | "observing"
  | "analyzing"
  | "operating"
  | "pointing"
  | "interacting"
  | "unavailable";

export type ActorIntent =
  | { type: "NAVIGATE"; zoneId: LabZoneId }
  | { type: "INSPECT"; assetId: string }
  | { type: "OPERATE"; assetId: string; operation: string }
  | { type: "OBSERVE"; zoneId: LabZoneId }
  | { type: "SPEAK"; text: string }
  | { type: "STOP" };

export interface ActorTransform {
  position: [number, number, number];
  yaw: number;
  velocity: number;
}

export interface ActorRuntimeState {
  mode: ActorMode;
  targetZone: LabZoneId | null;
  targetAsset: string | null;
  currentIntent: ActorIntent | null;
  isMoving: boolean;
  isSpeaking: boolean;
}

export const ACTOR_IDLE_STATE: ActorRuntimeState = {
  mode: "idle",
  targetZone: null,
  targetAsset: null,
  currentIntent: null,
  isMoving: false,
  isSpeaking: false,
};
