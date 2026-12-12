import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";

/**
 * InstancedBoxes — P1.8 draw-call reduction.
 *
 * The lab's procedural greybox was ~300 individual <mesh> elements (trusses,
 * hangers, workstations, totems), each costing a draw call. Static boxes that
 * share a material signature collapse into one THREE.InstancedMesh per
 * material — the whole environment drops from ~190 meshes to ~6 draw calls.
 *
 * Per-instance transform = position + euler rotation + size scale composed
 * into a matrix, so rotated members (truss diagonals, yawed workstations)
 * render identically to the previous per-mesh JSX.
 */

export interface LabBoxSpec {
  position: [number, number, number];
  /** Full box extents — applied as the instance scale. */
  size: [number, number, number];
  rotation?: [number, number, number];
  color: string;
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
}

interface NormalizedMaterial {
  color: string;
  roughness: number;
  metalness: number;
  emissive: string;
  emissiveIntensity: number;
  transparent: boolean;
  opacity: number;
}

function normalize(spec: LabBoxSpec): NormalizedMaterial {
  return {
    color: spec.color,
    roughness: spec.roughness ?? 0.85,
    metalness: spec.metalness ?? 0.1,
    emissive: spec.emissive ?? "#000000",
    emissiveIntensity: spec.emissiveIntensity ?? 0,
    transparent: spec.transparent ?? false,
    opacity: spec.opacity ?? 1,
  };
}

interface BoxGroup {
  key: string;
  material: NormalizedMaterial;
  items: LabBoxSpec[];
}

function InstancedBoxGroup({
  material,
  items,
}: {
  material: NormalizedMaterial;
  items: LabBoxSpec[];
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const mat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: material.color,
        roughness: material.roughness,
        metalness: material.metalness,
        emissive: material.emissive,
        emissiveIntensity: material.emissiveIntensity,
        transparent: material.transparent,
        opacity: material.opacity,
      }),
    // key captures every material field — params are static per group.
    [material.color, material.roughness, material.metalness, material.emissive, material.emissiveIntensity, material.transparent, material.opacity]
  );
  const geometry = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    // jsdom renders R3F tags as plain DOM elements — real InstancedMesh
    // only exists inside a Canvas.
    if (!mesh || !(mesh as THREE.InstancedMesh).isInstancedMesh) return;
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const s = new THREE.Vector3();
    items.forEach((b, i) => {
      e.set(...(b.rotation ?? [0, 0, 0]));
      q.setFromEuler(e);
      p.set(...b.position);
      s.set(...b.size);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items]);

  useEffect(
    () => () => {
      geometry.dispose();
      mat.dispose();
    },
    [geometry, mat]
  );

  return (
    <instancedMesh
      ref={meshRef}
      args={[geometry, mat, items.length]}
      // Instances span the whole lab shell — per-mesh bounds are meaningless,
      // so this group is always drawn (one call regardless).
      frustumCulled={false}
      castShadow={false}
      receiveShadow={false}
    />
  );
}

export function InstancedBoxes({ boxes }: { boxes: LabBoxSpec[] }) {
  const groups = useMemo<BoxGroup[]>(() => {
    const map = new Map<string, BoxGroup>();
    for (const spec of boxes) {
      const material = normalize(spec);
      const key = JSON.stringify(material);
      let g = map.get(key);
      if (!g) {
        g = { key, material, items: [] };
        map.set(key, g);
      }
      g.items.push(spec);
    }
    return [...map.values()];
  }, [boxes]);

  return (
    <group>
      {groups.map((g) => (
        <InstancedBoxGroup key={g.key} material={g.material} items={g.items} />
      ))}
    </group>
  );
}
