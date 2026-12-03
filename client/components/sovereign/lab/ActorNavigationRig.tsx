import { useRef } from "react";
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
  const pathInFlight = useRef(false);

  useFrame((_, delta) => {
    const actor = labActor;
    const group = actor.group;

    if (!group) return;

    // Kick off path computation when a destination is pending. This lives in
    // useFrame — NOT an effect — because labActor is a mutable singleton:
    // requestActorNavigate() writes it from DOM event handlers and no React
    // state necessarily changes, so an effect could miss the request entirely.
    if (
      actor.destination &&
      actor.pathPending &&
      actor.path.length === 0 &&
      !pathInFlight.current
    ) {
      pathInFlight.current = true;
      const id = ++pathRequestId.current;
      const from: [number, number, number] = [
        actor.position.x,
        actor.position.y,
        actor.position.z,
      ];
      const to = actor.destination;
      void findLabPath(from, to)
        .then((path) => {
          // Discard stale results: a newer requestActorNavigate() replaces the
          // destination array, so a reference check catches superseded paths
          // even when the request id has not advanced yet.
          if (id !== pathRequestId.current || actor.destination !== to) return;
          actor.path = [...path];
          actor.pathIndex = 0;
          actor.pathPending = false;
        })
        .catch(() => {
          // findLabPath is contractually non-throwing, but never leave
          // pathInFlight stuck — the next frame retries the request.
        })
        .finally(() => {
          pathInFlight.current = false;
        });
    }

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
