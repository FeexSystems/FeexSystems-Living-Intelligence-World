import { describe, expect, it } from "vitest";
import { applyGazeFrame, type GazeBoneLike } from "./humanoid-gaze";

/**
 * P0.10/P0.11 — gaze offset must not compound across frames.
 *
 * Bug being guarded (HumanoidModel.tsx ~L338): `bone.rotation.y += offset`
 * ran every frame after `mixer.update(delta)`. For bones the mixer does not
 * rewrite that frame (unkeyed by the active clip, or faded out), the offset
 * stayed in `rotation` and the next `+=` stacked on top — the head drifted
 * further every frame.
 *
 * The fix is snapshot-then-overwrite: recover this frame's pre-offset base
 * (post-mixer value for keyed bones; stored value minus last applied offset
 * for unkeyed bones) and assign `base + offset` — never `+=`.
 */

function makeBone(x = 0.1, y = -0.2): GazeBoneLike & { rotation: { x: number; y: number } } {
  return { rotation: { x, y } };
}

const NEVER_KEYED = () => false;
const ALWAYS_KEYED = () => true;

describe("applyGazeFrame", () => {
  it("does not compound for an unkeyed bone across N frames", () => {
    const bone = makeBone();
    const states = new Map();
    const baseY = bone.rotation.y;
    const baseX = bone.rotation.x;

    for (let i = 0; i < 60; i += 1) {
      // Mixer does not touch this bone — rotation persists between frames.
      applyGazeFrame([bone], states, 0.3, -0.1, NEVER_KEYED);
    }

    expect(bone.rotation.y).toBeCloseTo(baseY + 0.3, 10);
    expect(bone.rotation.x).toBeCloseTo(baseX - 0.1, 10);
  });

  it("does not compound for a keyed bone the mixer rewrites each frame", () => {
    const bone = makeBone();
    const states = new Map();
    const baseY = 0.4;
    const baseX = -0.15;

    for (let i = 0; i < 60; i += 1) {
      // Mixer resets the bone to the animated pose every frame.
      bone.rotation.y = baseY;
      bone.rotation.x = baseX;
      applyGazeFrame([bone], states, 0.3, -0.1, ALWAYS_KEYED);
    }

    expect(bone.rotation.y).toBeCloseTo(baseY + 0.3, 10);
    expect(bone.rotation.x).toBeCloseTo(baseX - 0.1, 10);
  });

  it("restores the exact base pose when the offset decays to zero", () => {
    const bone = makeBone(0.2, 0.5);
    const states = new Map();
    const baseY = bone.rotation.y;
    const baseX = bone.rotation.x;

    for (let i = 0; i < 30; i += 1) {
      applyGazeFrame([bone], states, 0.3, -0.1, NEVER_KEYED);
    }
    for (let i = 0; i < 30; i += 1) {
      applyGazeFrame([bone], states, 0, 0, NEVER_KEYED);
    }

    expect(bone.rotation.y).toBeCloseTo(baseY, 10);
    expect(bone.rotation.x).toBeCloseTo(baseX, 10);
  });

  it("tracks a changing offset without drift", () => {
    const bone = makeBone();
    const states = new Map();
    const baseY = bone.rotation.y;
    const offsets = [0.2, -0.1, 0.4, 0.0, -0.3];

    for (const yaw of offsets) {
      applyGazeFrame([bone], states, yaw, 0, NEVER_KEYED);
    }

    expect(bone.rotation.y).toBeCloseTo(baseY - 0.3, 10);
  });

  it("handles a bone transitioning keyed → unkeyed without losing the offset", () => {
    const bone = makeBone(0, 0);
    const states = new Map();
    let keyed = true;

    // Keyed phase: mixer resets each frame.
    for (let i = 0; i < 10; i += 1) {
      bone.rotation.y = 0.2;
      bone.rotation.x = 0;
      applyGazeFrame([bone], states, 0.3, 0, () => keyed);
    }
    expect(bone.rotation.y).toBeCloseTo(0.5, 10);

    // Unkeyed phase: mixer stops writing; last written value was base+offset.
    keyed = false;
    for (let i = 0; i < 10; i += 1) {
      applyGazeFrame([bone], states, 0.3, 0, () => keyed);
    }
    // Base is whatever the mixer last wrote (0.2); offset must stay 0.3 —
    // not accumulate to 0.2 + 20*0.3.
    expect(bone.rotation.y).toBeCloseTo(0.5, 10);
  });
});
