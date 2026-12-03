import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  findLabPath,
  zoneInspectionAnchor,
  zoneApproachAnchor,
} from "../../../lib/lab/lab-navigation";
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
  group: THREE.Group | null;
  position: THREE.Vector3;
  yaw: number;
  path: [number, number, number][];
  pathIndex: number;
  pathPending: boolean;
  dwell: number;
  speed: number;
  phase: number;
}

const drones: Drone[] = Array.from({ length: DRONE_COUNT }, (_, i) => ({
  group: null,
  position: new THREE.Vector3(
    LAB_HUMANOID_STAGING[0] + (i - 1) * 1.4,
    1.6 + i * 0.3,
    LAB_HUMANOID_STAGING[2] + 0.8,
  ),
  yaw: 0,
  path: [],
  pathIndex: 0,
  pathPending: false,
  dwell: i * 1.7, // stagger first picks
  speed: DRONE_SPEED * (0.85 + i * 0.12),
  phase: i * 2.1,
}));

const _dir = new THREE.Vector3();

function pickTarget(drone: Drone): void {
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
  void findLabPath(from, target).then((path) => {
    drone.path = path.map(
      (p) => [p[0], 0, p[2]] as [number, number, number],
    );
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

  useEffect(() => {
    // Kick off first patrol legs once mounted.
    for (const d of drones) pickTarget(d);
    return () => {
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

    drones.forEach((d, i) => {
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
      g.position.set(d.position.x, 1.55 + i * 0.28 + bob, d.position.z);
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
