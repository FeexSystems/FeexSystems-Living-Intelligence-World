import { useMemo } from "react";
import { FEEX_NOIR } from "../../../landing/config/noir";
import { LAB_SHELL, LAB_ZONES, zoneCenterToScene } from "../../../lib/lab/lab-zones";
import { InstancedBoxes, type LabBoxSpec } from "./InstancedBoxes";

/**
 * LabEnvironment — procedural FEEX-SORL greybox.
 *
 * Mirrors scripts/authoring/build_feex_sorl_architecture.py in three.js
 * scene coords until the Phase 4 GLB chunk replaces it via
 * client/lib/lab/lab-manifest.ts. Pure geometry — no state, no agents.
 *
 * P1.8: every box is emitted as a LabBoxSpec and rendered through
 * InstancedBoxes — ~190 meshes collapse to ~6 material-grouped draw calls.
 * Cylinder totems remain individual meshes (7 calls).
 */

const W = LAB_SHELL.width;    // 30 (x)
const D = LAB_SHELL.depth;    // 30 (z)
const H = LAB_SHELL.ceilingHeight; // 5.5

const STEEL = { color: FEEX_NOIR.steel, metalness: 0.85, roughness: 0.38 } as const;
const GRAPHITE_DARK = { color: FEEX_NOIR.graphite, metalness: 0.6, roughness: 0.55 } as const;
const PANEL = { color: FEEX_NOIR.panel, roughness: 0.92 } as const;

function box(
  out: LabBoxSpec[],
  position: [number, number, number],
  size: [number, number, number],
  material: Partial<LabBoxSpec> & { color: string },
  rotation?: [number, number, number],
) {
  out.push({ position, size, rotation, ...material });
}

export function LabEnvironment() {
  // Clear-span shell: no interior columns, partitions, or floor demarcation.
  // Zones are separated by equipment orientation + light pools only.

  const boxes = useMemo<LabBoxSpec[]>(() => {
    const out: LabBoxSpec[] = [];
    const northZ = -D / 2 - 0.2;

    // Floor — single continuous slab, no demarcation lines or pads
    box(out, [0, -0.15, 0], [W, 0.3, D], { color: FEEX_NOIR.graphite, roughness: 0.62, metalness: 0.18 });

    // Perimeter walls — north wall carries the gallery glazing band
    box(out, [0, 0.45, northZ], [W + 0.8, 0.9, 0.4], PANEL);
    box(out, [0, (4.2 + H) / 2, northZ], [W + 0.8, H - 4.2, 0.4], PANEL);
    // smoked-glass viewing band y 0.9–4.2, |x|<13
    for (const x of [-9.75, -3.25, 3.25, 9.75]) {
      box(out, [x, 2.55, northZ], [6.5, 3.3, 0.06], {
        color: "#8c99a3", roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.14,
      });
    }
    for (const x of [-13, -6.5, 0, 6.5, 13]) {
      box(out, [x, 2.55, northZ], [0.18, 3.3, 0.22], STEEL);
    }
    box(out, [0, H / 2, D / 2 + 0.2], [W + 0.8, H, 0.4], PANEL);
    box(out, [-W / 2 - 0.2, H / 2, 0], [0.4, H, D], PANEL);
    box(out, [W / 2 + 0.2, H / 2, 0], [0.4, H, D], PANEL);

    // Ceiling
    box(out, [0, H + 0.15, 0], [W + 0.8, 0.3, D + 0.8], PANEL);

    // Emissive light strips
    const lightStrips: { pos: [number, number, number]; size: [number, number, number] }[] = [
      { pos: [0, H - 0.02, 0], size: [24, 0.04, 0.35] },
      { pos: [0, H - 0.02, -8], size: [24, 0.04, 0.35] },
      { pos: [0, H - 0.02, 8], size: [24, 0.04, 0.35] },
      { pos: [-10, H - 0.02, 0], size: [0.35, 0.04, 18] },
      { pos: [10, H - 0.02, 0], size: [0.35, 0.04, 18] },
      { pos: [0, H - 0.02, -13], size: [24, 0.04, 0.35] },
      { pos: [0, H - 0.02, 13], size: [24, 0.04, 0.35] },
    ];
    for (const s of lightStrips) {
      box(out, s.pos, s.size, {
        color: FEEX_NOIR.signal, emissive: FEEX_NOIR.signal, emissiveIntensity: 1.6, roughness: 0.4,
      });
    }

    // Clear-span overhead trusses — span wall-to-wall, no interior
    // columns. Each truss is a top/bottom chord pair with vertical
    // hangers, carrying the ceiling light bays below.
    for (const x of [-12, -6, 0, 6, 12]) {
      box(out, [x, H - 0.25, 0], [0.4, 0.5, D], STEEL);
    }
    const trussZ = [-9, -4.5, 0, 4.5, 9, -13.5, 13.5];
    const hangerX = [-13, -9.75, -6.5, -3.25, 0, 3.25, 6.5, 9.75, 13];
    const diagonalX = [-11.4, -8.2, -5, -1.8, 1.4, 4.6, 7.8, 11];
    for (const z of trussZ) {
      const oz = H - 0.55;
      box(out, [0, oz + 0.28, z], [W, 0.32, 0.4], STEEL);
      box(out, [0, oz - 0.28, z], [W, 0.22, 0.3], GRAPHITE_DARK);
      for (const x of hangerX) {
        box(out, [x, oz, z], [0.14, 0.6, 0.14], STEEL);
      }
      // Diagonal bracing suggestion — alternating sloped members
      diagonalX.forEach((x, i) => {
        box(out, [x, oz, z], [0.1, 0.85, 0.1], STEEL, [0, 0, (i % 2 === 0 ? 1 : -1) * 0.6]);
      });
    }
    for (const z of trussZ) {
      box(out, [0, H - 0.35, z], [W, 0.4, 0.35], STEEL);
    }

    // Entry frame (south, +z wall)
    box(out, [0, 2.6, D / 2 + 0.1], [4, 0.5, 0.5], STEEL);
    box(out, [-1.9, 1.3, D / 2 + 0.1], [0.3, 2.6, 0.5], STEEL);
    box(out, [1.9, 1.3, D / 2 + 0.1], [0.3, 2.6, 0.5], STEEL);

    // Zone ID totems — vertical orientation markers only; no floor
    // pads or boundary lines (zones read through equipment + light).
    for (const z of LAB_ZONES) {
      const [zx, zz] = zoneCenterToScene(z.center);
      const totemZ = zz < 0 ? zz + z.size[1] / 2 - 0.9 : zz - z.size[1] / 2 + 0.9;
      box(out, [zx, 2.35, totemZ], [0.7, 0.45, 0.12], { color: FEEX_NOIR.graphite, metalness: 0.4, roughness: 0.7 });
      box(out, [zx, 2.35, totemZ + (zz < 0 ? 0.07 : -0.07)], [0.6, 0.35, 0.02], {
        color: FEEX_NOIR.signal, emissive: FEEX_NOIR.signal, emissiveIntensity: 1.8,
      });
    }

    return out;
  }, []);

  return (
    <group name="sorl-lab-environment">
      <InstancedBoxes boxes={boxes} />

      {/* Zone ID totem pylons — cylinders stay individual meshes */}
      {LAB_ZONES.map((z) => {
        const [zx, zz] = zoneCenterToScene(z.center);
        const totemZ = zz < 0 ? zz + z.size[1] / 2 - 0.9 : zz - z.size[1] / 2 + 0.9;
        return (
          <mesh key={z.id} position={[zx, 1.1, totemZ]}>
            <cylinderGeometry args={[0.06, 0.06, 2.2, 12]} />
            <meshStandardMaterial color={FEEX_NOIR.steel} metalness={0.85} roughness={0.38} />
          </mesh>
        );
      })}
    </group>
  );
}
