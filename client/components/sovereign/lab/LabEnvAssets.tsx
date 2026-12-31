import { Suspense, useEffect, useMemo } from "react";
import { useGLTF } from "@react-three/drei";
import {
  LAB_ENV_ASSETS,
  LAB_ENV_ZONE_PLACEMENTS,
  LAB_ENV_CORRIDOR_RUNS,
} from "../../../lib/lab/lab-manifest";
import { remediateLabAssetMaterials } from "../../../lib/lab/lab-material-remediation";
import {
  registerEquipmentObject,
  unregisterEquipmentObject,
} from "../../../lib/lab/lab-equipment";
import { zoneCenterToScene, type LabZone } from "../../../lib/lab/lab-zones";
import { LabPropErrorBoundary, LabPropUnavailable } from "./LabPropErrorBoundary";

/**
 * LabEnvAssets — v2 FEEX-SORL environment assets (spec
 * .claude/specs/feex-sorl-env-assets + feex-sorl-lab-overhaul). Renders
 * zone-shell placements, discrete env props, and corridor-module runs for
 * one zone through the GLTFLoader/meshopt + labeled-fallback convention,
 * applying deterministic runtime PBR remediation per cloned scene graph.
 */

const envPlacementsFor = (zoneId: string) =>
  LAB_ENV_ZONE_PLACEMENTS.filter((p) => p.zoneId === zoneId);
const envRunsFor = (zoneId: string) =>
  LAB_ENV_CORRIDOR_RUNS.filter((r) => r.zoneId === zoneId);

function EnvPlacement({
  assetKey,
  offset,
  rotY,
  rotX,
}: {
  assetKey: string;
  offset: readonly [number, number, number];
  rotY?: number;
  rotX?: number;
}) {
  const file = LAB_ENV_ASSETS[assetKey];
  const { scene } = useGLTF(file.src);
  const { object, materials } = useMemo(() => {
    const clone = scene.clone(true);
    const created = remediateLabAssetMaterials(clone, assetKey);
    return { object: clone, materials: created };
  }, [scene, assetKey]);
  useEffect(() => {
    if (file.kind === "prop") {
      registerEquipmentObject(assetKey, object);
    }
    return () => {
      if (file.kind === "prop") {
        unregisterEquipmentObject(assetKey, object);
      }
      for (const m of materials) m.dispose();
    };
  }, [materials, file.kind, assetKey, object]);
  return (
    <primitive object={object} position={[...offset]} rotation={[rotX ?? 0, rotY ?? 0, 0]} />
  );
}

function CorridorRun({
  run,
}: {
  run: (typeof LAB_ENV_CORRIDOR_RUNS)[number];
}) {
  const file = LAB_ENV_ASSETS[run.asset];
  const { scene } = useGLTF(file.src);
  const { clones, materials } = useMemo(() => {
    const created: ReturnType<typeof remediateLabAssetMaterials> = [];
    const list = run.segments.map(() => {
      const clone = scene.clone(true);
      created.push(...remediateLabAssetMaterials(clone, run.asset));
      return clone;
    });
    return { clones: list, materials: created };
  }, [scene, run.segments, run.asset]);
  useEffect(() => {
    return () => {
      for (const m of materials) m.dispose();
    };
  }, [materials]);
  return (
    <group name={`sorl-env-corridor-${run.zoneId}`}>
      {clones.map((obj, i) => {
        const seg = run.segments[i];
        return (
          <primitive
            key={i}
            object={obj}
            position={[...seg.offset]}
            rotation={[0, seg.rotY, 0]}
          />
        );
      })}
    </group>
  );
}

export function LabEnvAssets({ zone }: { zone: LabZone }) {
  const placements = envPlacementsFor(zone.id);
  const runs = envRunsFor(zone.id);
  const propPlacements = placements.filter(
    (p) => LAB_ENV_ASSETS[p.asset]?.kind === "prop",
  );
  const shellPlacements = placements.filter(
    (p) => LAB_ENV_ASSETS[p.asset]?.kind !== "prop",
  );
  if (!placements.length && !runs.length) return null;

  const [cx, cz] = zoneCenterToScene(zone.center);
  return (
    <group name={`sorl-env-${zone.id}`}>
      {shellPlacements.map((p) => (
        <LabPropErrorBoundary
          key={`env-${zone.id}-${p.asset}`}
          assetPath={LAB_ENV_ASSETS[p.asset]?.src ?? String(p.asset)}
        >
          <Suspense fallback={null}>
            <EnvPlacement
              assetKey={p.asset}
              offset={[cx + p.offset[0], p.offset[1], cz + p.offset[2]]}
              rotY={p.rotY}
              rotX={p.rotX}
            />
          </Suspense>
        </LabPropErrorBoundary>
      ))}
      {propPlacements.map((p, i) => (
        <LabPropErrorBoundary
          key={`env-prop-${zone.id}-${p.asset}-${i}`}
          assetPath={LAB_ENV_ASSETS[p.asset]?.src ?? String(p.asset)}
        >
          <Suspense
            fallback={
              <group position={[cx + p.offset[0], p.offset[1], cz + p.offset[2]]}>
                <LabPropUnavailable />
              </group>
            }
          >
            <EnvPlacement
              assetKey={p.asset}
              offset={[cx + p.offset[0], p.offset[1], cz + p.offset[2]]}
              rotY={p.rotY}
              rotX={p.rotX}
            />
          </Suspense>
        </LabPropErrorBoundary>
      ))}
      {runs.map((run) => (
        <LabPropErrorBoundary
          key={`env-run-${run.zoneId}-${run.asset}`}
          assetPath={LAB_ENV_ASSETS[run.asset]?.src ?? String(run.asset)}
        >
          <Suspense fallback={null}>
            <CorridorRun run={run} />
          </Suspense>
        </LabPropErrorBoundary>
      ))}
    </group>
  );
}

// drei useGLTF types scene as Object3D; clone(true) keeps corridor
// instances cheap (shared geometry/materials, distinct transforms).
