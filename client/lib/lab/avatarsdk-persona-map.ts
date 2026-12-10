/**
 * AvatarSDK persona avatar → FEEX character-contract mapping.
 *
 * Source: feex-sorl-humanoid-bay-avatar.glb (AvatarSDK export, user-supplied).
 * Inspected 2026-11-28: 73-joint UE4-mannequin-style skeleton, 84 ARKit-named
 * morph target entries (51 unique channels across 3 meshes — see
 * AVATAR_SDK_MORPH_STATUS), zero animations, 18MB.
 *
 * STATUS: retarget APPLIED 2026-11-28 via scripts/authoring/
 * retarget_avatarsdk_persona.py (Blender 5.3 headless). Output:
 * feex-sorl-humanoid-bay-avatar-contract.glb — 19/19 contract joints,
 * 84 morph target entries (51 unique channels) preserved, height normalized
 * to 1.9m, junk meshes stripped. Finger/intermediate bones retained as
 * extras (73 total).
 * Remaining: animation clips (retarget_feex_character.py variant) and
 * KTX2/Draco compression. Registered as inactive candidate in
 * lab-manifest.ts pending visual review.
 *
 * Source GLBs live under assets/feex-sorl/character/ — OUTSIDE public/ so
 * they are not deployed to hosting while the candidate is inactive.
 */

/** AvatarSDK joint name → contract joint name. null = auxiliary, no contract joint. */
export const AVATAR_SDK_CONTRACT_BONE_MAP: Record<string, string | null> = {
  // Hips/spine — contract has spine + chest only; Spine1 is intermediate.
  Hips: "hips",
  Spine: "spine",
  Spine1: null, // intermediate — fold into spine or chest at retarget
  Spine2: "chest",
  // Neck chain — contract has single neck.
  Neck: "neck",
  Neck1: null,
  Neck2: null,
  Head: "head",
  // Eyes/head end — auxiliary.
  LeftEye: null,
  RightEye: null,
  HeadTop_End: null,
  // Left arm — Shoulder≈clavicle, Arm≈upperarm, ForeArm chain≈forearm, Hand≈hand.
  LeftShoulder: "clavicle_L",
  LeftArm: "upperarm_L",
  LeftForeArm: "forearm_L",
  LeftForeArm1: null, // wrist intermediate
  LeftForeArm2: null,
  LeftHand: "hand_L",
  // Right arm.
  RightShoulder: "clavicle_R",
  RightArm: "upperarm_R",
  RightForeArm: "forearm_R",
  RightForeArm1: null,
  RightForeArm2: null,
  RightHand: "hand_R",
  // Left leg.
  LeftUpLeg: "thigh_L",
  LeftLeg: "shin_L",
  LeftFoot: "foot_L",
  LeftToeBase: null,
  LeftToe_End: null,
  // Right leg.
  RightUpLeg: "thigh_R",
  RightLeg: "shin_R",
  RightFoot: "foot_R",
  RightToeBase: null,
  RightToe_End: null,
};

/** Contract joints with no AvatarSDK source (should be none — contract ⊂ avatar). */
export const CONTRACT_JOINTS = [
  "hips", "spine", "chest", "neck", "head",
  "clavicle_L", "upperarm_L", "forearm_L", "hand_L",
  "clavicle_R", "upperarm_R", "forearm_R", "hand_R",
  "thigh_L", "shin_L", "foot_L",
  "thigh_R", "shin_R", "foot_R",
] as const;

/**
 * Finger joints (20 per hand × 2 = 40 of the 73 joints — verified against the
 * shipped GLB by verify-feex-humanoid-clips.mjs --sorl) have NO contract
 * equivalent — the contract hands are mitts. Options at retarget:
 *   a) keep fingers in a high-fidelity variant rig (beyond contract scope),
 *   b) let finger joints follow the hand rigidly (delete or freeze).
 */
export const FINGER_JOINT_PATTERN = /Hand(Thumb|Index|Middle|Ring|Pinky)\d$/;

/**
 * Morph targets: VERIFIED via Blender 5.3 headless import — glTF stores
 * targetNames that the raw JSON chunk doesn't expose under extras.
 * 84 total target entries; 51 unique ARKit channels.
 * AvatarHead carries 51 ARKit-named shape keys; AvatarEyelashes 29;
 * AvatarTeethLower 4 (jawForward/jawLeft/jawOpen/jawRight drive teeth).
 *
 * Delta vs PIPELINE_ARKIT_ORDER (arkitMorphMapper.ts):
 *   - extra: eyeWideLeft, eyeWideRight, noseSneerRight
 *   - missing: tongueOut, noseSquintRight
 * Exact-name resolution covers the overlap; unmapped shapes simply
 * won't resolve — safe to use resolveMorphIndices as-is.
 */
export const AVATAR_SDK_MORPH_STATUS = {
  /** Total target entries across all meshes (what the GLB stores). */
  total: 84,
  /** Distinct ARKit channels — what the facial layer can actually drive. */
  uniqueChannels: 51,
  byMesh: { AvatarHead: 51, AvatarEyelashes: 29, AvatarTeethLower: 4 },
  named: true,
  naming: "ARKit camelCase (verified in Blender)",
  deltas: {
    extra: ["eyeWideLeft", "eyeWideRight", "noseSneerRight"],
    missing: ["tongueOut", "noseSquintRight"],
  },
} as const;

export const AVATAR_SDK_ASSET = {
  /** Repo-relative source path (not served — candidate is inactive). */
  path: "assets/feex-sorl/character/feex-sorl-humanoid-bay-avatar.glb",
  contractVariantPath:
    "assets/feex-sorl/character/feex-sorl-humanoid-bay-avatar-contract.glb",
  sizeMb: 18.2,
  skeleton: "UE4-mannequin-style, 73 joints",
  animations: 0,
  compressionRequired: "KTX2 textures + meshopt/Draco before production",
} as const;
