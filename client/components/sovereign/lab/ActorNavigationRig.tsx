import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { labActor } from "../../../lib/lab/actor-runtime";
import { findLabPath, yawToward } from "../../../lib/lab/lab-navigation";

/**
 * ActorNavigationRig — embodied actor movement controller (spec §4.5).
 *
 * Owns the actor group transform: computes a navmesh path to
 * labActor.destination (once, async), walks it at labActor.speed with
 * damped yaw steering, then fires onArrive and applies desiredYaw
 * (equipment facing). In-place locomotion clips are used — the actor
 * controller owns world-space translation, the mixer owns the pose.
 */

const ARRIVE_DIST = 0.15;
const YAW_DAMP = 7;
const FACE_DAMP = 4;

const _dir = new THREE.Vector3();

export function ActorNavigationRig() {
  const pathRequestId = useRef(0);

  // Kick off path computation when a destination is pending.
  useEffect(() => {
    if (!labActor.destination || !labActor.pathPending) return;
    if (labActor.path.length > 0) return; // already resolved
    const id = ++pathRequestId.current;
    const from: [number, number, number] = [
      labActor.position.x,
      labActor.position.y,
      labActor.position.z,
    ];
    const to = labActor.destination;
    void findLabPath(from, to).then((path) => {
      if (id !== pathRequestId.current) return; // superseded
      labActor.path = [...path];
      labActor.pathIndex = 0;
      labActor.pathPending = false;
    });
  });

  useFrame((_, delta) => {
    const actor = labActor;
    const group = actor.group;

    if (!group) return;

    // --- walking ---
    if (actor.isMoving && actor.path.length > 0 && !actor.pathPending) {
      const target = actor.path[actor.pathIndex];
      if (!target) {
        arrive();
      } else {
        _dir.set(target[0] - actor.position.x, 0, target[2] - actor.position.z);
        const dist = _dir.length();
        if (dist < ARRIVE_DIST) {
          actor.pathIndex += 1;
          if (actor.pathIndex >= actor.path.length) arrive();
        } else {
          _dir.normalize();
          const step = Math.min(actor.speed * delta, dist);
          actor.position.addScaledVector(_dir, step);
          const targetYaw = Math.atan2(_dir.x, _dir.z);
          actor.yaw = dampAngle(actor.yaw, targetYaw, YAW_DAMP, delta);
        }
      }
    } else if (!actor.isMoving && actor.desiredYaw !== null) {
      // Post-arrival: settle facing toward the equipment.
      actor.yaw = dampAngle(actor.yaw, actor.desiredYaw, FACE_DAMP, delta);
      if (Math.abs(angleDelta(actor.yaw, actor.desiredYaw)) < 0.02) {
        actor.desiredYaw = null;
      }
    }

    group.position.copy(actor.position);
    group.rotation.y = actor.yaw;
  });

  function arrive() {
    const actor = labActor;
    const dest = actor.destination;
    actor.isMoving = false;
    actor.mode = "idle";
    actor.path = [];
    actor.pathIndex = 0;
    actor.pathPending = false;
    actor.arrivalCount += 1;
    if (dest) {
      // Explicit facing (e.g. toward equipment) wins; otherwise face
      // along the final travel direction.
      actor.desiredYaw =
        actor.pendingFaceYaw ??
        yawToward(
          [actor.position.x, actor.position.y, actor.position.z],
          dest,
        );
    }
    actor.pendingFaceYaw = null;
    const cb = actor.onArrive;
    actor.onArrive = null;
    cb?.();
  }

  return null;
}

function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function dampAngle(current: number, target: number, lambda: number, delta: number): number {
  return current + angleDelta(current, target) * (1 - Math.exp(-lambda * delta));
}
