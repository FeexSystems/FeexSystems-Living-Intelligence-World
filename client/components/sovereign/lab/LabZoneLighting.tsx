import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { LAB_ENV_CORRIDOR_RUNS } from "../../../lib/lab/lab-manifest";
import { LAB_ZONES, zoneCenterToScene } from "../../../lib/lab/lab-zones";

/**
 * LabZoneLighting — architectural bay illumination & overhead ceiling strips
 * for the 30 m × 30 m FEEX-SORL facility (spec .claude/specs/feex-sorl-lab-overhaul).
 *
 * Mounts finite-distance cool steel-white key point lights over the outer bays,
 * atrium, and observation gallery so metallic titanium/slate surfaces catch
 * crisp specular detail everywhere in the lab, plus a single instanced draw
 * call of y = 5.35 m overhead emissive ceiling strips.
 */

const LIGHT_Y = 4.6;
const STRIP_Y = 5.35;
const STRIP_COLOR = "#d8ebff";
const _dummy = new THREE.Object3D();

interface StripTransform {
  x: number;
  z: number;
  rotY: number;
  scaleX: number;
}

export function LabZoneLighting() {
  const stripRef = useRef<THREE.InstancedMesh>(null);

  const bayLights = useMemo(
    () => [
      // Central atrium key so the walkway and avatar read clearly
      { id: "atrium", pos: [0, LIGHT_Y, 0] as const, intensity: 14 },
      ...LAB_ZONES.map((z) => {
        const [cx, cz] = zoneCenterToScene(z.center);
        return {
          id: z.id,
          pos: [cx, LIGHT_Y, cz] as const,
          intensity: z.id === "observation-gallery" ? 10 : 12,
        };
      }),
    ],
    [],
  );

  const strips = useMemo<StripTransform[]>(() => {
    const list: StripTransform[] = [];
    // Paired ceiling strips over every zone bay
    for (const z of LAB_ZONES) {
      const [cx, cz] = zoneCenterToScene(z.center);
      const isGallery = z.id === "observation-gallery";
      if (isGallery) {
        list.push({ x: cx - 7, z: cz, rotY: 0, scaleX: 1.8 });
        list.push({ x: cx, z: cz, rotY: 0, scaleX: 1.8 });
        list.push({ x: cx + 7, z: cz, rotY: 0, scaleX: 1.8 });
      } else {
        list.push({ x: cx, z: cz - 1.4, rotY: 0, scaleX: 1.15 });
        list.push({ x: cx, z: cz + 1.4, rotY: 0, scaleX: 1.15 });
      }
    }
    // Corridor run ceiling strips
    for (const run of LAB_ENV_CORRIDOR_RUNS) {
      for (const seg of run.segments) {
        list.push({
          x: seg.offset[0],
          z: seg.offset[2],
          rotY: seg.rotY,
          scaleX: 0.7,
        });
      }
    }
    return list;
  }, []);

  const stripGeometry = useMemo(() => new THREE.BoxGeometry(3.2, 0.06, 0.16), []);
  const stripMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#dff1ff",
        toneMapped: true,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      stripGeometry.dispose();
      stripMaterial.dispose();
    };
  }, [stripGeometry, stripMaterial]);

  useLayoutEffect(() => {
    const mesh = stripRef.current;
    if (!mesh) return;
    for (let i = 0; i < strips.length; i++) {
      const s = strips[i];
      _dummy.position.set(s.x, STRIP_Y, s.z);
      _dummy.rotation.set(0, s.rotY, 0);
      _dummy.scale.set(s.scaleX, 1, 1);
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [strips]);

  return (
    <group name="sorl-zone-lighting">
      {bayLights.map((light) => (
        <pointLight
          key={light.id}
          position={[light.pos[0], light.pos[1], light.pos[2]]}
          color={STRIP_COLOR}
          intensity={light.intensity}
          distance={14}
          decay={2}
          castShadow={false}
        />
      ))}
      <instancedMesh
        ref={stripRef}
        args={[stripGeometry, stripMaterial, strips.length]}
        frustumCulled={false}
      />
    </group>
  );
}
