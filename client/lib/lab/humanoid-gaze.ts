/**
 * humanoid-gaze.ts — non-compounding pointer-gaze offset for the humanoid rig.
 *
 * Spec feex-experience-surface-audit P0.11 / Req 6: the previous implementation
 * did `bone.rotation.y += offset` every frame after `mixer.update(delta)`.
 * For bones the mixer does not rewrite that frame (unkeyed by the active
 * clip, or faded out), the offset persisted in `rotation` and the next `+=`
 * stacked on top — the head drifted further every frame.
 *
 * This helper implements snapshot-then-overwrite:
 *   - keyed bones   → the mixer just wrote the animated pose, so the current
 *                     euler IS this frame's base; assign `base + offset`.
 *   - unkeyed bones → the mixer left `rotation` untouched, so the current
 *                     value still carries last frame's offset; recover the
 *                     base as `current - lastApplied` and assign `base + offset`.
 *
 * Euler x/y are stored as independent components and this module is the only
 * writer of the gaze offset, so the recover-by-subtraction is exact.
 */

/** Minimal structural type — satisfied by THREE.Object3D. */
export interface GazeBoneLike {
  rotation: { x: number; y: number };
  /** Optional identifiers used by mixerWrites callbacks (THREE.Object3D has both). */
  name?: string;
  uuid?: string;
}

export interface GazeBoneState {
  /** Offset applied on the previous frame (for base recovery). */
  appliedYaw: number;
  appliedPitch: number;
}

/**
 * True when the animation mixer wrote this bone's rotation this frame
 * (i.e. an active action with weight > 0 has a rotation track bound to it).
 * Injected so this module stays pure and unit-testable.
 */
export type MixerWritesBone = (bone: GazeBoneLike) => boolean;

export function createGazeState(): Map<GazeBoneLike, GazeBoneState> {
  return new Map();
}

/**
 * Apply a bounded gaze offset to each bone for one frame.
 * `yaw`/`pitch` are the already-damped, already-clamped offsets (radians);
 * callers own the GAZE_LIMITS bounds.
 */
export function applyGazeFrame(
  bones: readonly GazeBoneLike[],
  states: Map<GazeBoneLike, GazeBoneState>,
  yaw: number,
  pitch: number,
  mixerWrites: MixerWritesBone,
): void {
  for (const bone of bones) {
    let state = states.get(bone);
    if (!state) {
      state = { appliedYaw: 0, appliedPitch: 0 };
      states.set(bone, state);
    }
    const written = mixerWrites(bone);
    const baseYaw = written ? bone.rotation.y : bone.rotation.y - state.appliedYaw;
    const basePitch = written ? bone.rotation.x : bone.rotation.x - state.appliedPitch;
    bone.rotation.y = baseYaw + yaw;
    bone.rotation.x = basePitch + pitch;
    state.appliedYaw = yaw;
    state.appliedPitch = pitch;
  }
}
