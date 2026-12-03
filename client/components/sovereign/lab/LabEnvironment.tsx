import { FEEX_NOIR } from "../../../landing/config/noir";
import { LAB_SHELL, LAB_ZONES, zoneCenterToScene } from "../../../lib/lab/lab-zones";

/**
 * LabEnvironment — procedural FEEX-SORL greybox.
 *
 * Mirrors scripts/authoring/build_feex_sorl_architecture.py in three.js
 * scene coords until the Phase 4 GLB chunk replaces it via
 * client/lib/lab/lab-manifest.ts. Pure geometry — no state, no agents.
 */

const W = LAB_SHELL.width;    // 30 (x)
const D = LAB_SHELL.depth;    // 30 (z)
const H = LAB_SHELL.ceilingHeight; // 5.5

function LabBox({
  position,
  size,
  color,
  roughness = 0.85,
  metalness = 0.1,
  emissive,
  emissiveIntensity = 0,
  transparent,
  opacity,
  rotation,
}: {
  position: [number, number, number];
  size: [number, number, number];
  color: string;
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  rotation?: [number, number, number];
}) {
  return (
    <mesh position={position} rotation={rotation} castShadow={false} receiveShadow={false}>
      <boxGeometry args={size} />
      <meshStandardMaterial
        color={color}
        roughness={roughness}
        metalness={metalness}
        emissive={emissive ?? "#000000"}
        emissiveIntensity={emissiveIntensity}
        transparent={transparent}
        opacity={opacity}
      />
    </mesh>
  );
}

export function LabEnvironment() {
  // Clear-span shell: no interior columns, partitions, or floor demarcation.
  // Zones are separated by equipment orientation + light pools only.

  const lightStrips: { pos: [number, number, number]; size: [number, number, number] }[] = [
    { pos: [0, H - 0.02, 0], size: [24, 0.04, 0.35] },
    { pos: [0, H - 0.02, -8], size: [24, 0.04, 0.35] },
    { pos: [0, H - 0.02, 8], size: [24, 0.04, 0.35] },
    { pos: [-10, H - 0.02, 0], size: [0.35, 0.04, 18] },
    { pos: [10, H - 0.02, 0], size: [0.35, 0.04, 18] },
    { pos: [0, H - 0.02, -13], size: [24, 0.04, 0.35] },
    { pos: [0, H - 0.02, 13], size: [24, 0.04, 0.35] },
  ];

  return (
    <group name="sorl-lab-environment">
      {/* Floor — single continuous slab, no demarcation lines or pads */}
      <LabBox position={[0, -0.15, 0]} size={[W, 0.3, D]} color={FEEX_NOIR.graphite} roughness={0.62} metalness={0.18} />

      {/* Perimeter walls — north wall carries the gallery glazing band */}
      <group position={[0, 0, -D / 2 - 0.2]}>
        <LabBox position={[0, 0.45, 0]} size={[W + 0.8, 0.9, 0.4]} color={FEEX_NOIR.panel} roughness={0.92} />
        <LabBox position={[0, (4.2 + H) / 2, 0]} size={[W + 0.8, H - 4.2, 0.4]} color={FEEX_NOIR.panel} roughness={0.92} />
        {/* smoked-glass viewing band y 0.9–4.2, |x|<13 */}
        {[-9.75, -3.25, 3.25, 9.75].map((x) => (
          <mesh key={x} position={[x, 2.55, 0]}>
            <boxGeometry args={[6.5, 3.3, 0.06]} />
            <meshStandardMaterial color="#8c99a3" transparent opacity={0.14} roughness={0.1} metalness={0.1} />
          </mesh>
        ))}
        {[-13, -6.5, 0, 6.5, 13].map((x) => (
          <LabBox key={`m${x}`} position={[x, 2.55, 0]} size={[0.18, 3.3, 0.22]} color={FEEX_NOIR.steel} metalness={0.85} roughness={0.38} />
        ))}
      </group>
      <LabBox position={[0, H / 2, D / 2 + 0.2]} size={[W + 0.8, H, 0.4]} color={FEEX_NOIR.panel} roughness={0.92} />
      <LabBox position={[-W / 2 - 0.2, H / 2, 0]} size={[0.4, H, D]} color={FEEX_NOIR.panel} roughness={0.92} />
      <LabBox position={[W / 2 + 0.2, H / 2, 0]} size={[0.4, H, D]} color={FEEX_NOIR.panel} roughness={0.92} />

      {/* Ceiling */}
      <LabBox position={[0, H + 0.15, 0]} size={[W + 0.8, 0.3, D + 0.8]} color={FEEX_NOIR.panel} roughness={0.92} />

      {/* Emissive light strips */}
      {lightStrips.map((s, i) => (
        <LabBox
          key={i}
          position={s.pos}
          size={s.size}
          color={FEEX_NOIR.signal}
          emissive={FEEX_NOIR.signal}
          emissiveIntensity={1.6}
          roughness={0.4}
        />
      ))}

      {/* Clear-span overhead trusses — span wall-to-wall, no interior
          columns. Each truss is a top/bottom chord pair with vertical
          hangers, carrying the ceiling light bays below. */}
      {[-12, -6, 0, 6, 12].map((x) => (
        <LabBox key={`bx${x}`} position={[x, H - 0.25, 0]} size={[0.4, 0.5, D]} color={FEEX_NOIR.steel} metalness={0.85} roughness={0.38} />
      ))}
      {[-9, -4.5, 0, 4.5, 9, -13.5, 13.5].map((z) => (
        <group key={`truss${z}`} position={[0, H - 0.55, z]}>
          <LabBox position={[0, 0.28, 0]} size={[W, 0.32, 0.4]} color={FEEX_NOIR.steel} metalness={0.85} roughness={0.38} />
          <LabBox position={[0, -0.28, 0]} size={[W, 0.22, 0.3]} color={FEEX_NOIR.graphite} metalness={0.6} roughness={0.55} />
          {[-13, -9.75, -6.5, -3.25, 0, 3.25, 6.5, 9.75, 13].map((x) => (
            <LabBox key={x} position={[x, 0, 0]} size={[0.14, 0.6, 0.14]} color={FEEX_NOIR.steel} metalness={0.85} roughness={0.38} />
          ))}
          {/* Diagonal bracing suggestion — alternating sloped members */}
          {[-11.4, -8.2, -5, -1.8, 1.4, 4.6, 7.8, 11].map((x, i) => (
            <LabBox
              key={`d${x}`}
              position={[x, 0, 0]}
              size={[0.1, 0.85, 0.1]}
              color={FEEX_NOIR.steel}
              metalness={0.85}
              roughness={0.38}
              rotation={[0, 0, (i % 2 === 0 ? 1 : -1) * 0.6]}
            />
          ))}
        </group>
      ))}
      {[-9, -4.5, 0, 4.5, 9, -13.5, 13.5].map((z) => (
        <LabBox key={`bz${z}`} position={[0, H - 0.35, z]} size={[W, 0.4, 0.35]} color={FEEX_NOIR.steel} metalness={0.85} roughness={0.38} />
      ))}

      {/* Entry frame (south, +z wall) */}
      <LabBox position={[0, 2.6, D / 2 + 0.1]} size={[4, 0.5, 0.5]} color={FEEX_NOIR.steel} metalness={0.85} roughness={0.38} />
      <LabBox position={[-1.9, 1.3, D / 2 + 0.1]} size={[0.3, 2.6, 0.5]} color={FEEX_NOIR.steel} metalness={0.85} roughness={0.38} />
      <LabBox position={[1.9, 1.3, D / 2 + 0.1]} size={[0.3, 2.6, 0.5]} color={FEEX_NOIR.steel} metalness={0.85} roughness={0.38} />

      {/* Zone ID totems — vertical orientation markers only; no floor
          pads or boundary lines (zones read through equipment + light). */}
      {LAB_ZONES.map((z) => {
        const [zx, zz] = zoneCenterToScene(z.center);
        const totemZ = zz < 0 ? zz + z.size[1] / 2 - 0.9 : zz - z.size[1] / 2 + 0.9;
        return (
          <group key={z.id}>
            {/* ID totem at atrium-facing edge */}
            <group position={[zx, 0, totemZ]}>
              <mesh position={[0, 1.1, 0]}>
                <cylinderGeometry args={[0.06, 0.06, 2.2, 12]} />
                <meshStandardMaterial color={FEEX_NOIR.steel} metalness={0.85} roughness={0.38} />
              </mesh>
              <LabBox position={[0, 2.35, 0]} size={[0.7, 0.45, 0.12]} color={FEEX_NOIR.graphite} metalness={0.4} roughness={0.7} />
              <LabBox
                position={[0, 2.35, zz < 0 ? 0.07 : -0.07]}
                size={[0.6, 0.35, 0.02]}
                color={FEEX_NOIR.signal}
                emissive={FEEX_NOIR.signal}
                emissiveIntensity={1.8}
              />
            </group>
          </group>
        );
      })}
    </group>
  );
}
