import { Suspense, useMemo } from "react";
import { useGLTF } from "@react-three/drei";
import {
  LAB_ENV_ASSETS,
  LAB_ENV_ZONE_PLACEMENTS,
  LAB_ENV_CORRIDOR_RUNS,
} from "../../../lib/lab/lab-manifest";
import { zoneCenterToScene, type LabZone } from "../../../lib/lab/lab-zones";
import { LabPropErrorBoundary, LabPropUnavailable } from "./LabPropErrorBoundary";

/**
 * LabEnvAssets — v2 FEEX-SORL environment assets (spec
 * .claude/specs/feex-sorl-env-assets). Renders zone-shell placements,
 * discrete env props, and corridor-module runs for one zone through the
 * same GLTFLoader/meshopt + labeled-fallback convention as LabZoneProps.
 * All three registries are EMPTY until the post-review promotion commit —
 * this component is additive and renders nothing until then.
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
  const object = useMemo(() => scene.clone(true), [scene]);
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
  const clones = useMemo(
    () => run.segments.map(() => scene.clone(true)),
    [scene, run.segments],
  );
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
