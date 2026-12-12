import { Component, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  addBroadphaseLayer,
  addObjectLayer,
  box,
  createWorld,
  createWorldSettings,
  enableCollision,
  MotionType,
  registerAllShapes,
  rigidBody,
  sphere,
  updateWorld,
  type RigidBody,
  type World,
} from "crashcat";
import { labActor } from "../../../lib/lab/actor-runtime";
import { zoneInspectionAnchor } from "../../../lib/lab/lab-navigation";
import { LAB_ZONE_IDS } from "../../../lib/lab/lab-zone-graph";
import { FEEX_NOIR } from "../../../landing/config/noir";

/**
 * LabPhysicsProps — crashcat-powered interactive debris (spec upgrade:
 * physics-reactive props, mined from isaac-mason/crashcat + the
 * three-spark dynamic-navmesh demo).
 *
 * A handful of "data shard" props (glowing graphite fragments) are real
 * rigid bodies resting on the lab floor. When the embodied actor walks
 * through them they get knocked away with a small impulse + tumble —
 * the lab becomes reactive, not just animated. Bodies sleep when idle,
 * so the steady-state cost is ~zero; the sim only steps while frames
 * render (frameloop="never" under reduced motion freezes it entirely).
 */

const PHYSICS_DT = 1 / 60;
const MAX_STEPS = 3;
const SHARD_KICK_RADIUS = 1.05;
const SHARD_KICK_IMPULSE = 1.9;

interface ShardSpec {
  position: [number, number, number];
  kind: "box" | "sphere";
  size: number;
}

/** Deterministic shard placement: pairs flanking each zone's inspection
 *  anchor + a loose scatter through the atrium circulation loops. */
function shardLayout(): ShardSpec[] {
  const specs: ShardSpec[] = [];
  for (const id of LAB_ZONE_IDS) {
    const [ax, , az] = zoneInspectionAnchor(id);
    specs.push(
      { position: [ax - 0.9, 0.35, az + 0.4], kind: "box", size: 0.16 },
      { position: [ax + 0.8, 0.3, az - 0.5], kind: "sphere", size: 0.11 },
    );
  }
  // Atrium scatter — on the walkable loops, clear of the glass line.
  const atrium: Array<[number, number]> = [
    [-3.4, -1.6], [3.2, 1.7], [-2.2, 1.9], [2.6, -1.4],
    [0.9, -1.8], [-0.8, 1.5],
  ];
  atrium.forEach(([x, z], i) => {
    specs.push({
      position: [x, 0.3 + (i % 3) * 0.12, z],
      kind: i % 2 === 0 ? "box" : "sphere",
      size: 0.13 + (i % 3) * 0.03,
    });
  });
  return specs;
}

let world: World | null = null;
let objMovingLayer = 0;
let objStaticLayer = 0;

/**
 * crashcat is a 0.0.x pre-release dependency; `createWorld()` can throw on
 * browsers/WASM configurations where its bindings fail to initialise.
 * Physics props are ambience-only, so a failure degrades silently to
 * static shard meshes instead of taking down the whole Canvas via the
 * character-level error boundary.
 */
function getLabPhysicsWorld(): World | null {
  if (world) return world;
  try {
    registerAllShapes();
    const settings = createWorldSettings();
    const broadMoving = addBroadphaseLayer(settings);
    const broadStatic = addBroadphaseLayer(settings);
    objMovingLayer = addObjectLayer(settings, broadMoving);
    objStaticLayer = addObjectLayer(settings, broadStatic);
    enableCollision(settings, objMovingLayer, objStaticLayer);
    enableCollision(settings, objMovingLayer, objMovingLayer);
    settings.gravity = [0, -9.81, 0];
    world = createWorld(settings);

    // Static floor — top surface at y=0.
    rigidBody.create(world, {
      motionType: MotionType.STATIC,
      shape: box.create({ halfExtents: [40, 0.5, 40] }),
      objectLayer: objStaticLayer,
      position: [0, -0.5, 0],
    });
    return world;
  } catch {
    world = null;
    return null;
  }
}

/**
 * Error boundary scoped to LabPhysicsProps only: a crashcat failure must
 * not surface through HumanoidErrorBoundary as "CHARACTER UNAVAILABLE" —
 * the character is fine, only the ambience props are degraded. Renders
 * nothing on failure (the shards simply disappear).
 */
export class LabPhysicsErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function LabPhysicsProps() {
  const specs = useMemo(shardLayout, []);
  const bodiesRef = useRef<RigidBody[]>([]);
  const accumulator = useRef(0);
  const boxMeshRef = useRef<THREE.InstancedMesh>(null);
  const octaMeshRef = useRef<THREE.InstancedMesh>(null);

  // P1.8: 20 shard meshes → 2 instanced draws (one per geometry kind).
  // "sphere" shards render as octahedra, matching the previous per-mesh JSX.
  const { boxEntries, octaEntries } = useMemo(() => {
    const boxEntries: Array<{ spec: ShardSpec; specIndex: number }> = [];
    const octaEntries: Array<{ spec: ShardSpec; specIndex: number }> = [];
    specs.forEach((spec, specIndex) => {
      (spec.kind === "box" ? boxEntries : octaEntries).push({ spec, specIndex });
    });
    return { boxEntries, octaEntries };
  }, [specs]);

  const boxGeometry = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const octaGeometry = useMemo(() => new THREE.OctahedronGeometry(1, 0), []);

  // Shared noir shard material — graphite with a dim rim emissive.
  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: FEEX_NOIR.graphite,
        metalness: 0.55,
        roughness: 0.5,
        emissive: new THREE.Color(FEEX_NOIR.rim),
        emissiveIntensity: 0.28,
      }),
    []
  );

  const composeInstanceMatrix = (
    mesh: THREE.InstancedMesh | null,
    entries: Array<{ spec: ShardSpec; specIndex: number }>,
    getTransform: (specIndex: number) =>
      | { position: readonly [number, number, number] | number[]; quaternion: readonly [number, number, number, number] | number[] }
      | null,
    scaleFor: (size: number) => number,
  ) => {
    // In jsdom (no R3F reconciler) refs are plain DOM elements — the real
    // THREE.InstancedMesh only exists inside a Canvas.
    if (!mesh || !(mesh as THREE.InstancedMesh).isInstancedMesh) return;
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    entries.forEach(({ spec, specIndex }, i) => {
      const t = getTransform(specIndex);
      if (t) {
        p.set(t.position[0], t.position[1], t.position[2]);
        q.set(t.quaternion[0], t.quaternion[1], t.quaternion[2], t.quaternion[3]);
      } else {
        p.set(spec.position[0], spec.position[1], spec.position[2]);
        q.identity();
      }
      const sc = scaleFor(spec.size);
      s.set(sc, sc, sc);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };

  // Static fallback matrices (spec positions) so shards render even when
  // the crashcat world fails to initialise.
  useLayoutEffect(() => {
    for (const mesh of [boxMeshRef.current, octaMeshRef.current]) {
      if (mesh && (mesh as THREE.InstancedMesh).isInstancedMesh) {
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      }
    }
    composeInstanceMatrix(boxMeshRef.current, boxEntries, () => null, (size) => size * 2);
    composeInstanceMatrix(octaMeshRef.current, octaEntries, () => null, (size) => size * 1.6);
  }, [boxEntries, octaEntries]);

  useEffect(() => {
    const w = getLabPhysicsWorld();
    if (!w) return;
    bodiesRef.current = specs.map((s) => {
      const shape =
        s.kind === "box"
          ? box.create({ halfExtents: [s.size, s.size, s.size] })
          : sphere.create({ radius: s.size });
      return rigidBody.create(w, {
        motionType: MotionType.DYNAMIC,
        shape,
        objectLayer: objMovingLayer,
        position: s.position,
        linearDamping: 0.9,
        angularDamping: 0.9,
        friction: 0.7,
        restitution: 0.25,
      });
    });
    return () => {
      for (const body of bodiesRef.current) {
        rigidBody.remove(world!, body);
      }
      bodiesRef.current = [];
    };
  }, [specs]);

  useFrame((_, delta) => {
    const w = world;
    const bodies = bodiesRef.current;
    if (!w || bodies.length === 0) return;

    // Kick shards the actor walks through — radial impulse + tumble.
    const ap = labActor.position;
    for (const body of bodies) {
      const bp = body.position;
      const dx = bp[0] - ap.x;
      const dz = bp[2] - ap.z;
      const dist = Math.hypot(dx, dz);
      if (dist < SHARD_KICK_RADIUS && dist > 0.001 && labActor.isMoving) {
        const nx = dx / dist;
        const nz = dz / dist;
        rigidBody.addImpulseAtPosition(
          w,
          body,
          [nx * SHARD_KICK_IMPULSE, 0.55, nz * SHARD_KICK_IMPULSE],
          [bp[0], bp[1] + 0.05, bp[2]],
        );
      }
    }

    // Fixed-step the sim (clamped) then sync meshes to body transforms.
    accumulator.current = Math.min(accumulator.current + delta, PHYSICS_DT * MAX_STEPS);
    let stepped = 0;
    while (accumulator.current >= PHYSICS_DT && stepped < MAX_STEPS) {
      updateWorld(w, undefined, PHYSICS_DT);
      accumulator.current -= PHYSICS_DT;
      stepped += 1;
    }
    // Sync instanced matrices to body transforms (2 draw calls total).
    const bodyTransform = (specIndex: number) => {
      const body = bodies[specIndex];
      return body ? { position: body.position, quaternion: body.quaternion } : null;
    };
    composeInstanceMatrix(boxMeshRef.current, boxEntries, bodyTransform, (size) => size * 2);
    composeInstanceMatrix(octaMeshRef.current, octaEntries, bodyTransform, (size) => size * 1.6);
  });

  return (
    <group name="sorl-physics-props">
      <instancedMesh
        ref={boxMeshRef}
        args={[boxGeometry, material, boxEntries.length]}
        name="sorl-physics-boxes"
        frustumCulled={false}
        castShadow
      />
      <instancedMesh
        ref={octaMeshRef}
        args={[octaGeometry, material, octaEntries.length]}
        name="sorl-physics-octahedra"
        frustumCulled={false}
        castShadow
      />
    </group>
  );
}
