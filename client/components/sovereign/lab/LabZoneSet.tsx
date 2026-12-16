import { useMemo } from "react";
import * as THREE from "three";
import { FEEX_NOIR } from "../../../landing/config/noir";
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

      {/* Hotspot beacons — emissive rings at zone interaction points */}
      {hotspots.map((h) => (
        <group key={h.id} position={[h.position[0], 0, h.position[2]]}>
          <mesh
            position={[0, 0.03, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            onClick={(e) => {
              e.stopPropagation();
              onHotspotClick?.(h);
            }}
          >
            <ringGeometry args={[0.55, 0.7, 32]} />
            <meshStandardMaterial
              color={FEEX_NOIR.signal}
              emissive={FEEX_NOIR.signal}
              emissiveIntensity={2.2}
              side={THREE.DoubleSide}
            />
          </mesh>
          <mesh position={[0, h.position[1], 0]}>
            <octahedronGeometry args={[0.14]} />
            <meshStandardMaterial
              color={FEEX_NOIR.signal}
              emissive={FEEX_NOIR.signal}
              emissiveIntensity={2.4}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}
