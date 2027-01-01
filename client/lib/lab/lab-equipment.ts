/**
 * lab-equipment.ts — canonical live equipment registry & zero-rerender
 * runtime state for FEEX-SORL `LAB_ENV_ASSETS` discrete props
 * (spec .claude/specs/feex-sorl-lab-overhaul, Phase L2).
 *
 * Local 3D visual simulation only — no physical actuation exists.
 * Anchors are derived strictly from LAB_ENV_ZONE_PLACEMENTS + LAB_ZONES
 * (`zoneCenterToScene`) so prop transforms remain the single source of truth.
 */

import type * as THREE from "three";
import { LAB_ENV_ZONE_PLACEMENTS } from "./lab-manifest";
import { LAB_ZONES, zoneCenterToScene, type LabZoneId } from "./lab-zones";

export type LabEquipmentKind =
  | "hologram"
  | "rack"
  | "lamp"
  | "cabinet"
  | "door";

export type LabEquipmentMode = "idle" | "scanning" | "operating" | "open";

export interface LabEquipmentSpec {
  readonly assetId: string;
  readonly zoneId: LabZoneId;
  readonly kind: LabEquipmentKind;
  /** Local height offset (m) where the actor's hand/gaze aims. */
  readonly controlHeight: number;
  /** Primary equipment for zone-level interactions without an explicit assetId. */
  readonly zonePrimary?: boolean;
}

export interface LabEquipmentAnchor {
  readonly assetId: string;
  readonly zoneId: LabZoneId;
  readonly kind: LabEquipmentKind;
  readonly controlPoint: [number, number, number];
}

export interface LabEquipmentRuntimeState {
  mode: Exclude<LabEquipmentMode, "idle">;
  activatedAt: number;
  until: number;
}

export const LAB_EQUIPMENT_SPECS: readonly LabEquipmentSpec[] = [
  {
    assetId: "env-prop-hologram-table",
    zoneId: "ai-research",
    kind: "hologram",
    controlHeight: 1.05,
    zonePrimary: true,
  },
  {
    assetId: "env-prop-equipment-rack",
    zoneId: "ai-research",
    kind: "rack",
    controlHeight: 1.25,
  },
  {
    assetId: "env-prop-lamp-cluster",
    zoneId: "humanoid-bay",
    kind: "lamp",
    controlHeight: 1.2,
    zonePrimary: true,
  },
  {
    assetId: "env-prop-storage-cabinet",
    zoneId: "engineering-workshop",
    kind: "cabinet",
    controlHeight: 1.15,
  },
  {
    assetId: "env-prop-buffet-door",
    zoneId: "engineering-workshop",
    kind: "door",
    controlHeight: 1.05,
    zonePrimary: true,
  },
  {
    assetId: "env-prop-door-leaf",
    zoneId: "command-centre",
    kind: "door",
    controlHeight: 1.15,
    zonePrimary: true,
  },
] as const;

export const LAB_EQUIPMENT_BY_ID: Readonly<Record<string, LabEquipmentSpec>> =
  Object.fromEntries(LAB_EQUIPMENT_SPECS.map((s) => [s.assetId, s]));

/** Derive scene-space control anchor from LAB_ENV_ZONE_PLACEMENTS + LAB_ZONES. */
export function getEquipmentAnchor(assetId: string): LabEquipmentAnchor | null {
  const spec = LAB_EQUIPMENT_BY_ID[assetId];
  if (!spec) return null;
  const placement = LAB_ENV_ZONE_PLACEMENTS.find(
    (p) => p.asset === assetId && p.zoneId === spec.zoneId,
  );
  if (!placement) return null;
  const [cx, cz] = zoneCenterToScene(zoneCenterFor(spec.zoneId));
  return {
    assetId: spec.assetId,
    zoneId: spec.zoneId,
    kind: spec.kind,
    controlPoint: [
      cx + placement.offset[0],
      spec.controlHeight,
      cz + placement.offset[2],
    ],
  };
}

function zoneCenterFor(zoneId: LabZoneId): readonly [number, number] {
  const zone = LAB_ZONES.find((z) => z.id === zoneId);
  return zone ? zone.center : [0, 0];
}

/** Resolve explicit assetId or the zone's primary live equipment control point. */
export function getEquipmentControlPoint(
  assetId: string | undefined,
  zoneId: LabZoneId,
): [number, number, number] | null {
  if (assetId) {
    const anchor = getEquipmentAnchor(assetId);
    if (anchor) return anchor.controlPoint;
  }
  const primary = LAB_EQUIPMENT_SPECS.find(
    (s) => s.zoneId === zoneId && s.zonePrimary,
  );
  return primary ? (getEquipmentAnchor(primary.assetId)?.controlPoint ?? null) : null;
}

/** Resolve the primary live equipment assetId for a zone, if any. */
export function getPrimaryEquipmentIdForZone(zoneId: LabZoneId): string | null {
  return (
    LAB_EQUIPMENT_SPECS.find((s) => s.zoneId === zoneId && s.zonePrimary)?.assetId ??
    null
  );
}

// ---------------------------------------------------------------------------
// Zero-rerender runtime registries (mounted THREE.Object3D + active state)
// ---------------------------------------------------------------------------

const registeredObjects = new Map<string, THREE.Object3D>();
const equipmentStates = new Map<string, LabEquipmentRuntimeState>();

export function registerEquipmentObject(
  assetId: string,
  object: THREE.Object3D,
): void {
  if (!(assetId in LAB_EQUIPMENT_BY_ID)) return;
  registeredObjects.set(assetId, object);
}

export function unregisterEquipmentObject(
  assetId: string,
  object: THREE.Object3D,
): void {
  if (registeredObjects.get(assetId) === object) {
    registeredObjects.delete(assetId);
  }
}

export function triggerEquipmentAction(
  assetId: string,
  mode: Exclude<LabEquipmentMode, "idle">,
  durationMs: number,
  now: number = performance.now(),
): void {
  if (!(assetId in LAB_EQUIPMENT_BY_ID) || durationMs <= 0) return;
  equipmentStates.set(assetId, {
    mode,
    activatedAt: now,
    until: now + durationMs,
  });
}

export function getEquipmentRuntimeState(
  assetId: string,
  now: number = performance.now(),
): LabEquipmentRuntimeState | null {
  const state = equipmentStates.get(assetId);
  if (!state) return null;
  if (now >= state.until) {
    equipmentStates.delete(assetId);
    return null;
  }
  return state;
}

export interface RegisteredEquipmentEntry {
  readonly assetId: string;
  readonly spec: LabEquipmentSpec;
  readonly object: THREE.Object3D;
}

/** Iterate mounted equipment objects without allocating a wrapper copy when callers pass a callback. */
export function forEachRegisteredEquipment(
  cb: (assetId: string, spec: LabEquipmentSpec, object: THREE.Object3D) => void,
): void {
  for (const [assetId, object] of registeredObjects) {
    const spec = LAB_EQUIPMENT_BY_ID[assetId];
    if (spec) cb(assetId, spec, object);
  }
}

export function getAllRegisteredEquipment(): RegisteredEquipmentEntry[] {
  const out: RegisteredEquipmentEntry[] = [];
  forEachRegisteredEquipment((assetId, spec, object) => {
    out.push({ assetId, spec, object });
  });
  return out;
}

/** Reset runtime state & mounted refs (used by unit tests). */
export function resetLabEquipment(): void {
  registeredObjects.clear();
  equipmentStates.clear();
}
