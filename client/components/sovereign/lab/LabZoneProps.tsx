import { Suspense, useEffect, useMemo, useSyncExternalStore } from "react";
import { useGLTF } from "@react-three/drei";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three-stdlib";
import * as THREE from "three";
import {
  LAB_ASSET_FILES,
  LAB_ZONE_PROPS,
  type LabPropSpec,
} from "../../../lib/lab/lab-manifest";
import { zoneCenterToScene, type LabZone } from "../../../lib/lab/lab-zones";
import { AmbientMotionForProp } from "./LabZoneAmbience";
import { LabPropErrorBoundary, getLabLabelTexture } from "./LabPropErrorBoundary";
import {
  ensureZoneAssets,
  getZoneAsset,
  isZoneAssetErrored,
  preloadZoneAssets,
  subscribeZoneAssets,
  type ZoneAssetMap,
} from "../../../lib/lab/zone-asset-loader";
import { LabPropUnavailable } from "./LabPropErrorBoundary";

/**
 * LabZoneProps — Gate 7 GLB props. Replaces procedural SignatureEquipment
 * for zones that have delivered assets (all seven). Tripo GLBs are
 * unit-normalized; `targetSize` restores real-world metres. Per-asset
 * noir tints multiply the injected M_SORL_Prop material.
 */

// Feature flag: LAB_ZONE_LOADER=1 enables zone-aware progressive loading
// (P1.9). Default OFF → eager preload (rollback path = flag off).
const LAB_ZONE_LOADER =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("LAB_ZONE_LOADER") === "1";

// Build zone → asset-URL map from the manifest's zoneId linkage (P0.4).
const ZONE_ASSET_MAP: ZoneAssetMap = {};
for (const asset of Object.values(LAB_ASSET_FILES)) {
  if (!asset.zoneId) continue;
  if (!ZONE_ASSET_MAP[asset.zoneId]) ZONE_ASSET_MAP[asset.zoneId] = [];
  ZONE_ASSET_MAP[asset.zoneId].push(asset.src);
}

// Eager preload (default path): preload every prop GLB so Suspense resolves
// before first paint. Zone-loader path: assets stream through the session
// cache as each zone's ensure resolves — first paint never blocks on GLBs.
if (!LAB_ZONE_LOADER) {
  for (const asset of Object.values(LAB_ASSET_FILES)) {
    useGLTF.preload(asset.src);
  }
}

// Zone-loader path fetches via a standalone GLTFLoader (no suspense); the
// resulting GLTFs live in the zone-asset-loader session cache.
// Zone GLBs are EXT_meshopt_compression — the decoder is mandatory or
// GLTFLoader.parse throws. (The default useGLTF path gets this via drei;
// this standalone loader must set it explicitly.)
const zoneGltfLoader = new GLTFLoader();
zoneGltfLoader.setMeshoptDecoder(
  typeof MeshoptDecoder === "function" ? MeshoptDecoder() : MeshoptDecoder,
);
const loadZoneGltf = (url: string) => zoneGltfLoader.loadAsync(url);

const tintCache = new Map<string, THREE.Material>();

function tintedClone(scene: THREE.Object3D, tint: string | undefined) {
  const clone = scene.clone(true);
  if (!tint) return clone;
  clone.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const src = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!src) return;
    const key = `${src.uuid}|${tint}`;
    let mat = tintCache.get(key);
    if (!mat) {
      mat = (src as THREE.MeshStandardMaterial).clone();
      (mat as THREE.MeshStandardMaterial).color?.multiply(new THREE.Color(tint));
      tintCache.set(key, mat);
    }
    mesh.material = mat;
  });
  return clone;
}

interface PreparedProp {
  object: THREE.Object3D;
  /** Local-space min Y — Tripo GLBs are origin-centered, so props would
   *  otherwise sink half their height below the floor. */
  minY: number;
}

function prepareProp(scene: THREE.Object3D, tint: string | undefined): PreparedProp {
  const clone = tintedClone(scene, tint);
  const box = new THREE.Box3().setFromObject(clone);
  return { object: clone, minY: box.min.y };
}

interface PropProps {
  spec: LabPropSpec;
  position: [number, number, number];
  zone: LabZone;
  propIndex: number;
}

function PropFrame({
  scene,
  spec,
  position,
  zone,
  propIndex,
}: PropProps & { scene: THREE.Object3D }) {
  const file = LAB_ASSET_FILES[spec.asset];
  const { object, minY } = useMemo(
    () => prepareProp(scene, spec.tint),
    [scene, spec.tint]
  );
  const scale = spec.scale ?? file.targetSize;
  return (
    <group position={position}>
      <AmbientMotionForProp zone={zone} propIndex={propIndex}>
        <primitive
          object={object}
          rotation={[0, spec.rotY ?? 0, 0]}
          scale={scale}
          position={[0, -minY * scale, 0]}
        />
      </AmbientMotionForProp>
    </group>
  );
}

/** Default path: drei suspense loader with module-level eager preload. */
function PropEager(props: PropProps) {
  const { scene } = useGLTF(LAB_ASSET_FILES[props.spec.asset].src);
  return <PropFrame {...props} scene={scene} />;
}

/**
 * Zone-loader path (LAB_ZONE_LOADER=1): reads the session cache populated
 * by ensureZoneAssets. Renders nothing until the GLB arrives (progressive
 * appearance — no suspense, first paint never blocks); a recorded load
 * error degrades to the labeled PROP UNAVAILABLE placeholder.
 */
function PropZoneLoaded(props: PropProps) {
  const { zone, spec } = props;
  const url = LAB_ASSET_FILES[spec.asset].src;
  const gltf = useSyncExternalStore(subscribeZoneAssets, () =>
    getZoneAsset(zone.id, url)
  ) as { scene: THREE.Object3D } | null;
  const errored = useSyncExternalStore(subscribeZoneAssets, () =>
    isZoneAssetErrored(zone.id, url)
  );
  if (errored) {
    return (
      <group position={props.position}>
        <LabPropUnavailable />
      </group>
    );
  }
  if (!gltf) return null;
  return <PropFrame {...props} scene={gltf.scene} />;
}

function Prop(props: PropProps) {
  // Module-level flag is stable for the session — safe to branch components.
  return LAB_ZONE_LOADER ? <PropZoneLoaded {...props} /> : <PropEager {...props} />;
}

export function LabZoneProps({ zone }: { zone: LabZone }) {
  const props = LAB_ZONE_PROPS[zone.id];
  if (!props?.length) return null;
  const [cx, cz] = zoneCenterToScene(zone.center);
  return (
    <group name={`sorl-props-${zone.id}`}>
      {props.map((spec, i) => (
        <LabPropErrorBoundary
          key={`${zone.id}-${spec.asset}-${i}`}
          assetPath={LAB_ASSET_FILES[spec.asset]?.src ?? spec.asset}
        >
          <Prop
            spec={spec}
            position={[cx + spec.offset[0], spec.offset[1], cz + spec.offset[2]]}
            zone={zone}
            propIndex={i}
          />
        </LabPropErrorBoundary>
      ))}
    </group>
  );
}

export function LabZonePropsBoundary({
  zone,
  active = false,
}: {
  zone: LabZone;
  /** True while the actor/camera is engaged with this zone (approach). */
  active?: boolean;
}) {
  // Req 38: when the zone loader flag is on, ensure this zone's assets are
  // loaded (or already cached) before rendering. Default path: eager preload
  // already populated the cache, so this is a no-op.
  useEffect(() => {
    if (!LAB_ZONE_LOADER) return;
    let cancelled = false;
    void (async () => {
      await ensureZoneAssets(zone.id, ZONE_ASSET_MAP, loadZoneGltf);
      if (cancelled) return;
      // Likely-next preload: every zone transits the atrium waypoint, so
      // once any zone is ensured the rest are equally reachable — stream
      // them into the session cache in the background. Session retention
      // means revisits never re-download.
      void preloadZoneAssets(ZONE_ASSET_MAP, loadZoneGltf);
    })();
    return () => {
      cancelled = true;
    };
  }, [zone.id, active]);

  return (
    <Suspense
      fallback={
        <group name={`sorl-props-loading-${zone.id}`}>
          {/* Labeled loading placeholder — dim floor plate + "LOADING PROPS"
              plate while this zone's GLBs resolve; never a silent empty
              group (Req 10.3 / 38.4). */}
          <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[4, 4]} />
            <meshBasicMaterial color="#14181c" transparent opacity={0.25} />
          </mesh>
          <mesh position={[0, 0.9, 0]}>
            <planeGeometry args={[1.6, 0.3]} />
            <meshBasicMaterial
              map={getLabLabelTexture("LOADING PROPS")}
              transparent
              depthWrite={false}
              side={THREE.DoubleSide}
            />
          </mesh>
        </group>
      }
    >
      <LabZoneProps zone={zone} />
    </Suspense>
  );
}
