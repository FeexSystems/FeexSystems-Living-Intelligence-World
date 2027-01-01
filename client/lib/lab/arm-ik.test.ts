import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { resolveArmChain, solveTwoBoneArmIk } from "./arm-ik";

function makeRig(names: readonly [string, string, string]) {
  const root = new THREE.Group();
  const upper = new THREE.Bone();
  upper.name = names[0];
  upper.position.set(0.2, 1.4, 0);

  const forearm = new THREE.Bone();
  forearm.name = names[1];
  forearm.position.set(0, -0.3, 0);

  const hand = new THREE.Bone();
  hand.name = names[2];
  hand.position.set(0, -0.28, 0);

  forearm.add(hand);
  upper.add(forearm);
  root.add(upper);
  root.updateMatrixWorld(true);
  return { root, upper, forearm, hand };
}

function hasFiniteQuat(q: THREE.Quaternion): boolean {
  return (
    Number.isFinite(q.x) &&
    Number.isFinite(q.y) &&
    Number.isFinite(q.z) &&
    Number.isFinite(q.w)
  );
}

describe("arm-ik", () => {
  it("resolves both v2 contract bone names and AvatarSDK fallback names", () => {
    const v2 = makeRig(["upperarm_R", "forearm_R", "hand_R"]);
    const chainV2 = resolveArmChain(v2.root, "R");
    expect(chainV2?.upper).toBe(v2.upper);
    expect(chainV2?.forearm).toBe(v2.forearm);
    expect(chainV2?.hand).toBe(v2.hand);

    const legacy = makeRig(["LeftArm", "LeftForeArm", "LeftHand"]);
    const chainLegacy = resolveArmChain(legacy.root, "L");
    expect(chainLegacy?.upper).toBe(legacy.upper);
    expect(chainLegacy?.hand).toBe(legacy.hand);
  });

  it("moves hand closer to reachable targets and converges accurately at weight 1", () => {
    const rig = makeRig(["upperarm_R", "forearm_R", "hand_R"]);
    const chain = resolveArmChain(rig.root, "R")!;
    const before = new THREE.Vector3();
    chain.hand.getWorldPosition(before);

    const target = new THREE.Vector3(0.25, 1.32, 0.42);
    const beforeDist = before.distanceTo(target);
    const solved = solveTwoBoneArmIk(chain, target, 1);

    const after = new THREE.Vector3();
    chain.hand.getWorldPosition(after);
    const afterDist = after.distanceTo(target);

    expect(solved).toBe(true);
    expect(afterDist).toBeLessThan(beforeDist);
    expect(afterDist).toBeLessThan(0.08);
    expect(hasFiniteQuat(chain.upper.quaternion)).toBe(true);
    expect(hasFiniteQuat(chain.forearm.quaternion)).toBe(true);
  });

  it("clamps distant targets smoothly along the shoulder ray without NaN", () => {
    const rig = makeRig(["upperarm_R", "forearm_R", "hand_R"]);
    const chain = resolveArmChain(rig.root, "R")!;
    const target = new THREE.Vector3(5, 1.5, 10);

    const solved = solveTwoBoneArmIk(chain, target, 1);
    const shoulder = new THREE.Vector3();
    const hand = new THREE.Vector3();
    chain.upper.getWorldPosition(shoulder);
    chain.hand.getWorldPosition(hand);

    expect(solved).toBe(true);
    expect(hand.distanceTo(shoulder)).toBeLessThanOrEqual(0.58 * 0.99);
    expect(hasFiniteQuat(chain.upper.quaternion)).toBe(true);
    expect(hasFiniteQuat(chain.forearm.quaternion)).toBe(true);
  });

  it("preserves pose at weight 0 and rejects degenerate zero-distance targets", () => {
    const rig = makeRig(["upperarm_R", "forearm_R", "hand_R"]);
    const chain = resolveArmChain(rig.root, "R")!;
    const origUpper = chain.upper.quaternion.clone();

    expect(solveTwoBoneArmIk(chain, new THREE.Vector3(0.2, 1.4, 0.4), 0)).toBe(false);
    expect(chain.upper.quaternion.equals(origUpper)).toBe(true);

    // Exact shoulder position -> zero-distance degenerate target
    expect(solveTwoBoneArmIk(chain, new THREE.Vector3(0.2, 1.4, 0), 1)).toBe(false);
    expect(hasFiniteQuat(chain.upper.quaternion)).toBe(true);
  });
});
