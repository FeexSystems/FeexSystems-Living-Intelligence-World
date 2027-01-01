import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { labActor } from "../../../lib/lab/actor-runtime";
import {
  createFloorTextures,
  createLedMatrixTexture,
} from "../../../lib/lab/floor-textures";
import {
  LAB_ZONES,
  zoneCenterToScene,
  zoneSizeToScene,
} from "../../../lib/lab/lab-zones";

/**
 * FloorTileSystem — flush modular deck with zone demarcation and hexagonal
 * SDF dissolve over an LED dot-matrix sub-floor
 * (spec .claude/specs/feex-sorl-lab-overhaul).
 *
 * A 15×15 grid of 2 m deck plates (instanced — 2 draw calls total) over
 * the 30 m facility footprint. Plate tops sit strictly flush at y = 0.000
 * so avatar feet and props never clip. When the actor steps onto a tile,
 * an instanced `aDissolve` attribute drives a custom hexagonal SDF dissolve
 * shader that opens interior hex cells to reveal the illuminated LED
 * dot-matrix bed beneath while keeping the outer 7.5% structural rim solid.
 */

const GRID = 15;
const TILE = 2;
const PLATE_HEIGHT = 0.1;
const EXTENT = (GRID * TILE) / 2; // 15
const PLATE_TOP = 0;
const PLATE_CENTER_Y = PLATE_TOP - PLATE_HEIGHT / 2; // -0.05 -> top strictly y = 0.000
const TRAY_Y = -0.14; // 4 cm clearance below plate bottom (-0.10)
const DISSOLVE_SPEED = 2.5; // ~0.4 s to dissolve
const REFILL_DELAY_MS = 600;

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

// Base texture albedo is cool dark slate-graphite (#2a3646); instanceColor
// multiplies albedo, so keep values in the upper cool band to avoid crushing
// surfaces to black while clearly demarcating the 7 LAB_ZONES and corridors.
const ZONE_BORDER_TINT = "#d4e8fb";
const ATRIUM_WALKWAY_TINT = "#aec2d8";
const CORRIDOR_TINT = "#9bb4cc";

const ZONE_INTERIOR_TINTS: Record<string, string> = {
  "command-centre": "#8da6c2",
  "humanoid-bay": "#a2b6cc",
  "ai-research": "#88aac4",
  "robotics-sim": "#84b0ba",
  "bio-research": "#8ab2b2",
  "engineering-workshop": "#9aa6b4",
  "observation-gallery": "#8898b8",
};

interface TileAnim {
  /** 0 = solid, 1 = interior hex cells dissolved. */
  dissolve: number;
  /** Re-materialize allowed after this timestamp (ms). */
  holdUntil: number;
  /** Under-bed LED brightness state last written to instanceColor. */
  lit: boolean;
}

function tileIndexAt(x: number, z: number): number {
  const i = Math.floor((x + EXTENT) / TILE);
  const j = Math.floor((z + EXTENT) / TILE);
  if (i < 0 || i >= GRID || j < 0 || j >= GRID) return -1;
  return j * GRID + i;
}

function tileCenter(idx: number): [number, number] {
  const i = idx % GRID;
  const j = Math.floor(idx / GRID);
  return [-EXTENT + i * TILE + TILE / 2, -EXTENT + j * TILE + TILE / 2];
}

/** Classify each deck tile against LAB_ZONES for subtle architectural tinting. */
function tileTintAt(x: number, z: number): string {
  for (const zone of LAB_ZONES) {
    const [cx, cz] = zoneCenterToScene(zone.center);
    const [w, d] = zoneSizeToScene(zone.size);
    const hw = w / 2;
    const hd = d / 2;
    const dx = Math.abs(x - cx);
    const dz = Math.abs(z - cz);
    if (dx <= hw && dz <= hd) {
      const edgeDist = Math.min(hw - dx, hd - dz);
      if (edgeDist < TILE * 0.65) return ZONE_BORDER_TINT;
      return ZONE_INTERIOR_TINTS[zone.id] ?? ATRIUM_WALKWAY_TINT;
    }
  }
  // Cross-axis corridors connecting the atrium to outer bays
  if (Math.abs(x) <= 2 || Math.abs(z) <= 2) return CORRIDOR_TINT;
  return ATRIUM_WALKWAY_TINT;
}

const HEX_SHADER_COMMON_VERT = /* glsl */ `
attribute float aDissolve;
varying float vDissolve;
varying vec2 vTileUv;
varying float vTopFace;
#include <common>
`;

const HEX_SHADER_BEGIN_VERT = /* glsl */ `
#include <begin_vertex>
vDissolve = aDissolve;
vTileUv = uv;
vTopFace = step(0.5, normal.y);
`;

const HEX_SHADER_COMMON_FRAG = /* glsl */ `
varying float vDissolve;
varying vec2 vTileUv;
varying float vTopFace;

float sorlHexDist(vec2 p) {
  p = abs(p);
  float c = dot(p, normalize(vec2(1.0, 1.7320508)));
  return max(c, p.x);
}

vec4 sorlHexCoords(vec2 uv) {
  vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 a = mod(uv, r) - h;
  vec2 b = mod(uv - h, r) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  vec2 id = uv - gv;
  return vec4(gv.x, gv.y, id.x, id.y);
}

float sorlHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
#include <common>
`;

const HEX_SHADER_EMISSIVE_FRAG = /* glsl */ `
#include <emissivemap_fragment>
if (vTopFace > 0.5 && vDissolve > 0.005) {
  float frameDist = min(
    min(vTileUv.x, 1.0 - vTileUv.x),
    min(vTileUv.y, 1.0 - vTileUv.y)
  );
  if (frameDist > 0.075) {
    vec4 hc = sorlHexCoords((vTileUv - 0.5) * 4.5);
    float hexEdge = 0.5 - sorlHexDist(hc.xy);
    vec2 cellCenterUv = hc.zw / 4.5;
    float radial = clamp(length(cellCenterUv) * 1.45, 0.0, 1.0);
    float jitter = (sorlHash21(hc.zw) - 0.5) * 0.25;
    float threshold = clamp(radial * 0.65 + 0.18 + jitter, 0.06, 0.94);

    if (vDissolve > threshold && hexEdge > 0.04) {
      discard;
    }

    float edgeGlow = smoothstep(0.11, 0.015, abs(vDissolve - threshold));
    float hexSeam = smoothstep(0.065, 0.01, hexEdge) * smoothstep(0.0, 0.15, vDissolve);
    totalEmissiveRadiance += vec3(0.22, 0.74, 0.97) * (edgeGlow * 1.35 + hexSeam * 0.45);
  } else {
    float rimGlow = smoothstep(0.075, 0.055, frameDist) * vDissolve;
    totalEmissiveRadiance += vec3(0.22, 0.74, 0.97) * rimGlow * 0.45;
  }
}
`;

export function FloorTileSystem() {
  const count = GRID * GRID;
  const plateRef = useRef<THREE.InstancedMesh>(null);
  const trayRef = useRef<THREE.InstancedMesh>(null);
  const anims = useRef<TileAnim[]>(
    Array.from({ length: count }, () => ({
      dissolve: 0,
      holdUntil: 0,
      lit: false,
    })),
  );
  const lastActorTile = useRef(-2);

  const textures = useMemo(() => createFloorTextures(), []);
  const ledTexture = useMemo(() => createLedMatrixTexture(), []);

  const dissolveAttr = useMemo(() => {
    const arr = new Float32Array(count);
    return new THREE.InstancedBufferAttribute(arr, 1);
  }, [count]);

  const plateGeometry = useMemo(() => {
    const g = new THREE.BoxGeometry(TILE - 0.06, PLATE_HEIGHT, TILE - 0.06);
    g.setAttribute("aDissolve", dissolveAttr);
    return g;
  }, [dissolveAttr]);

  const trayGeometry = useMemo(
    () => new THREE.BoxGeometry(TILE - 0.02, 0.03, TILE - 0.02),
    [],
  );

  const plateMaterial = useMemo(() => {
    if (!textures) {
      return new THREE.MeshStandardMaterial({
        color: "#222e3c",
        metalness: 0.6,
        roughness: 0.55,
      });
    }
    const mat = new THREE.MeshStandardMaterial({
      map: textures.map,
      normalMap: textures.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: textures.roughnessMap,
      metalnessMap: textures.metalnessMap,
      emissiveMap: textures.emissiveMap,
      emissive: new THREE.Color("#38bdf8"),
      emissiveIntensity: 0.35,
      metalness: 1,
      roughness: 1,
    });
    mat.customProgramCacheKey = () => "sorl-hex-floor-v1";
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", HEX_SHADER_COMMON_VERT)
        .replace("#include <begin_vertex>", HEX_SHADER_BEGIN_VERT);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", HEX_SHADER_COMMON_FRAG)
        .replace("#include <emissivemap_fragment>", HEX_SHADER_EMISSIVE_FRAG);
    };
    return mat;
  }, [textures]);

  const trayMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#ffffff",
        map: ledTexture ?? undefined,
        toneMapped: true,
      }),
    [ledTexture],
  );

  useEffect(() => {
    return () => {
      plateGeometry.dispose();
      trayGeometry.dispose();
      plateMaterial.dispose();
      trayMaterial.dispose();
      ledTexture?.dispose();
      if (textures) {
        for (const value of Object.values(textures)) {
          value.dispose();
        }
      }
    };
  }, [plateGeometry, trayGeometry, plateMaterial, trayMaterial, ledTexture, textures]);

  // Static instance transforms + per-zone architectural tints.
  useLayoutEffect(() => {
    const plate = plateRef.current;
    const tray = trayRef.current;
    if (!plate || !tray) return;
    for (let idx = 0; idx < count; idx++) {
      const [x, z] = tileCenter(idx);
      _dummy.position.set(x, PLATE_CENTER_Y, z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      plate.setMatrixAt(idx, _dummy.matrix);
      plate.setColorAt(idx, _color.set(tileTintAt(x, z)));

      _dummy.position.set(x, TRAY_Y, z);
      _dummy.updateMatrix();
      tray.setMatrixAt(idx, _dummy.matrix);
      tray.setColorAt(idx, _color.set("#103444"));
    }
    plate.instanceMatrix.needsUpdate = true;
    tray.instanceMatrix.needsUpdate = true;
    if (plate.instanceColor) plate.instanceColor.needsUpdate = true;
    if (tray.instanceColor) tray.instanceColor.needsUpdate = true;
  }, [count]);

  useFrame((_, delta) => {
    const plate = plateRef.current;
    const tray = trayRef.current;
    if (!plate || !tray) return;

    const actorTile = tileIndexAt(labActor.position.x, labActor.position.z);
    const now = performance.now();
    if (actorTile !== lastActorTile.current) {
      if (lastActorTile.current >= 0) {
        anims.current[lastActorTile.current].holdUntil = now + REFILL_DELAY_MS;
      }
      lastActorTile.current = actorTile;
    }

    const dt = Math.min(delta, 0.1);
    const step = DISSOLVE_SPEED * dt;
    let dissolveDirty = false;
    let colorsDirty = false;
    const list = anims.current;
    const arr = dissolveAttr.array as Float32Array;

    for (let idx = 0; idx < count; idx++) {
      const a = list[idx];
      const goal = idx === actorTile ? 1 : now < a.holdUntil ? a.dissolve : 0;
      const next =
        a.dissolve < goal
          ? Math.min(goal, a.dissolve + step)
          : Math.max(goal, a.dissolve - step);
      if (next !== a.dissolve) {
        a.dissolve = next;
        arr[idx] = next;
        dissolveDirty = true;
      }
      const lit = a.dissolve > 0.25;
      if (lit !== a.lit) {
        a.lit = lit;
        tray.setColorAt(idx, _color.set(lit ? "#38d8ff" : "#103444"));
        colorsDirty = true;
      }
    }

    if (dissolveDirty) {
      dissolveAttr.needsUpdate = true;
    }
    if (colorsDirty && tray.instanceColor) {
      tray.instanceColor.needsUpdate = true;
    }
  });

  return (
    <group name="sorl-floor-tiles">
      {/* Sub-floor LED dot-matrix bed revealed through dissolved hex cells. */}
      <instancedMesh
        ref={trayRef}
        args={[trayGeometry, trayMaterial, count]}
        frustumCulled={false}
      />
      {/* Flush y = 0 modular deck plates with hex SDF dissolve shader. */}
      <instancedMesh
        ref={plateRef}
        args={[plateGeometry, plateMaterial, count]}
        frustumCulled={false}
      />
    </group>
  );
}
