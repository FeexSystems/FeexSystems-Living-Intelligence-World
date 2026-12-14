# Implementation Plan — feex-sorl-avatar-v2

**Status:** done
**Updated:** 2026-12-14

Ordered, executable tasks for converting the staged AvatarSDK v2 persona + 24 clip FBX into a verified, provenance-attested GLB + clip library, wired into the runtime **behind manifest flags** with v1 remaining active. One phase = one commit; every phase ends with its DoD verification. No `active: true` flip and no `public/` promotion happens inside this plan — the final task is an explicit STOP gate.

Ground rules applied throughout: fail-closed on sha256/manifest/fidelity mismatches; honest aliases only; no silent drops; `.temp/fbx-inspect/` prototype files are productized, never imported, and deleted before the first commit that touches `scripts/`.

---

## Phase 1 — Staging decision, provenance guard, and shared authoring library

_Commit 1. Requirements: 1.1–1.5, 10.6. Files: `scripts/authoring/lib/*`, `package.json` (author script scaffold only)._

- [x] 1.1 Decide the fate of `assets/feex-sorl/character/incoming/` (1.5 GB FBX evidence)
  - Check `.gitattributes` (absent) and `.gitignore` (has `.temp/`, `temp/`; no `*.fbx`/`*.glb` rules) and existing conventions: GLBs are committed plainly (e.g. `public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb` 14 MB, `assets/feex-sorl/character/*.glb` 18–20 MB); git-lfs filters are configured in repo config but `git lfs ls-files` is empty — no LFS pointers exist today.
  - **Decision to record in this tasks.md + `incoming/PROVENANCE.md`:** default = **evidence-only, untracked** (matches design §8: "committing 1.5 GB of FBX is out of scope"). If maintainers later require it in VCS, use Git LFS via a new `.gitattributes` entry — that is a separate reviewed decision, not part of this spec's commits.
  - Confirm `incoming/` is read-only evidence: no script writes inside it.
  - _Requirements: 1.1, 1.4_

- [x] 1.2 Productize the prototype into `scripts/authoring/lib/sorl-v2-common.mjs`
  - Port (rewrite as repo-conventional ESM, do NOT copy verbatim) from `.temp/fbx-inspect/`: `FileReader` polyfill + `window`/`URL.createObjectURL` stub (`file-reader-shim.mjs`, `inspect.mjs`/`to-glb*.mjs` patterns) into `installNodeShims()`.
  - Implement `loadFbx(path)` (readFileSync → ArrayBuffer → `FBXLoader().parse`), `readGlbJson`/`writeGlbJson` (GLB 12-byte header + `0x4E4F534A`/`0x004E4942` chunks, 4-byte alignment), `injectGlbTextures(glbBuf, slots)` (PNG blob → bufferView/image/texture + material slot patching, port of `to-glb3.mjs` logic), `sha256File(path)`, `loadIncomingManifest(dir)` + `assertListed(file)`.
  - Implement `mapBoneName(name)` = `CONTRACT[name] ?? name` and `rewriteClipTracks(clip, mapFn)` via `THREE.PropertyBinding.parseTrackName`; throw on unparseable track names.
  - Dependencies: `three`, `three/examples/jsm/loaders/FBXLoader.js`, `three/examples/jsm/exporters/GLTFExporter.js` — no new runtime deps.
  - _Requirements: 1.2, 1.4, 4.1, 4.2_

- [x] 1.3 Create `scripts/authoring/lib/sorl-v2-maps.json`
  - `contractBoneMap` mirrors `AVATAR_SDK_CONTRACT_BONE_MAP` in `client/lib/lab/avatarsdk-persona-map.ts` (`null` = keep original name).
  - `clipNameMap`: one entry per convertible clip FBX — filename stem → snake_case id (`Waving`→`waving`, `left turn 90`→`left_turn_90`, `left strafe walking`→`left_strafe_walking`, etc.).
  - `excludedSources`: `model.fbx` (geometry duplicate, stray take only), `left turn 90.fbx` (FBXLoader parse failure → fbx2gltf fallback).
  - _Requirements: 3.2, 3.3, 8.5_

- [x] 1.4 Drift + unit tests for the library
  - `scripts/authoring/lib/sorl-v2-maps.test.ts`: deep-equal `contractBoneMap` vs `AVATAR_SDK_CONTRACT_BONE_MAP`; `clipNameMap` covers every manifest clip file exactly once.
  - Colocated tests for `mapBoneName`/`rewriteClipTracks`: rename, null-map passthrough, unmapped preservation, unparseable track names throw.
  - `assertListed` rejects an unlisted filename.
  - _Requirements: 1.4, 4.1, 4.2, 4.3_

- [x] 1.5 Delete `.temp/fbx-inspect/` prototype artifacts
  - After productization is verified, delete the directory (it is gitignored, so this is housekeeping — nothing from it may be imported or committed per Req 10.6).
  - _Requirements: 10.6_

- [ ] 1.6 Phase verification — commit 1
  - `npx vitest run scripts/authoring/lib/` green; `npm run typecheck` clean; `npm run lint` no new errors.
  - Commit: `feat(authoring): add feex-sorl-v2 staging guard and shared conversion library`

---

## Phase 2 — Character conversion (`avatar.fbx` → verified raw GLB)

_Commit 2. Requirements: 2.1–2.5, 1.2, 1.5. Files: `scripts/authoring/convert-feex-sorl-v2-avatar.mjs`, `assets/feex-sorl/character/v2/` (generated)._

- [x] 2.1 Implement `scripts/authoring/convert-feex-sorl-v2-avatar.mjs`
  - Guard: `avatar.fbx` sha256 == `incoming-manifest.json`; reject unlisted siblings (fail closed, report expected/actual digests).
  - `loadFbx` → `THREE.Group`; strip ALL `group.animations` (0.033 s `mixamo.com` stub + `Male_Animation_Walk` are not character data).
  - Rename all bone node names via `mapBoneName` (19 contract joints renamed; `Spine1`, `Neck1/2`, `ForeArm1/2`, eyes, toes, ~40 finger bones keep AvatarSDK names). Pre-flight: assert uniqueness of animated-node names; record duplicate-name collisions in the report (fatal only if an animated node collides).
  - `GLTFExporter().parse(group, { binary: true })` → GLB buffer → `injectGlbTextures` (recover the 13 embedded PNGs: baseColor/normal/ORM/emissive slots per prototype `matTex` logic).
  - Emit `assets/feex-sorl/character/v2/feex-character-avatarsdk-v2.raw.glb`, `assets/feex-sorl/character/v2/skeleton-names.json` (exported skeleton name set for bake coverage checks), and per-mesh fidelity metrics.
  - _Requirements: 1.2, 1.4, 1.5, 2.1, 2.2, 2.3_

- [x] 2.2 Fidelity gate for the character GLB
  - Assert and record in `conversion-report.json`: 9 meshes (`AvatarBody`, `AvatarHead`, `AvatarEyelashes`, `AvatarTeethUpper`, `AvatarTeethLower`, `AvatarLeftEyeball`, `AvatarRightEyeball`, `haircut`, `outfit`), per-mesh + total vertex counts (target 169,998), index counts, skin joint count (93 pre-map / post-map equivalent), ~298 morph targets with `targetNames` preserved (all 15 phonemes `CH DD E FF PP RR SS TH aa ih kk nn oh ou sil` + ARKit set), 13 images.
  - Any failing metric → no promotable artifact; report names the failing metric and exits non-zero (Req 2.5). If `targetNames` are dropped by the exporter, stop and extend the injector/report path before proceeding (design Risk 3).
  - _Requirements: 2.1, 2.2, 2.4, 2.5_

- [x] 2.3 Phase verification — commit 2
  - `node scripts/authoring/convert-feex-sorl-v2-avatar.mjs` exits 0; `conversion-report.json` fidelity `pass: true`; `npm run typecheck` clean.
  - Commit: `feat(authoring): convert feex-sorl avatar.fbx to verified raw GLB`

---

## Phase 3 — Clip extraction, bake, packaging, and optimization

_Commit 3. Requirements: 3.1–3.5, 4.1–4.4, 5.1–5.4, 8.1, 8.5. Files: `scripts/authoring/bake-feex-sorl-v2-clips.mjs`, `assets/feex-sorl/character/v2/{clip-manifest.json,conversion-report.json,feex-character-avatarsdk-v2.glb}`._

- [x] 3.1 Implement `scripts/authoring/bake-feex-sorl-v2-clips.mjs` — per-file bake
  - For each of the 24 clip FBX (17 gesture + 7 UAL): guard sha256 vs manifest + `clipNameMap` membership.
  - Take selection: `obj.animations` minus `Male_Animation_Walk`; require exactly 1 candidate else fail the file and record (never guess). UAL files use their single `mixamo.com` take.
  - `clip.name = clipNameMap[fileStem]` (semantic id from filename, never take name); `rewriteClipTracks(clip, mapBoneName)`.
  - Coverage pre-validation: every rewritten track nodeName must exist in `skeleton-names.json`; missing → warn + record in report (no silent drops). Verify post-bake contract-joint coverage where the source take provides it.
  - Record `{ id, glbName, sourceFile, sourceSha256, durationSec, fps, loop, trackCount, contractTrackCount, status }` per clip; durations within ±1 frame @30 fps of manifest else fidelity failure.
  - `Talking At Watercooler` (44.5 s): `loop: "candidate"`, `loopCandidate: true`; runtime LoopRepeat decision deferred to activation review.
  - _Requirements: 3.1–3.5, 4.1–4.4, 5.2_

- [x] 3.2 `left turn 90.fbx` fallback path
  - FBXLoader throws "Unknown property type" → `npx fbx2gltf <in> <out.glb>` (add `fbx2gltf` as pinned devDependency in `package.json`, build-time only — justified: sole fallback for one FBXLoader-incompatible file; no runtime dep), then `GLTFLoader` in Node → identical bake steps.
  - If fallback also fails → `status: "unavailable"` + reason recorded; bake continues; never silent (runtime impact nil — turn states alias `Idle`).
  - _Requirements: 8.5, 10.3_

- [x] 3.3 Merge clips onto avatar skeleton → single GLB
  - Load converted avatar `THREE.Group`, set `group.animations = [bakedClip…]`, `GLTFExporter` → `feex-character-avatarsdk-v2.merged.glb` (bone tracks are ~150 KB each; dedup of the shared character is inherent to the merged format — Req 5.3 satisfied by design).
  - _Requirements: 5.1, 5.3_

- [x] 3.4 Optimize via existing pipeline + budget gate
  - Feed merged GLB through `scripts/authoring/optimize_feex_assets.mjs` (`--compress draco --texture-compress webp`) → `feex-character-avatarsdk-v2.glb` (Draco decoder already wired at `/draco/` via `HumanoidModel.tsx`).
  - Budget: ≤ 55 MB post-optimize. Exceed → non-zero exit; `--waiver <reason>` required and recorded in `conversion-report.json` + cited in this tasks.md (fallback ordering per design Risk 2: texture WebP resize → draco tuning → meshopt only with evidence).
  - _Requirements: 2.4, 5.3, 5.4_

- [x] 3.5 Phase verification — commit 3
  - `node scripts/authoring/bake-feex-sorl-v2-clips.mjs` + optimize run green; `clip-manifest.json` has entries for all 24 sources (ok or honestly unavailable); `npm run typecheck` clean.
  - Commit: `feat(authoring): bake feex-sorl-v2 clip library and optimize merged GLB`

---

## Phase 4 — Verification gates and runtime contract surfaces

_Commit 4. Requirements: 8.1–8.3, 7.1–7.3, 6.2, 6.3. Files: `scripts/verify-feex-sorl-v2-assets.mjs`, `scripts/verify-feex-humanoid-clips.mjs`, `package.json`, `client/lib/lab/{phoneme-morphs.ts,avatarsdk-v2-clips.ts,animation-contract.ts}` + colocated tests._

- [x] 4.1 Extend `scripts/verify-feex-humanoid-clips.mjs` with `--clip-manifest`
  - Verify every `status:"ok"` clip exists in the GLB with matching duration (±1 frame @30fps), non-zero contract-track counts where expected; existing `--sorl` morph/finger checks still apply to the merged GLB.
  - _Requirements: 8.2_

- [x] 4.2 New `scripts/verify-feex-sorl-v2-assets.mjs`
  - Re-checks staged sha256s vs `incoming-manifest.json`, asserts `conversion-report.json` fidelity pass, cross-checks `clip-manifest.json` ↔ GLB animation names/durations, asserts morph `targetNames` include the 15 phonemes + ARKit set, asserts digest registration present.
  - _Requirements: 8.1, 7.1_

- [x] 4.3 `client/lib/lab/phoneme-morphs.ts` + tests
  - `PHONEME_VISEME_MAP: Record<VisemeClass, readonly string[]>` (ordered phoneme candidates per class, e.g. `AA→["aa"]`, `I→["ih"]`, `REST→["sil"]`), `resolvePhonemeIndices(morphTargetDictionary)` per-mesh available indices, `PHONEME_MOUTH_SHAPES` reset set.
  - Tests: every `VisemeClass` resolves ≥1 phoneme present in the v2 morph manifest; weights bounded [0,1]; reset set covers all drivable phoneme shapes.
  - _Requirements: 7.1, 7.3_

- [x] 4.4 `client/lib/lab/avatarsdk-v2-clips.ts` + resolver in `animation-contract.ts`
  - `SORL_V2_CLIPS`: TS mirror of `clip-manifest.json` (`SorlV2ClipMeta`: sourceFile, sourceSha256, durationSec, loop, status).
  - `SORL_V2_ANIMATION_CLIPS: Partial<Record<SorlAnimation, string>>` — honest aliases only per the design candidate table (Idle→`idle`, Walk→`walking`, Talk/Speak→`talking`, Inspect→`inspecting`; Greet/Point resolved at visual review; Think and all unverified states left unfilled → `Idle` fallback). No union extension (Req 10.5).
  - `getActiveSorlAnimationClips()` returns v2 map iff active character id is `feex-character-avatarsdk-v2`, else `SORL_ANIMATION_CLIPS`.
  - Tests: v1 default returns v1 map; simulated v2 active returns v2 map; unfilled aliases fall back to `Idle`.
  - _Requirements: 6.2, 6.3, 10.5_

- [x] 4.5 `package.json` scripts
  - Add `"author:feex-sorl-v2"` (orchestrates guard → convert → bake → optimize → verify) and `"verify:feex-sorl:v2"` (chains the v2 verifier + `--clip-manifest` clip check). `verify:feex-sorl` v1 chain untouched.
  - _Requirements: 8.2_

- [x] 4.6 Phase verification — commit 4
  - `npx vitest run client/lib/lab/phoneme-morphs.test.ts client/lib/lab/animation-contract` + new lib tests green; `node scripts/verify-feex-sorl-v2-assets.mjs` green; `npm run typecheck`, `npm run lint` clean.
  - Commit: `feat(lab): add feex-sorl-v2 clip manifest, phoneme channel, and v2 verifiers`

---

## Phase 5 — Runtime integration behind manifest flags

_Commit 5. Requirements: 6.1–6.5, 7.2, 9.1–9.3. Files: `client/lib/lab/{lab-manifest.ts,actor-state-machine.ts,voice-morphs.ts}`, `client/landing/components/humanoid/HumanoidModel.tsx`, `client/landing/config/humanoid.config.ts`, `scripts/verify-feex-lab-sha256.mjs`, `CHANGELOG.md`, docs._

- [x] 5.1 `lab-manifest.ts` v2 entry (inactive)
  - Append `LAB_CHARACTER_ASSETS` entry `{ id: "feex-character-avatarsdk-v2", src: "/models/feex-sorl/character/feex-character-avatarsdk-v2.glb", kind: "avatarsdk-candidate-v2", active: false, provenanceKey: "feex-character-avatarsdk-v2" }` — appended, never reordered; v1 `active: true` untouched.
  - `LAB_ASSET_SHA256["feex-character-avatarsdk-v2"]` = sha256 of the optimized GLB bytes; `LAB_ASSET_PROVENANCE` with `retargetScript`, `blenderVersion: null`, `morphVerification` post-verifier, `license`/`terms` carrying AvatarSDK basis + Quaternius CC0 note pending Req 1.3 confirmation.
  - `verify-feex-lab-sha256.mjs` `EXTRA_PATHS` gains `"feex-character-avatarsdk-v2": "assets/feex-sorl/character/v2/feex-character-avatarsdk-v2.glb"`.
  - _Requirements: 6.1, 1.3, 1.5_

- [x] 5.2 Clip/state resolution wiring
  - `actor-state-machine.ts` `clipFor` switches to `getActiveSorlAnimationClips()` — the only behavioral change (justified in design §9).
  - `humanoid.config.ts` exports `activeHumanoidStateClips()`; `HumanoidModel.tsx` consumes it for `HUMANOID_STATE_CLIPS` lookups. `clip-transition.ts`, `SorlAnimation` union, `HUMANOID_CLIP_NAMES` unchanged.
  - EIL boundary copy (`LOCAL VISUAL SIMULATION / NO PHYSICAL ACTUATION`) untouched.
  - _Requirements: 6.2, 6.4, 6.5, 9.1_

- [x] 5.3 Phoneme-aware face drive
  - `voice-morphs.ts`: add `mouthTargetsForVisemePhoneme(viseme, weight, indices)` — same bounded [0,1] contract, mouth channel only.
  - `HumanoidModel.tsx`: `FaceMesh` resolution extended — mesh enters `faceMeshesRef` if it resolves ARKit OR phoneme indices; per-frame mouth drive prefers phoneme morphs when present, else existing `VISEME_MORPHS` path (v1 unchanged → Req 7.2). Touch `viseme.ts` only if a phoneme passthrough is needed (flagged for review).
  - Tests: phoneme path drives correct indices on a mock mesh; v1-resolution path unchanged.
  - _Requirements: 7.1, 7.2, 7.3_

- [ ] 5.4 Phase verification — commit 5
  - `npm run verify:feex-sorl:v2` green; `npm run verify:feex-sorl` (v1 chain) green; targeted `npx vitest run client/lib/lab/` green; `npm run typecheck`, `npm run build`, `npm run lint` clean; `CHANGELOG.md` updated (user-visible flag-gated asset addition); relevant `docs/` updated.
  - Commit: `feat(lab): wire feex-sorl-v2 avatar behind inactive manifest flags`

---

## Phase 6 — Automated gates, visual review, and STOP before promotion

_No commit for the gate itself; promotion is a separate reviewed step outside this spec._

- [x] 6.1 Full DoD sweep with v2 inactive
  - `npm run typecheck` clean; `npm run test` (full Vitest) green; `npm run build` clean; `npm run lint` no new errors; `npm run verify:feex-sorl:v2` and `npm run verify:feex-sorl` both green.
  - _Requirements: 8.1–8.3_

- [x] 6.2 Headless/render check of v2 clip coverage
  - Load the v2 GLB headlessly (or via existing render-check tooling): confirm every `status:"ok"` clip in `clip-manifest.json` binds to skeleton nodes, all `SORL_V2_ANIMATION_CLIPS` aliases resolve, and no console errors / missing-clip warnings for `SorlAnimation` states + `HUMANOID_STATE_CLIPS` transitions.
  - _Requirements: 8.3_

- [x] 6.3 Candidate GLB generation confirmed
  - `assets/feex-sorl/character/v2/feex-character-avatarsdk-v2.glb` exists, sha256 matches `LAB_ASSET_SHA256`, budget ≤55 MB or waiver recorded.
  - _Requirements: 2.4, 5.4_

- [ ] 6.4 Manual visual review (environment-bound — requires human)
  - Capture review frames of the v2 character + key clips (idle, walking, waving, talking) via the dev server / render tooling; record likeness verdict vs the v1 hero in this tasks.md. Likeness cannot be judged headlessly (Req 8.4). Also resolve the deferred honest-alias picks: Greet/Acknowledge (`waving` vs `acknowledging`) and Point (`pointing` vs `pointing_forward`).
  - _Requirements: 8.4, 6.3_

- [x] 6.5 Resolve provenance confirmation (Req 1.3)
  - Confirm Quaternius UAL CC0 status in `PROVENANCE.md`/`docs/FEEX-3D-ANIMATION-INTELLIGENCE.md` before any locomotion-clip promotion; record confirmation in `LAB_ASSET_PROVENANCE`.
  - _Requirements: 1.3_

- [x] 6.6 ⛔ STOP GATE — no promotion inside this spec
  - **STOP.** Do NOT set `active: true`, do NOT copy the GLB into `public/models/feex-sorl/character/`, do NOT remove v1 assets. Promotion (`public/` copy + flag flip + v1 regression re-run) is a **separate reviewed work order/commit** per Req 8.4, 9.2, and design Process 2. Rollback at that stage = flag flip only.
  - Record gate outcome (pass/fail + visual-review verdict) in this tasks.md.
  - _Requirements: 8.4, 9.1–9.3, 10.1_

---

## Tasks Dependency Diagram

```mermaid
flowchart TD
    T11["1.1 incoming/ evidence decision"]
    T12["1.2 sorl-v2-common.mjs lib"]
    T13["1.3 sorl-v2-maps.json"]
    T14["1.4 lib drift/unit tests"]
    T15["1.5 delete .temp/fbx-inspect"]
    T21["2.1 convert avatar.fbx → raw GLB"]
    T22["2.2 character fidelity gate"]
    T31["3.1 bake 24 clips"]
    T32["3.2 left turn 90 fbx2gltf fallback"]
    T33["3.3 merge clips → single GLB"]
    T34["3.4 optimize + 55MB budget"]
    T41["4.1 verifier --clip-manifest"]
    T42["4.2 verify-feex-sorl-v2-assets.mjs"]
    T43["4.3 phoneme-morphs.ts + tests"]
    T44["4.4 avatarsdk-v2-clips.ts + resolver"]
    T45["4.5 package.json scripts"]
    T51["5.1 lab-manifest v2 entry active:false"]
    T52["5.2 clip/state resolution wiring"]
    T53["5.3 phoneme-aware face drive"]
    T61["6.1 full DoD sweep"]
    T62["6.2 headless clip-coverage check"]
    T63["6.3 candidate GLB confirmed"]
    T64["6.4 manual visual review (env-bound)"]
    T65["6.5 Quaternius CC0 confirm"]
    T66["6.6 STOP GATE — no promotion"]

    T11 --> T12
    T12 --> T13
    T13 --> T14
    T12 --> T15
    T14 --> T21
    T21 --> T22
    T22 --> T31
    T32 --> T33
    T31 --> T33
    T33 --> T34
    T34 --> T41
    T34 --> T42
    T44 --> T41
    T43 --> T53
    T42 --> T51
    T44 --> T52
    T51 --> T52
    T53 --> T52
    T45 --> T61
    T51 --> T61
    T52 --> T61
    T53 --> T61
    T61 --> T62
    T62 --> T63
    T63 --> T64
    T64 --> T65
    T65 --> T66

    style T66 fill:#ffcdd2
    style T64 fill:#fff9c4
```

## Post-gate promotion (separate reviewed work order, 2026-12-14)

The ⛔ STOP gate held through Phase 6. Promotion was then authorized by the
owner after the visual review (likeness approved; aliases Greet/Acknowledge
→ `acknowledging`, Point → `pointing`):

- GLB copied byte-identical to `public/models/feex-sorl/character/feex-character-avatarsdk-v2.glb` (sha256 `22aa97a4…` unchanged).
- `LAB_CHARACTER_ASSETS`: v2 `active: true`, v1 `active: false` (rollback = flag flip).
- `SORL_V2_ANIMATION_CLIPS` filled with the reviewed aliases; `useHumanoidState` and the actor state machine now resolve clip names through `getActiveSorlAnimationClips()`/`activeHumanoidStateClips()` so v2 snake_case ids reach the mixer.
- Verifiers green: `verify:feex-sorl:v2`, `verify:feex-sorl` (v1 chain), targeted vitest 116/116, typecheck clean.
