import { useMemo } from "react";
import * as THREE from "three";
import { LAB_ZONES, zoneCenterToScene } from "../../../lib/lab/lab-zones";
import { LabEnvAssets } from "./LabEnvAssets";
import type { LabHotspot } from "../../../lib/lab/lab-contracts";

/**
 * LabZoneSet — zone groups dressed exclusively by env-fit GLB assets
 * (LAB_ENV_ASSET_PLACEMENTS via LabEnvAssets) plus interaction hotspot
 * markers. The procedural greybox dressing (signature equipment,
 * workstations, instanced boxes) and the Tripo prop layer were retired
 * 2026-10-16 (owner directive — sorl-master-v2 env assets only).
 */
export function LabZoneSet({
  onHotspotClick,
}: {
  onHotspotClick?: (hotspot: LabHotspot) => void;
}) {
  const hotspots = useMemo<LabHotspot[]>(() => {
    return LAB_ZONES.map((z) => {
      const [cx, cz] = zoneCenterToScene(z.center);
      const [, zd] = z.size;
      const hz = cz < 0 ? cz + zd / 4 : cz - zd / 4;
      return {
        id: `hotspot-${z.id}`,
        zoneId: z.id,
        kind: "navigate",
        position: [cx, 1.4, hz] as const,
        label: z.name,
      };
    });
  }, []);

  return (
    <group name="sorl-lab-zones">
      {LAB_ZONES.map((z) => (
        <group key={z.id} name={`sorl-zone-${z.id}`}>
          {/* v2 env assets (spec feex-sorl-env-assets): zone shells, env
              props, corridor runs. */}
          <LabEnvAssets zone={z} />
        </group>
      ))}

      {/* Hotspot beacons — restrained translucent cyan rings & elevated diamonds */}
      {hotspots.map((h) => (
        <group key={h.id} position={[h.position[0], 0, h.position[2]]}>
          <mesh
            position={[0, 0.015, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            onClick={(e) => {
              e.stopPropagation();
              onHotspotClick?.(h);
            }}
          >
            <ringGeometry args={[0.55, 0.7, 32]} />
            <meshStandardMaterial
              color="#38bdf8"
              emissive="#0ea5e9"
              emissiveIntensity={0.65}
              transparent
              opacity={0.55}
              depthWrite={false}
              side={THREE.DoubleSide}
            />
          </mesh>
          <mesh position={[0, 2.05, 0]}>
            <octahedronGeometry args={[0.08]} />
            <meshStandardMaterial
              color="#7dd3fc"
              emissive="#38bdf8"
              emissiveIntensity={0.75}
              transparent
              opacity={0.72}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}
