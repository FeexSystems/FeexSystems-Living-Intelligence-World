import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  forEachRegisteredEquipment,
  getEquipmentAnchor,
  getEquipmentRuntimeState,
} from "../../../lib/lab/lab-equipment";

/**
 * LabEquipmentController — stateful visual simulation controller for live
 * `LAB_ENV_ASSETS` discrete props (spec .claude/specs/feex-sorl-lab-overhaul, L2.4).
 *
 * Local 3D visual simulation only — no physical actuation is performed.
 * Drives the hovering holographic projection rig over `env-prop-hologram-table`
 * and smoothly animates rack LEDs, lamp bulbs, door pivots, and cabinet scan
 * emissive states in response to `triggerEquipmentAction()`.
 */

const _scanColor = new THREE.Color("#0ea5e9");
const _blackColor = new THREE.Color("#000000");

export function LabEquipmentController() {
  const holoGroupRef = useRef<THREE.Group>(null);
  const holoCoreRef = useRef<THREE.Mesh>(null);
  const holoRingRef = useRef<THREE.Mesh>(null);
  const holoIntensityRef = useRef(0.35);

  const holoAnchor = useMemo(
    () => getEquipmentAnchor("env-prop-hologram-table"),
    [],
  );

  const coreGeo = useMemo(() => new THREE.IcosahedronGeometry(0.34, 1), []);
  const coreMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#22d3ee",
        wireframe: true,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
    [],
  );
  const ringGeo = useMemo(() => new THREE.TorusGeometry(0.52, 0.012, 8, 48), []);
  const ringMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#7dd3fc",
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      coreGeo.dispose();
      coreMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
    };
  }, [coreGeo, coreMat, ringGeo, ringMat]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1);
    const now = performance.now();
    const t = state.clock.elapsedTime;

    // 1. Animate hovering hologram rig over env-prop-hologram-table.
    const holoState = getEquipmentRuntimeState("env-prop-hologram-table", now);
    const holoTarget = holoState ? 1 : 0.35;
    holoIntensityRef.current = THREE.MathUtils.damp(
      holoIntensityRef.current,
      holoTarget,
      4.5,
      dt,
    );
    const hVal = holoIntensityRef.current;
    if (holoGroupRef.current) {
      holoGroupRef.current.scale.setScalar(0.55 + hVal * 0.45);
      holoGroupRef.current.position.y =
        (holoAnchor?.controlPoint[1] ?? 1.05) + 0.42 + Math.sin(t * 1.4) * 0.035;
    }
    if (holoCoreRef.current) {
      const spin = holoState ? 1.8 : 0.35;
      holoCoreRef.current.rotation.y += dt * spin;
      holoCoreRef.current.rotation.x += dt * spin * 0.35;
    }
    if (holoRingRef.current) {
      const ringSpin = holoState ? -1.4 : -0.25;
      holoRingRef.current.rotation.z += dt * ringSpin;
    }
    coreMat.opacity = 0.25 + hVal * 0.55;
    ringMat.opacity = 0.3 + hVal * 0.55;

    // 2. Drive registered discrete prop visual responses.
    forEachRegisteredEquipment((assetId, spec, obj) => {
      const active = getEquipmentRuntimeState(assetId, now);
      if (spec.kind === "door") {
        if (typeof obj.userData.baseRotY !== "number") {
          obj.userData.baseRotY = obj.rotation.y;
        }
        const targetRotY =
          obj.userData.baseRotY + (active ? 0.55 : 0);
        obj.rotation.y = THREE.MathUtils.damp(
          obj.rotation.y,
          targetRotY,
          3.8,
          dt,
        );
        return;
      }

      obj.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh || !mesh.material) return;
        const mats = Array.isArray(mesh.material)
          ? mesh.material
          : [mesh.material];
        for (const mat of mats) {
          const std = mat as THREE.MeshStandardMaterial;
          if (!std.isMeshStandardMaterial) continue;
          const mName = (std.name ?? "").toLowerCase();

          if (spec.kind === "hologram" && mName.includes("display")) {
            const target = active ? 2.1 : 0.65;
            std.emissiveIntensity = THREE.MathUtils.damp(
              std.emissiveIntensity,
              target,
              5,
              dt,
            );
          } else if (
            spec.kind === "rack" &&
            (mName.includes("emitter") || mName.includes("led"))
          ) {
            const pulse = active
              ? 1.55 + Math.sin(t * 7 + mesh.id * 0.9) * 0.65
              : 0.9;
            std.emissiveIntensity = THREE.MathUtils.damp(
              std.emissiveIntensity,
              pulse,
              6,
              dt,
            );
          } else if (spec.kind === "lamp" && mName.includes("emitter")) {
            const target = active ? 2.8 : 1.35;
            std.emissiveIntensity = THREE.MathUtils.damp(
              std.emissiveIntensity,
              target,
              4.5,
              dt,
            );
          } else if (spec.kind === "cabinet" && mName.includes("steel")) {
            const targetColor = active ? _scanColor : _blackColor;
            std.emissive.lerp(targetColor, Math.min(1, dt * 5));
            const targetInt = active
              ? 0.45 + Math.sin(t * 5) * 0.2
              : 0;
            std.emissiveIntensity = THREE.MathUtils.damp(
              std.emissiveIntensity,
              targetInt,
              5,
              dt,
            );
          }
        }
      });
    });
  });

  if (!holoAnchor) return null;

  return (
    <group name="sorl-equipment-controller">
      <group
        ref={holoGroupRef}
        name="sorl-hologram-projection"
        position={[
          holoAnchor.controlPoint[0],
          holoAnchor.controlPoint[1] + 0.42,
          holoAnchor.controlPoint[2],
        ]}
      >
        <mesh ref={holoCoreRef} geometry={coreGeo} material={coreMat} />
        <mesh
          ref={holoRingRef}
          geometry={ringGeo}
          material={ringMat}
          rotation={[Math.PI / 2, 0, 0]}
        />
      </group>
    </group>
  );
}
