import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { labActor } from "../../../lib/lab/actor-runtime";

/**
 * LabPhysicalInteractionsRig — world-space physical-verb effects
 * (feex-sorl-conversational-first T6 / REQ-006).
 *
 * The dock stamps labActor.physicalAction on interaction arrival;
 * this rig renders an expanding contact ring + floor disc at the
 * interaction target, steers the actor's facing toward the point while
 * the beat is live, and clears the action at its deadline. Tones:
 *   scan    — cyan sweep ring   (SEARCH / POINT)
 *   contact — warm amber pulse  (TOUCH)
 *   toggle  — magenta flare     (TOGGLE / OPERATE)
 *
 * Local visual simulation only — no physical actuation implied.
 */

const TONE_COLORS: Record<string, string> = {
  scan: "#37e0ff",
  contact: "#ffb454",
  toggle: "#ff5ce1",
};

const MAX_RADIUS = 1.6;
const DISC_Y = 0.06;
const RING_Y = 0.1;

function yawToward(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
): number {
  return Math.atan2(toX - fromX, toZ - fromZ);
}

export function LabPhysicalInteractionsRig() {
  const ringRef = useRef<THREE.Mesh>(null);
  const discRef = useRef<THREE.Mesh>(null);
  const startedAt = useRef<number | null>(null);

  const ringGeometry = useMemo(() => new THREE.RingGeometry(0.86, 1, 48), []);
  const discGeometry = useMemo(() => new THREE.CircleGeometry(1, 40), []);

  useEffect(() => {
    return () => {
      ringGeometry.dispose();
      discGeometry.dispose();
    };
  }, [ringGeometry, discGeometry]);

  useFrame(() => {
    const action = labActor.physicalAction;
    const ring = ringRef.current;
    const disc = discRef.current;
    if (!ring || !disc) return;

    const now = performance.now();

    if (!action || now >= action.until) {
      if (action && now >= action.until) {
        labActor.physicalAction = null;
        labActor.desiredYaw = null;
      }
      startedAt.current = null;
      ring.visible = false;
      disc.visible = false;
      return;
    }

    if (startedAt.current === null || startedAt.current > now) {
      startedAt.current = now;
    }
    const t = Math.min(1, (now - startedAt.current) / Math.max(1, action.until - startedAt.current));
    const [px, , pz] = action.point;

    // Face the interaction target while the beat is live (post-arrival
    // channel — ActorNavigationRig damps yaw toward desiredYaw).
    if (!labActor.isMoving) {
      labActor.desiredYaw = yawToward(
        labActor.position.x,
        labActor.position.z,
        px,
        pz,
      );
    }

    const ease = 1 - Math.pow(1 - t, 2);
    const pulse = 0.75 + 0.25 * Math.sin(t * Math.PI * 3);
    const radius = 0.35 + ease * (MAX_RADIUS - 0.35);

    ring.visible = true;
    disc.visible = true;
    ring.position.set(px, RING_Y, pz);
    disc.position.set(px, DISC_Y, pz);
    ring.scale.setScalar(radius * pulse);
    disc.scale.setScalar(radius * 0.8);
    disc.rotation.x = -Math.PI / 2;

    const color = TONE_COLORS[action.tone] ?? TONE_COLORS.scan;
    (ring.material as THREE.MeshBasicMaterial).color.set(color);
    (ring.material as THREE.MeshBasicMaterial).opacity =
      (1 - t) * 0.9 + 0.1;
    (disc.material as THREE.MeshBasicMaterial).color.set(color);
    (disc.material as THREE.MeshBasicMaterial).opacity =
      (1 - t) * 0.35 + 0.05;
  });

  return (
    <group name="sorl-physical-actions">
      <mesh
        ref={ringRef}
        geometry={ringGeometry}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={false}
      >
        <meshBasicMaterial
          color="#37e0ff"
          transparent
          opacity={0}
          side={THREE.DoubleSide}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <mesh
        ref={discRef}
        geometry={discGeometry}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={false}
      >
        <meshBasicMaterial
          color="#37e0ff"
          transparent
          opacity={0}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}
