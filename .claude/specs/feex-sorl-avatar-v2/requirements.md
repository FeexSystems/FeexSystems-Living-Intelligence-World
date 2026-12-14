# Requirements Document — feex-sorl-avatar-v2

**Status:** in-progress
**Updated:** 2026-12-14

## Introduction

This feature upgrades the active FEEX-SORL humanoid avatar and its animation library. A new AvatarSDK persona export (`avatar.fbx`) plus 24 animation FBX files (17 gesture clips embedding the same persona, 7 Quaternius UAL locomotion clips that are animation-only) are staged under `assets/feex-sorl/character/incoming/` with a machine-readable manifest (`incoming-manifest.json`, sha256 + per-file geometry fingerprints) and human-readable provenance (`PROVENANCE.md`).

The deliverable is a converted, verified, provenance-attested GLB character + clip library that can be integrated into the existing runtime contract (`client/lib/lab/animation-contract.ts`, `actor-state-machine.ts`, `clip-transition.ts`, `client/landing/config/humanoid.config.ts`, `client/lib/lab/lab-manifest.ts`) **behind manifest flags**, with honest aliases only where a verified equivalent exists. Promotion to `public/` and activation remain gated on verification evidence and visual review — no auto-promotion.

Key verified facts treated as ground truth (from `incoming-manifest.json` / `PROVENANCE.md`, inspected 2026-12-14):

- `avatar.fbx`: 9 meshes, 93 bone nodes, 169,998 verts, ~298 morph targets (full ARKit set + 15 phoneme visemes `CH DD E FF PP RR SS TH aa ih kk nn oh ou sil` + body sliders). Textures are embedded PNGs (recoverable blobs).
- All 19 mesh-bearing FBX share identical `AvatarHead` geometry fingerprint `ebae016f457f2141` — one character, all clips compatible.
- 17 gesture FBX (~78 MB each) each embed the same avatar + a `mixamo.com` take (real clip; filename = semantic name) + a stray `Male_Animation_Walk` take (1.2 s) that must be discarded.
- 7 Quaternius UAL locomotion FBX are animation-only (73 bones): idle, jump, walking, left/right strafe walking, left turn 90, right turn 90.
- `left turn 90.fbx` fails three.js `FBXLoader` ("Unknown property type") — needs a Blender path or FBX2glTF fallback.
- All rigs use AvatarSDK bone names; the shipped GLB renamed 19 contract joints via `client/lib/lab/avatarsdk-persona-map.ts` (`AVATAR_SDK_CONTRACT_BONE_MAP`), so clip bake = track-name rewrite, not a solve.
- Proven (uncommitted) Node pipeline prototype exists at `.temp/fbx-inspect/`: FBXLoader → GLTFExporter → custom GLB texture injector produced a valid GLB (9 skins, 298 morph sets, 13 embedded PNGs). Needs Draco/meshopt + texture resize via existing optimize tooling.

## Requirements

### Requirement 1 — Source Staging & Provenance Integrity

**User Story:** As a maintainer, I want the incoming FBX set to remain staged, checksummed, and provenance-attested, so that nothing is promoted or silently mutated before review.

#### Acceptance Criteria

1. WHEN the spec is implemented THEN the system SHALL treat `assets/feex-sorl/character/incoming/` as the sole staging area and SHALL NOT serve any file from it via `public/` or any route.
2. IF a staged FBX file's sha256 differs from `incoming-manifest.json` at any gate THEN the pipeline SHALL fail closed and report the mismatch.
3. WHEN `PROVENANCE.md` license status is incomplete for any file family THEN the pipeline SHALL block promotion of that family until provenance is confirmed (AvatarSDK terms already confirmed by project owner 2026-11-28 per `LAB_ASSET_PROVENANCE`; Quaternius UAL is CC0 per `docs/FEEX-3D-ANIMATION-INTELLIGENCE.md` — confirm before promotion).
4. WHERE conversion tooling runs THEN the system SHALL read `incoming-manifest.json` as the authoritative file inventory and SHALL reject unlisted or unexpected inputs.
5. WHEN a converted artifact is produced THEN the system SHALL record source filename, source sha256, converter version/command, and output sha256 in `client/lib/lab/lab-manifest.ts` (`LAB_ASSET_SHA256`, `LAB_ASSET_PROVENANCE`) before any manifest flag can reference it.

### Requirement 2 — FBX → GLB Conversion Fidelity (Character)

**User Story:** As a developer, I want `avatar.fbx` converted to a GLB that preserves mesh, skin, morph, and texture data, so that the new persona is a drop-in replacement candidate for the current hero.

#### Acceptance Criteria

1. WHEN `avatar.fbx` is converted THEN the output GLB SHALL contain all 9 meshes (`AvatarBody`, `AvatarHead`, `AvatarEyelashes`, `AvatarTeethUpper`, `AvatarTeethLower`, `AvatarLeftEyeball`, `AvatarRightEyeball`, `haircut`, `outfit`) with 169,998 total vertices (tolerance: exact vertex/index counts per mesh recorded in the conversion report).
2. WHEN `avatar.fbx` is converted THEN the output GLB SHALL preserve the full skin (93 bone nodes or the post-mapping equivalent) and all ~298 morph targets, including the 15 phoneme visemes and ARKit set, with names unchanged.
3. WHEN `avatar.fbx` is converted THEN all embedded PNG textures SHALL be recovered into the GLB (no missing material images) and resized/optimized via existing optimize tooling.
4. WHEN `avatar.fbx` is converted THEN the output SHALL be compressed with Draco or meshopt consistent with existing asset pipeline conventions.
5. IF conversion output fails any fidelity check (mesh count, vertex count, morph count, skin joint count, texture presence) THEN the pipeline SHALL NOT emit a promotable artifact and SHALL report the failing metric.

### Requirement 3 — Clip Extraction & Semantic Naming

**User Story:** As a developer, I want each animation FBX reduced to its single semantic clip, so that the runtime library contains only real, correctly named takes.

#### Acceptance Criteria

1. WHEN a gesture FBX is processed THEN the pipeline SHALL extract only the `mixamo.com` take (real clip, duration per manifest) and SHALL discard the stray `Male_Animation_Walk` take.
2. WHEN a clip is named THEN the system SHALL derive the semantic name from the source filename (e.g., `Waving.fbx` → `waving`), never from the `mixamo.com` take name.
3. WHEN the 7 UAL locomotion FBX are processed THEN the pipeline SHALL extract the `mixamo.com` take from each and name them `idle`, `jump`, `walking`, `left_strafe_walking`, `right_strafe_walking`, `left_turn_90`, `right_turn_90` (or the naming convention chosen in design).
4. IF a source FBX contains zero or more than one candidate clip take after filtering THEN the pipeline SHALL fail that file and report it, rather than guessing.
5. WHEN clip durations are recorded THEN they SHALL match `incoming-manifest.json` durations within a stated tolerance (e.g., ±1 frame at 30 fps) and be recorded in the clip library manifest.

### Requirement 4 — Contract-Bone Remap Correctness

**User Story:** As a developer, I want baked clips to target the runtime's contract bone names, so that the existing actor state machine and humanoid config work unchanged.

#### Acceptance Criteria

1. WHEN a clip is baked THEN every track targeting an AvatarSDK bone name in `AVATAR_SDK_CONTRACT_BONE_MAP` (`client/lib/lab/avatarsdk-persona-map.ts`) SHALL be rewritten to the contract name (`hips`, `spine`, `chest`, `neck`, `head`, `clavicle_L/R`, `upperarm_L/R`, `forearm_L/R`, `hand_L/R`, `thigh_L/R`, `shin_L/R`, `foot_L/R`).
2. WHEN a clip is baked THEN tracks on unmapped AvatarSDK bones (fingers, auxiliary bones, eyes) SHALL be preserved under their original names rather than dropped or renamed.
3. IF a clip contains a track on a bone name not present in the character skeleton or the map THEN the pipeline SHALL warn and record it; silent drops are forbidden.
4. WHEN the remap runs THEN the system SHALL verify post-bake that every contract joint expected by `client/lib/lab/animation-contract.ts` has animation coverage where the source take provides it.

### Requirement 5 — Clip-Library Packaging

**User Story:** As a developer, I want a single packaged clip library GLB (or documented per-clip set) with a manifest, so that runtime loading is deterministic and verifiable.

#### Acceptance Criteria

1. WHEN all clips are baked THEN the system SHALL produce clip assets plus a machine-readable clip manifest listing clip id, semantic name, source file + sha256, duration, loop flag, and contract-track count.
2. WHEN `Talking At Watercooler.fbx` (44.5 s) is packaged THEN it SHALL be marked as an ambient/loop candidate with an explicit loop decision recorded in the manifest.
3. WHEN packaging completes THEN total clip-library size SHALL be reported and compared against a budget agreed at design time (gesture FBX are ~78 MB each pre-extraction; deduplication of the shared avatar mesh across clips is required — clips must not each embed a full copy of the character).
4. IF the packaged library exceeds the agreed size budget THEN the pipeline SHALL fail or require explicit waiver before proceeding to runtime integration.

### Requirement 6 — Runtime Integration Behind Manifest Flags

**User Story:** As a product owner, I want the v2 avatar available but inactive by default, so that the live site is unaffected until explicit activation.

#### Acceptance Criteria

1. WHEN v2 assets are integrated THEN `client/lib/lab/lab-manifest.ts` SHALL expose them via flags that default to inactive (`active: false` or equivalent), leaving the current `feex-character-avatarsdk-animated.glb` path unchanged.
2. WHEN a flag is enabled in a review environment THEN the runtime SHALL load the v2 character and clips through the existing contract surfaces (`SORL_ANIMATION_CLIPS`, `HUMANOID_CLIP_NAMES`, `HUMANOID_STATE_CLIPS`, `LAB_CHARACTER_ASSETS`) without modifying their type contracts.
3. IF `SORL_ANIMATION_CLIPS` aliases cannot be honestly filled for a state THEN the alias SHALL remain unfilled or marked unavailable — honest aliases are mandatory; silent placeholder aliases are forbidden.
4. WHERE the EIL boundary copy is rendered (`LOCAL VISUAL SIMULATION / NO PHYSICAL ACTUATION`) THEN it SHALL remain unchanged and unaltered by this feature.
5. WHEN integration lands THEN `client/lib/lab/actor-state-machine.ts` and `clip-transition.ts` SHALL require no behavioral changes beyond consuming the new clip ids, or any required change SHALL be justified in the design doc.

### Requirement 7 — Facial / Viseme Upgrade

**User Story:** As a developer, I want the lip-sync layer to exploit the 15 phoneme visemes, so that speech animation quality improves over the current 7-ARKit-viseme mapping.

#### Acceptance Criteria

1. WHEN the v2 character is active THEN `client/lib/lab/viseme.ts` and `client/lib/lab/voice-morphs.ts` SHALL be able to address the 15 phoneme morphs (`CH DD E FF PP RR SS TH aa ih kk nn ou sil`) in addition to the ARKit set.
2. IF the v1 character remains active THEN the existing 7-viseme path SHALL continue to work unchanged (no regression).
3. WHEN phoneme mapping is implemented THEN the mapping table SHALL be data-driven and covered by unit tests asserting each phoneme maps to a morph target that exists in the v2 GLB.

### Requirement 8 — Verification Gates

**User Story:** As a maintainer, I want automated and manual gates before promotion, so that only verified assets reach `public/` and users.

#### Acceptance Criteria

1. WHEN conversion completes THEN the pipeline SHALL run fidelity checks per Requirement 2 and emit a machine-readable conversion report.
2. WHEN clip baking completes THEN `scripts/verify-feex-humanoid-clips.mjs` (and the `npm run verify:feex-sorl` chain) SHALL pass against the v2 assets, verifying every declared clip loads, has expected duration, and targets contract bones.
3. WHEN runtime integration is ready THEN a headless/render check SHALL confirm all `SorlAnimation` states and `HUMANOID_STATE_CLIPS` transitions render without console errors or missing-clip warnings.
4. WHEN all automated gates pass THEN a manual visual review SHALL be performed and recorded (likeness vs current hero cannot be judged headlessly) before `active: true` or `public/` promotion.
5. WHEN `left turn 90` cannot be loaded via the Node FBXLoader path THEN the system SHALL either convert it via the approved fallback (Blender headless or FBX2glTF — decided in design) or explicitly mark the clip unavailable with the reason recorded; silent omission is forbidden.

### Requirement 9 — Rollback Path

**User Story:** As a maintainer, I want a clean rollback, so that disabling v2 restores the current avatar exactly.

#### Acceptance Criteria

1. WHEN v2 is disabled via manifest flags THEN the runtime SHALL load the existing `feex-character-avatarsdk-animated.glb` and its clip set with zero behavioral difference from today.
2. WHEN v2 assets are staged in `public/models/feex-sorl/character/` (if promoted) THEN the v1 assets SHALL remain in place under distinct filenames until v2 is verified active, at which point removal of v1 SHALL be a separate reviewed commit.
3. IF any verification gate fails post-integration THEN the system SHALL support reverting via flag flip without code changes, and the failure SHALL be recorded in the spec `tasks.md`.

### Requirement 10 — Explicit Non-Goals

**User Story:** As a maintainer, I want scope boundaries fixed upfront, so that the spec does not silently grow.

#### Acceptance Criteria

1. The system SHALL NOT auto-promote any asset to `public/` or set `active: true` without the verification + visual-review gates in Requirement 8.
2. The system SHALL NOT add actuation, robot-control, or physical-world claims; all copy remains within the EIL boundary (`LOCAL VISUAL SIMULATION / NO PHYSICAL ACTUATION`).
3. The system SHALL NOT introduce a Blender dependency unless the design doc justifies it as necessary (currently only needed if `left turn 90` fallback is chosen over FBX2glTF or a Node-side fix).
4. The system SHALL NOT modify immutable artifacts (`workers/autoresearch/evaluator.py`, `benchmark.json`, `guardrails.json`, `search_space.json`) or bypass `.githooks/pre-commit` guards.
5. The system SHALL NOT silently fill `SORL_ANIMATION_CLIPS` aliases for gestures that have no verified semantic equivalent in the `SorlAnimation` union — union extension requires design approval.
6. The system SHALL NOT commit `.temp/fbx-inspect/` prototype artifacts; any tooling promoted from the prototype SHALL be rewritten as repo-conventional scripts under `scripts/` or `tools/`.

## Success Criteria

- A v2 character GLB exists with full mesh/skin/morph/texture fidelity per Requirement 2, attested by sha256 in `LAB_ASSET_SHA256`/`LAB_ASSET_PROVENANCE`.
- A clip library exists containing all extractable clips with correct semantic names, contract-bone tracks, and durations matching the manifest.
- `npm run typecheck`, targeted `npx vitest run`, `npm run build`, `npm run lint`, and `npm run verify:feex-sorl` are clean (per Definition of Done).
- v2 is reachable only behind manifest flags; v1 remains the active default until explicit, reviewed activation.
- No file in `assets/feex-sorl/character/incoming/` is modified; it remains the immutable evidence source.
