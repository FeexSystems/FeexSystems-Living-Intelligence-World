import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { labActor } from "../../../lib/lab/actor-runtime";
import { createFloorTextures } from "../../../lib/lab/floor-textures";

/**
 * FloorTileSystem — modular industrial deck with disappearing tiles
 * (feex-sorl-conversational-first T5 / REQ-005).
 *
 * A 15×15 grid of 2 m deck plates (instanced — 2 draw calls total) over
 * the 30 m facility footprint. PBR material set is generated procedurally
 * (albedo/roughness/emissive canvas textures — gunmetal, tread, cyan
 * circuit traces). When the actor steps onto a plate it mechanically
 * drops 0.14 m into the sub-floor and the LED under-tray brightens;
 * the plate rises again ~0.6 s after the actor leaves.
 */

const GRID = 15;
const TILE = 2;
const EXTENT = (GRID * TILE) / 2; // 15
const PLATE_TOP = 0.02;
const PLATE_DROP = 0.14;
const TRAY_Y = -0.055;
const DROP_SPEED = 2.4; // ~0.42 s to fully drop
const REFILL_DELAY_MS = 600;

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

interface TileAnim {
  /** 0 = flush, 1 = fully dropped. */
  drop: number;
  /** Refill allowed after this timestamp (ms). */
  holdUntil: number;
  /** Under-tray LED state last written to instanceColor. */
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

export function FloorTileSystem() {
  const count = GRID * GRID;
  const plateRef = useRef<THREE.InstancedMesh>(null);
  const trayRef = useRef<THREE.InstancedMesh>(null);
  const anims = useRef<TileAnim[]>(
    Array.from({ length: count }, () => ({
      drop: 0,
      holdUntil: 0,
      lit: false,
    })),
  );
  const lastActorTile = useRef(-2);

  const textures = useMemo(() => createFloorTextures(), []);

  const plateGeometry = useMemo(() => {
    const g = new THREE.BoxGeometry(TILE - 0.1, 0.1, TILE - 0.1);
    return g;
  }, []);

  useEffect(() => {
    return () => {
      plateGeometry.dispose();
      if (textures) {
        for (const value of Object.values(textures)) {
          if (value && typeof value === "object" && "dispose" in value && typeof value.dispose === "function") {
            value.dispose();
          }
        }
      }
    };
  }, [plateGeometry, textures]);

  // Static instance transforms — plates never move in XZ, only Y.
  useLayoutEffect(() => {
    const plate = plateRef.current;
    const tray = trayRef.current;
    if (!plate || !tray) return;
    for (let idx = 0; idx < count; idx++) {
      const [x, z] = tileCenter(idx);
      _dummy.position.set(x, PLATE_TOP - 0.05, z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      plate.setMatrixAt(idx, _dummy.matrix);
      _dummy.position.set(x, TRAY_Y, z);
      _dummy.updateMatrix();
      tray.setMatrixAt(idx, _dummy.matrix);
      tray.setColorAt(idx, _color.set("#0e2f3a"));
    }
    plate.instanceMatrix.needsUpdate = true;
    tray.instanceMatrix.needsUpdate = true;
    if (tray.instanceColor) tray.instanceColor.needsUpdate = true;
  }, [count]);

  useFrame((_, delta) => {
    const plate = plateRef.current;
    const tray = trayRef.current;
    if (!plate || !tray) return;

    const actorTile = tileIndexAt(labActor.position.x, labActor.position.z);
    const now = performance.now();
    if (actorTile !== lastActorTile.current) {
      // Actor crossed a tile boundary — hold the previous tile's refill.
      if (lastActorTile.current >= 0) {
        anims.current[lastActorTile.current].holdUntil = now + REFILL_DELAY_MS;
      }
      lastActorTile.current = actorTile;
    }

    const dt = Math.min(delta, 0.1);
    const step = DROP_SPEED * dt;
    let matricesDirty = false;
    let colorsDirty = false;
    const list = anims.current;

    for (let idx = 0; idx < count; idx++) {
      const a = list[idx];
      // Drop while the actor stands on the plate; hold mid-drop through
      // the refill delay, then rise back to flush.
      const goal =
        idx === actorTile ? 1 : now < a.holdUntil ? a.drop : 0;
      const next =
        a.drop < goal
          ? Math.min(goal, a.drop + step)
          : Math.max(goal, a.drop - step);
      if (next !== a.drop) {
        a.drop = next;
        const [x, z] = tileCenter(idx);
        _dummy.position.set(x, PLATE_TOP - 0.05 - next * PLATE_DROP, z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(1, 1, 1);
        _dummy.updateMatrix();
        plate.setMatrixAt(idx, _dummy.matrix);
        matricesDirty = true;
      }
      const lit = a.drop > 0.5;
      if (lit !== a.lit) {
        a.lit = lit;
        tray.setColorAt(
          idx,
          _color.set(lit ? "#37e0ff" : "#0e2f3a"),
        );
        colorsDirty = true;
      }
    }

    if (!matricesDirty && !colorsDirty) return;

    if (matricesDirty) {
      plate.instanceMatrix.needsUpdate = true;
    }
    if (colorsDirty && tray.instanceColor) {
      tray.instanceColor.needsUpdate = true;
    }
  });

  return (
    <group name="sorl-floor-tiles">
      {/* LED under-tray — reveals through the gap when a plate drops. */}
      <instancedMesh
        ref={trayRef}
        args={[undefined, undefined, count]}
        frustumCulled={false}
      >
        <boxGeometry args={[TILE - 0.02, 0.03, TILE - 0.02]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </instancedMesh>
      {/* Deck plates — PBR material set from floor-textures. */}
      <instancedMesh
        ref={plateRef}
        args={[plateGeometry, undefined, count]}
        frustumCulled={false}
      >
        {textures ? (
          <meshStandardMaterial
            map={textures.map}
            roughnessMap={textures.roughnessMap}
            emissiveMap={textures.emissiveMap}
            emissive={new THREE.Color("#37b6ff")}
            emissiveIntensity={0.5}
            metalness={0.82}
            roughness={1}
          />
        ) : (
          <meshStandardMaterial color="#23262c" metalness={0.8} roughness={0.6} />
        )}
      </instancedMesh>
    </group>
  );
}
