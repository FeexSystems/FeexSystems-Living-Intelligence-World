import { beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  getAllRegisteredEquipment,
  getEquipmentAnchor,
  getEquipmentControlPoint,
  getEquipmentRuntimeState,
  LAB_EQUIPMENT_SPECS,
  registerEquipmentObject,
  resetLabEquipment,
  triggerEquipmentAction,
  unregisterEquipmentObject,
} from "./lab-equipment";
import { LAB_ENV_ASSETS, LAB_ENV_ZONE_PLACEMENTS } from "./lab-manifest";

describe("lab-equipment", () => {
  beforeEach(() => {
    resetLabEquipment();
  });

  it("covers all 6 live discrete LAB_ENV_ZONE_PLACEMENTS props", () => {
    const liveProps = LAB_ENV_ZONE_PLACEMENTS.filter(
      (p) => LAB_ENV_ASSETS[p.asset]?.kind === "prop",
    ).map((p) => p.asset);
    const registryIds = LAB_EQUIPMENT_SPECS.map((s) => s.assetId);

    expect(registryIds).toHaveLength(6);
    for (const id of liveProps) {
      expect(registryIds).toContain(id);
      const anchor = getEquipmentAnchor(id);
      expect(anchor).not.toBeNull();
      expect(anchor!.controlPoint.every(Number.isFinite)).toBe(true);
    }
  });

  it("resolves explicit assetId and zone primary control points", () => {
    const holo = getEquipmentControlPoint("env-prop-hologram-table", "ai-research");
    expect(holo).toEqual([10, 1.05, -6.4]);

    const fallbackPrimary = getEquipmentControlPoint(undefined, "ai-research");
    expect(fallbackPrimary).toEqual(holo);

    expect(getEquipmentAnchor("retired-tripo-id")).toBeNull();
  });

  it("tracks triggerEquipmentAction lifecycle and expires cleanly at until", () => {
    triggerEquipmentAction("env-prop-hologram-table", "operating", 3000, 1000);
    expect(getEquipmentRuntimeState("env-prop-hologram-table", 2500)).toEqual({
      mode: "operating",
      activatedAt: 1000,
      until: 4000,
    });
    expect(getEquipmentRuntimeState("env-prop-hologram-table", 4000)).toBeNull();
    // Subsequent call after expiry stays null.
    expect(getEquipmentRuntimeState("env-prop-hologram-table", 5000)).toBeNull();
  });

  it("registers and unregisters mounted equipment Object3Ds safely", () => {
    const objA = new THREE.Group();
    const objB = new THREE.Group();

    registerEquipmentObject("env-prop-door-leaf", objA);
    expect(getAllRegisteredEquipment()).toHaveLength(1);

    // Unregistering a stale object does not clobber a newer mount.
    registerEquipmentObject("env-prop-door-leaf", objB);
    unregisterEquipmentObject("env-prop-door-leaf", objA);
    expect(getAllRegisteredEquipment()[0]?.object).toBe(objB);

    unregisterEquipmentObject("env-prop-door-leaf", objB);
    expect(getAllRegisteredEquipment()).toHaveLength(0);
  });
});
