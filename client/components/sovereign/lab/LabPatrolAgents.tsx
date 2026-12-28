import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  findLabPath,
  zoneInspectionAnchor,
  zoneApproachAnchor,
} from "../../../lib/lab/lab-navigation";
import { getCachedLabPath } from "../../../lib/lab/nav-path-cache";
import { LAB_ZONE_IDS } from "../../../lib/lab/lab-zone-graph";
import { LAB_HUMANOID_STAGING } from "../../../lib/lab/lab-zones";
import { FEEX_NOIR } from "../../../landing/config/noir";

/**
 * LabPatrolAgents — ambient drone patrols (spec upgrade: flow-field /
 * crowd-lite from navcat + onepath-csharp).
 *
 * Three small "survey drones" wander the lab: each picks a zone
 * inspection anchor, paths to it over the SAME navmesh the actor uses
 * (so they route around carved prop footprints), hovers briefly, then
 * picks another. Purely visual ambience — they don't collide with the
 * actor, but they make the space feel inhabited and demonstrate that
 * the navmesh serves multi-agent queries.
 *
 * Cost: 3 skinned-less meshes + 3 navmesh path queries per few seconds.
 */

const DRONE_COUNT = 3;
const DRONE_SPEED = 0.85;
const ARRIVE_DIST = 0.2;
const DWELL_S = [2.5, 5.5] as const;

interface Drone {
  /** Stable id — keys the nav-path TTL cache per agent (Req 15). */
  id: string;
  group: THREE.Group | null;
  position: THREE.Vector3;
  yaw: number;
  path: [number, number, number][];
  pathIndex: number;
  pathPending: boolean;
  dwell: number;
  speed: number;
  phase: number;
  /** Consecutive empty-path (unreachable) results — drives repick backoff. */
  failStreak: number;
  /** Flight level — path y-coords are ground-plane (y=0); the drone keeps
   *  its own altitude instead of snapping to the navmesh surface. */
  altitude: number;
}

function stagingPosition(i: number): THREE.Vector3 {
  return new THREE.Vector3(
    LAB_HUMANOID_STAGING[0] + (i - 1) * 1.4,
    0,
    LAB_HUMANOID_STAGING[2] + 0.8,
  );
}

function makeDrone(i: number): Drone {
  return {
    id: `drone-${i}`,
    group: null,
    position: stagingPosition(i),
    yaw: 0,
    path: [],
    pathIndex: 0,
    pathPending: false,
    dwell: i * 1.7, // stagger first picks
    speed: DRONE_SPEED * (0.85 + i * 0.12),
    phase: i * 2.1,
    altitude: 1.55 + i * 0.28,
    failStreak: 0,
  };
}

// Module-level so drone state survives frame callbacks, but fully reset on
// every mount — a remount must restart patrols from staging, not resume
// mid-path with a stale pathPending flag (which would stall the drone).
const drones: Drone[] = Array.from({ length: DRONE_COUNT }, (_, i) =>
  makeDrone(i),
);

/** Exported for tests — module-level patrol state (frame callbacks need
 *  stable identities across renders, same pattern as labActor). */
export const labPatrolDrones = drones;

const _dir = new THREE.Vector3();

function pickTarget(drone: Drone, isActive?: () => boolean): void {
  // Alternate inspection (inside zone) and approach (edge) anchors so
  // patrols read as surveying, not commuting.
  const id = LAB_ZONE_IDS[Math.floor(Math.random() * LAB_ZONE_IDS.length)];
  const deep = Math.random() < 0.6;
  const target = deep ? zoneInspectionAnchor(id) : zoneApproachAnchor(id);
  const from: [number, number, number] = [
    drone.position.x,
    0,
    drone.position.z,
  ];
  drone.pathPending = true;
  // Req 15: TTL-cached — repeat queries for the same agent+target inside
  // 500 ms share one navmesh computation instead of re-pathing.
  void getCachedLabPath(drone.id, target, () => findLabPath(from, target))
    .then((path) => {
      if (isActive && !isActive()) return;
      if (path.length === 0) {
        drone.failStreak += 1;
        drone.dwell =
          Math.min(1.5 * 2 ** (drone.failStreak - 1), 12) +
          Math.random() * 1.5;
      } else {
        drone.failStreak = 0;
      }
      drone.path = path.map(
        (p) => [p[0], drone.altitude, p[2]] as [number, number, number],
      );
      drone.pathIndex = 0;
      drone.pathPending = false;
    })
    .catch(() => {
      if (isActive && !isActive()) return;
      drone.failStreak += 1;
      drone.dwell =
        Math.min(1.5 * 2 ** (drone.failStreak - 1), 12) +
        Math.random() * 1.5;
      drone.path = [];
      drone.pathIndex = 0;
      drone.pathPending = false;
    });
}

function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function LabPatrolAgents() {
  const time = useRef(0);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    const isActive = () => mountedRef.current;
    // (Re)initialise patrol state on every mount — covers Strict Mode
    // double-mounts and route remounts. Resetting position/dwell/path
    // here prevents a drone stalling on a pathPending flag orphaned by
    // the previous unmount.
    drones.forEach((d, i) => {
      const fresh = makeDrone(i);
      d.position.copy(fresh.position);
      d.yaw = fresh.yaw;
      d.path = fresh.path;
      d.pathIndex = fresh.pathIndex;
      d.pathPending = fresh.pathPending;
      d.dwell = fresh.dwell;
      d.speed = fresh.speed;
      d.phase = fresh.phase;
      d.altitude = fresh.altitude;
      d.failStreak = fresh.failStreak;
      d.group = null;
      pickTarget(d, isActive);
    });
    return () => {
      mountedRef.current = false;
      for (const d of drones) {
        d.path = [];
        d.pathPending = false;
        d.group = null;
      }
    };
  }, []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    time.current += dt;
    const t = time.current;

    drones.forEach((d) => {
      const g = d.group;
      if (!g) return;

      if (d.dwell > 0) {
        d.dwell -= dt;
        if (d.dwell <= 0 && d.path.length === 0) pickTarget(d);
      } else if (!d.pathPending && d.path.length > 0) {
        const target = d.path[d.pathIndex];
        if (!target || d.pathIndex >= d.path.length) {
          // Arrived — hover, then pick a new zone.
          d.path = [];
          d.pathIndex = 0;
          d.dwell =
            DWELL_S[0] + Math.random() * (DWELL_S[1] - DWELL_S[0]);
        } else {
          _dir.set(target[0] - d.position.x, 0, target[2] - d.position.z);
          const dist = _dir.length();
          if (dist < ARRIVE_DIST) {
            d.pathIndex += 1;
          } else {
            _dir.normalize();
            const step = Math.min(d.speed * dt, dist);
            d.position.x += _dir.x * step;
            d.position.z += _dir.z * step;
            const targetYaw = Math.atan2(_dir.x, _dir.z);
            d.yaw += angleDelta(d.yaw, targetYaw) * (1 - Math.exp(-6 * dt));
          }
        }
      } else if (!d.pathPending && d.path.length === 0 && d.dwell <= 0) {
        pickTarget(d);
      }

      // Hover bob + gentle banking; altitude follows a soft sine so
      // drones read as aircraft, not sliders.
      const bob = Math.sin(t * 1.4 + d.phase) * 0.12;
      const bank = Math.sin(t * 0.9 + d.phase * 1.7) * 0.06;
      g.position.set(d.position.x, d.altitude + bob, d.position.z);
      g.rotation.set(bank, d.yaw, bank * 0.6);
    });
  });

  return (
    <group name="sorl-patrol-agents">
      {drones.map((d, i) => (
        <group
          key={i}
          ref={(g) => {
            d.group = g;
          }}
        >
          {/* Drone body — small emissive core + rotor ring. */}
          <mesh>
            <octahedronGeometry args={[0.14, 0]} />
            <meshStandardMaterial
              color={FEEX_NOIR.steel}
              metalness={0.7}
              roughness={0.35}
              emissive={FEEX_NOIR.signal}
              emissiveIntensity={1.6}
            />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.22, 0.015, 8, 24]} />
            <meshStandardMaterial
              color={FEEX_NOIR.graphite}
              metalness={0.6}
              roughness={0.5}
              emissive={FEEX_NOIR.rim}
              emissiveIntensity={0.5}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}
