/**
 * arm-ik.ts — analytical post-mixer 2-bone arm IK solver for the
 * AvatarSDK v2 skeleton (spec .claude/specs/feex-sorl-lab-overhaul, L2.3).
 *
 * Pure Three.js math with module-level scratch vectors/quaternions so the
 * per-frame R3F callback performs zero heap allocations. Resolves v2
 * contract names (`upperarm_R`/`forearm_R`/`hand_R`) with fallback to
 * raw AvatarSDK names (`RightArm`/`RightForeArm`/`RightHand`).
 */

import * as THREE from "three";

export interface ArmIkChain {
  readonly upper: THREE.Object3D;
  readonly forearm: THREE.Object3D;
  readonly hand: THREE.Object3D;
}

const _shoulderPos = new THREE.Vector3();
const _elbowPos = new THREE.Vector3();
const _handPos = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _targetClamped = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _dirToTarget = new THREE.Vector3();
const _bendAxis = new THREE.Vector3();
const _bendNormal = new THREE.Vector3();
const _upperDirCurrent = new THREE.Vector3();
const _upperDirDesired = new THREE.Vector3();
const _foreDirCurrent = new THREE.Vector3();
const _foreDirDesired = new THREE.Vector3();
const _worldQuat = new THREE.Quaternion();
const _parentWorldQuat = new THREE.Quaternion();
const _deltaQuat = new THREE.Quaternion();
const _origUpperLocal = new THREE.Quaternion();
const _origForeLocal = new THREE.Quaternion();
const _targetUpperLocal = new THREE.Quaternion();
const _targetForeLocal = new THREE.Quaternion();
const _projTmp = new THREE.Vector3();

/** Find the first bone matching any candidate name (case-sensitive, exact). */
function findBone(
  root: THREE.Object3D,
  names: readonly string[],
): THREE.Object3D | null {
  for (const name of names) {
    let found: THREE.Object3D | null = null;
    root.traverse((obj) => {
      if (found) return;
      if ((obj as THREE.Bone).isBone && obj.name === name) {
        found = obj;
      }
    });
    if (found) return found;
  }
  return null;
}

/** Resolve an arm IK chain (`R` or `L`) from the AvatarSDK v2 scene graph. */
export function resolveArmChain(
  root: THREE.Object3D,
  side: "R" | "L" = "R",
): ArmIkChain | null {
  const prefix = side === "R" ? "Right" : "Left";
  const upper = findBone(root, [`upperarm_${side}`, `${prefix}Arm`]);
  const forearm = findBone(root, [`forearm_${side}`, `${prefix}ForeArm`]);
  const hand = findBone(root, [`hand_${side}`, `${prefix}Hand`]);
  if (!upper || !forearm || !hand) return null;
  return { upper, forearm, hand };
}

/**
 * Solve 2-bone analytical arm IK in world space, blending from the current
 * mixer pose toward the solved pose by `weight` in [0, 1].
 *
 * Targets beyond full arm reach are clamped along the shoulder→target ray
 * to `(L1 + L2) * 0.96`, producing a natural directional reach toward
 * distant lab equipment without stretching or singularities.
 */
export function solveTwoBoneArmIk(
  chain: ArmIkChain,
  targetWorld: THREE.Vector3,
  weight: number,
  poleWorld?: THREE.Vector3,
): boolean {
  const w = Math.max(0, Math.min(1, weight));
  if (w <= 0.0001) return false;
  if (
    !Number.isFinite(targetWorld.x) ||
    !Number.isFinite(targetWorld.y) ||
    !Number.isFinite(targetWorld.z)
  ) {
    return false;
  }

  const { upper, forearm, hand } = chain;
  upper.updateMatrixWorld(true);

  upper.getWorldPosition(_shoulderPos);
  forearm.getWorldPosition(_elbowPos);
  hand.getWorldPosition(_handPos);

  const l1 = _shoulderPos.distanceTo(_elbowPos);
  const l2 = _elbowPos.distanceTo(_handPos);
  if (l1 < 0.01 || l2 < 0.01) return false;

  _toTarget.subVectors(targetWorld, _shoulderPos);
  const rawDist = _toTarget.length();
  if (rawDist < 0.0001) return false;

  const minReach = Math.abs(l1 - l2) + 0.02;
  const maxReach = (l1 + l2) * 0.985;
  const rayCap = (l1 + l2) * 0.96;
  const d = Math.max(minReach, Math.min(maxReach, Math.min(rawDist, rayCap)));

  _dirToTarget.copy(_toTarget).divideScalar(rawDist);
  _targetClamped.copy(_shoulderPos).addScaledVector(_dirToTarget, d);

  // Law of cosines for the upper-arm angle relative to shoulder→target ray.
  const cosAngle = Math.max(
    -1,
    Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)),
  );
  const sinAngle = Math.sqrt(Math.max(0, 1 - cosAngle * cosAngle));

  // Default pole vector points slightly down & outward from the shoulder.
  if (poleWorld) {
    _pole.subVectors(poleWorld, _shoulderPos);
  } else {
    _pole.set(0, -1, 0);
  }

  // Orthogonalize pole against shoulder→target ray to form the bend plane.
  _projTmp.copy(_dirToTarget).multiplyScalar(_pole.dot(_dirToTarget));
  _bendAxis.subVectors(_pole, _projTmp);
  if (_bendAxis.lengthSq() < 1e-6) {
    _bendAxis.set(1, 0, 0).cross(_dirToTarget);
    if (_bendAxis.lengthSq() < 1e-6) {
      _bendAxis.set(0, 0, 1).cross(_dirToTarget);
    }
  }
  _bendAxis.normalize();

  // Desired elbow direction in the bend plane.
  _upperDirDesired
    .copy(_dirToTarget)
    .multiplyScalar(cosAngle)
    .addScaledVector(_bendAxis, sinAngle)
    .normalize();

  // Save original mixer-driven local rotations for slerp blending.
  _origUpperLocal.copy(upper.quaternion);
  _origForeLocal.copy(forearm.quaternion);

  // 1) Aim upper arm from current world segment direction to desired.
  _upperDirCurrent.subVectors(_elbowPos, _shoulderPos).normalize();
  _deltaQuat.setFromUnitVectors(_upperDirCurrent, _upperDirDesired);
  upper.getWorldQuaternion(_worldQuat);
  _worldQuat.premultiply(_deltaQuat);
  if (upper.parent) {
    upper.parent.getWorldQuaternion(_parentWorldQuat);
    _targetUpperLocal.copy(_parentWorldQuat).invert().multiply(_worldQuat);
  } else {
    _targetUpperLocal.copy(_worldQuat);
  }
  upper.quaternion.copy(_targetUpperLocal);
  upper.updateMatrixWorld(true);

  // 2) Aim forearm from new elbow position directly toward the clamped target.
  forearm.getWorldPosition(_elbowPos);
  hand.getWorldPosition(_handPos);
  _foreDirCurrent.subVectors(_handPos, _elbowPos);
  _foreDirDesired.subVectors(_targetClamped, _elbowPos);
  if (_foreDirCurrent.lengthSq() > 1e-6 && _foreDirDesired.lengthSq() > 1e-6) {
    _foreDirCurrent.normalize();
    _foreDirDesired.normalize();
    _bendNormal.copy(_foreDirCurrent).cross(_foreDirDesired);
    if (_bendNormal.lengthSq() > 1e-8) {
      _deltaQuat.setFromUnitVectors(_foreDirCurrent, _foreDirDesired);
      forearm.getWorldQuaternion(_worldQuat);
      _worldQuat.premultiply(_deltaQuat);
      if (forearm.parent) {
        forearm.parent.getWorldQuaternion(_parentWorldQuat);
        _targetForeLocal.copy(_parentWorldQuat).invert().multiply(_worldQuat);
      } else {
        _targetForeLocal.copy(_worldQuat);
      }
      forearm.quaternion.copy(_targetForeLocal);
    } else {
      _targetForeLocal.copy(_origForeLocal);
    }
  } else {
    _targetForeLocal.copy(_origForeLocal);
  }

  // Blend smoothly from the mixer pose by weight.
  if (w < 0.9999) {
    upper.quaternion.copy(_origUpperLocal).slerp(_targetUpperLocal, w);
    forearm.quaternion.copy(_origForeLocal).slerp(_targetForeLocal, w);
  }
  upper.updateMatrixWorld(true);
  return true;
}
