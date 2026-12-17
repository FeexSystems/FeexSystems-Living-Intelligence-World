import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { labActor, stopActor, emitActorEvent } from "../../../lib/lab/actor-runtime";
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

/** Req 11.2 — bounded navigation: path-computation wait is capped at
 *  NAV_PENDING_TIMEOUT_S; walking gets NAV_WALK_TIMEOUT_S of motion budget.
 *  The two are separate because async findLabPath latency must not consume
 *  the walk budget — on slow devices it can take seconds, which previously
 *  caused spurious ROUTE UNREACHABLE on long traversals (robotics-sim,
 *  observation-gallery). Walk budget is sized for the longest lab crossing
 *  (~30 m) at degraded frame rates, still strictly bounded. */
const NAV_PENDING_TIMEOUT_S = 15;
// 45 s: headless/software-GL sessions run rAF at ~1 fps, stretching wall
// time far beyond the 1.35 m/s speed implies; still strictly bounded.
const NAV_WALK_TIMEOUT_S = 45;
const STUCK_TICK_S = 1;
const STUCK_DELTA = 0.05;
const STUCK_TICKS = 3;

const _dir = new THREE.Vector3();

export function ActorNavigationRig() {
  const pathRequestId = useRef(0);
  const pathInFlight = useRef(false);
  // Watchdog state — reset whenever a new destination is requested.
  const lastDestRef = useRef<typeof labActor.destination>(null);
  const repathUsed = useRef(false);
  const navElapsed = useRef(0);
  // Path-computation wait gets its own bound: async findLabPath latency
  // must not consume the motion budget — on slow devices it can take
  // seconds, which previously caused spurious ROUTE UNREACHABLE on
  // long traversals (robotics-sim, observation-gallery).
  const pendingElapsed = useRef(0);
  const stuckTimer = useRef(0);
  const stuckAnchor = useRef<{ x: number; z: number } | null>(null);
  const stuckTicks = useRef(0);

  useFrame((_, delta) => {
    const actor = labActor;
    const group = actor.group;

    if (!group) return;

    // --- navigation watchdog (Req 11.2) ---
    // Runs only while a navigation is actually in progress (path pending or
    // actor moving) so a completed walk never trips the timeout.
    const navigating =
      actor.destination !== null && (actor.pathPending || actor.isMoving);
    if (actor.destination !== lastDestRef.current) {
      lastDestRef.current = actor.destination;
      repathUsed.current = false;
      navElapsed.current = 0;
      pendingElapsed.current = 0;
      stuckTimer.current = 0;
      stuckTicks.current = 0;
      stuckAnchor.current = null;
    }

    const failNavigation = () => {
      if (!repathUsed.current) {
        // Exactly one re-path through the normal findLabPath pipeline.
        repathUsed.current = true;
        navElapsed.current = 0;
        pendingElapsed.current = 0;
        stuckTimer.current = 0;
        stuckTicks.current = 0;
        stuckAnchor.current = null;
        pathRequestId.current += 1; // invalidate any in-flight result
        pathInFlight.current = false;
        actor.path = [];
        actor.pathIndex = 0;
        actor.pathPending = actor.destination !== null;
        return;
      }
      // Second failure — stop cleanly and report honestly. arrivalCount is
      // NOT incremented, so deferred speak-on-arrival never fires.
      actor.lastNavError = "ROUTE UNREACHABLE";
      actor.navErrorCount += 1;
      actor.onArrive = null;
      actor.pendingFaceYaw = null;
      stopActor();
    };

    if (navigating) {
      if (actor.pathPending) {
        pendingElapsed.current += delta;
        if (pendingElapsed.current >= NAV_PENDING_TIMEOUT_S) failNavigation();
      } else {
        pendingElapsed.current = 0;
        navElapsed.current += delta;
        if (navElapsed.current >= NAV_WALK_TIMEOUT_S) {
          failNavigation();
        } else if (
          actor.isMoving &&
          !actor.pathPending &&
          actor.path.length > 0
        ) {
          // Anchor at eligibility start so each ~1 s tick measures a full
          // 1 s window of travel — three consecutive still ticks ⇒ stuck.
          if (!stuckAnchor.current) {
            stuckAnchor.current = { x: actor.position.x, z: actor.position.z };
          }
          stuckTimer.current += delta;
          if (stuckTimer.current >= STUCK_TICK_S) {
            stuckTimer.current = 0;
            const moved = Math.hypot(
              actor.position.x - stuckAnchor.current.x,
              actor.position.z - stuckAnchor.current.z,
            );
            if (moved <= STUCK_DELTA) stuckTicks.current += 1;
            else stuckTicks.current = 0;
            stuckAnchor.current = { x: actor.position.x, z: actor.position.z };
            if (stuckTicks.current >= STUCK_TICKS) failNavigation();
          }
        }
      }
    }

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
          if (path.length < 2) {
            // No verified route: use the existing bounded retry, never direct movement.
            actor.pathPending = false;
            failNavigation();
            return;
          }
          actor.path = [...path];
          actor.pathIndex = 0;
          actor.pathPending = false;
        })
        .catch(() => {
          // Path computation failure must fail closed, not bypass obstacles.
          if (id === pathRequestId.current && actor.destination === to) {
            actor.pathPending = false;
            failNavigation();
          }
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
    // P2.9: semantic arrival beat — the animation machine records it and
    // the runtime raises the one-shot arrival-inspect clip.
    emitActorEvent({ type: "ARRIVED" });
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
