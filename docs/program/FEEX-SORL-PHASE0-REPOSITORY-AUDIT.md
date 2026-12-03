# FEEX-SORL Phase 0 — Repository Audit (Embodied Laboratory Redesign)

**Document ID:** FEEX-SORL-P0-AUDIT-002
**Branch:** `feat/feex-sorl-character-gate`
**Commit:** `1ca516a` — `fix(ai-gateway): add LOCAL_LLM_DISABLED kill-switch, deterministic tests`
**Audited:** 2026-11-28
**Authority:** FEEX SORL — Embodied Laboratory Experience mega-spec §19 Phase 0 + §22
**Prior audit:** `FEEX-SORL-PHASE0-BASELINE-AUDIT.md` (2026-11-23, branch `feat/feex-sorl-lab`, base `9f68ac2`) — superseded; this audit reflects the character-gate branch state.

**Scope honesty:** static source + binary inspection only. No dev server was run; no visual QA, no clip playback verification, no CI run evidence was executed for this commit. Items marked *Not observed* were searched and absent.

---

## 1. Active character GLB — Confirmed

| Field | Value | Evidence |
|---|---|---|
| Runtime asset | `/models/feex-sorl/character/feex-character-avatarsdk-animated.glb` | `client/lib/lab/lab-manifest.ts:52` (`LAB_CHARACTER_ASSETS[0].active = true`) → `humanoid.config.ts:73` (`HUMANOID_MODEL.src`) |
| SHA-256 | `404c22e52fc0586982b602f2d3a291c514cce8b82da411723750c3b6a5d2158a` | computed over file bytes (node crypto); supersedes `d3b4534e…6dad5e` after the 2026-12-01 orphan-block prune |
| Size | 13.4 MiB (14,081,748 bytes) | binary header parse |
| Animations | **17 named clips**: Death, Sit, Dance, Explain, Aware, Speak, Point, Inspect, Think, Listen, Sneak, Run, Walk, Idle, Acknowledge, Unavailable, HeadShake | GLB `animations[]` |
| Skeleton | 1 skin, **73 joints** — full finger chains present (`LeftHandThumb1-4`, `Index1-4`, `Middle1-4`, `Ring1-4`, `Pinky1-4`, both hands) | GLB `skins[0].joints`, node names |
| Animated tracks | Every clip has 219 channels covering all 73 nodes, **including 40 finger tracks** | channel→node resolution |
| Morph targets | 84 total across primitives (Mesh_1:29, Mesh_2:51, Mesh_5:4) | GLB `mesh.primitives[].targets` |
| Root motion | **Zero `Hips` translation tracks in Walk** — clips are already in-place | channel inspection |
| Contract bones | Lower-body chain uses contract names (`hips`, `spine`, `chest`, `neck`, `head`, `thigh_L`…) while fingers/intermediate bones keep AvatarSDK names (`LeftHandIndex1`, `LeftForeArm1`…) | node names |

**Evidence inconsistency (spec §2.G) — Confirmed.** Three sources disagree:
- `lab-manifest.ts` marks the AvatarSDK animated GLB `active: true`.
- `lab-world-model.ts:125-147` (`getLabCharacterEvidence`) still reports `SIMULATED … feex-sovereign-synthetic.glb (ROLLBACK)` because `LAB_ASSETS.humanoid.src` is `null` and `LAB_ASSET_SHA256` is an **empty map** (`lab-manifest.ts:28`).
- `humanoid.config.ts:65-81` comments still describe "the rollback synthetic GLB" as today's active asset — stale comment, runtime resolves to AvatarSDK.
- `avatarsdk-persona-map.ts` documents the *source* persona GLB (73 joints, 0 animations, 18 MB); the *animated output* is a separate retargeted asset — consistent with spec §2.H, but the animated GLB's own provenance record (hash, retarget script version, visual review) is **not recorded** in `LAB_ASSET_SHA256` or `docs/assets/feex-sorl/provenance.md` (that file predates this asset).

## 2. Actual animation clips — Confirmed

17 clips enumerated above. Contract-relevant set (`HUMANOID_CLIP_NAMES`, `humanoid.config.ts:31-43`): Idle, Aware, Acknowledge, Explain, Listen, Think, Inspect, Point, Walk, Speak, Unavailable. Bonus clips present but unmapped: Dance, Death, Run, Sit, Sneak, HeadShake.

**Retarget provenance:** `scripts/authoring/retarget_avatarsdk_clips.py` — delta-rotation retarget from Xbot (Mixamo names) and Quaternius UAL (Rigify `DEF-*` names) onto the contract map `MAP`/`RIGIFY_MAP` covering **only the 19 contract joints**. Finger tracks in the output GLB are therefore carried/derived, not independently retargeted — their quality is unverified.

**Raised-arm defect (RESOLVED 2026-12-01).** Visual review of the shipped clips found the defect concentrated in two of the three named clips: `Explain` held both hands at face height behind a forward-pitched, deep-knee lunge and dropped the figure ~0.19 m, and `Aware` was a hand-to-mouth gesture; `Point` was clean. Both were re-authored on the active rig by `scripts/authoring/author_explain_aware_clips.mjs` (Idle base layer + two-bone arm IK + 30 Hz bake, replacing only those two animations) and re-reviewed at asset level. Detail and measurements: `FEEX-SORL-HUMANOID-LAB-AUDIT-2026-12-01.md`, F3. The suspected causes above were not proven; the observed geometry is consistent with the delta-rotation retarget dropping hips translation (no root compensation for a crouch-like source clip).

## 3. Skeleton & morph targets — Confirmed (binary-level)

- 73 joints, 1 skin; finger articulation fully present in both rest hierarchy and animation tracks.
- 84 morph targets present; runtime resolution goes through `resolveMorphIndices` (`client/components/arkitMorphMapper`) on `mesh.morphTargetDictionary`.
- **Gap:** `avatarsdk-persona-map.ts` records deltas vs `PIPELINE_ARKIT_ORDER` — extra `eyeWideLeft/Right`, `noseSneerRight`; missing `tongueOut`, `noseSquintRight`. Viseme coverage for the spec §7.3 set (AA/E/I/O/U/PP/FF/SS/CH/NN) must be verified against actual `targetNames` — *not yet verified at runtime*.
- **Runtime concern:** `HumanoidModel.tsx:210-213` adds gaze offsets to `bone.rotation` **after** `mixer.update()` every frame without storing/restoring the animated pose. Because the mixer rewrites bone rotation each frame from clip tracks, the additive offset is applied on top of the *current* animated value — if any clip animates `head` rotation, gaze compounds rather than resets (spec §2 concern confirmed as code-level risk; visual severity unverified).

## 4. Navigation & camera dependencies — Confirmed

- **No navmesh library installed.** `package.json` deps: `three@^0.176.0`, `@react-three/fiber@^9.8.2`, `@react-three/drei@^10.7.9`. No `@recast-navigation/*`, `three-pathfinding`, `yuka`. Spec §4.3 install candidates are **Not present**.
- Current navigation is **camera-only**: `useLabNavigation.ts` tweens `progress` over 2600 ms; `WaypointRig.tsx` lerps `camera.position`/`lookAt` along `LAB_WAYPOINTS` (`lab-zone-graph.ts`) — overview/humanoid/7 zone camera anchors, all transiting `LAB_ATRIUM_TRANSIT`. The character never moves.
- `SovereignCharacter.tsx` mounts `<group position={LAB_HUMANOID_STAGING}>` — fixed at `[0,0,-6.8]`, static yaw 0.15.
- Zone registry `LAB_ZONES` (7 zones, real-meter coords) is canonical and already consumed by scene, graph, props and evidence — **preserve as authoritative** per spec §3.3.
- No collision geometry, no walkable-area definition, no obstacle registry exists anywhere in `client/lib/lab/` or the Blender scripts output consumed at runtime.

## 5. Lab asset manifest — Confirmed

- `LAB_ASSET_FILES`: 13 prop GLBs, all present under `public/models/feex-sorl/<zone>/` (verified on disk).
- `LAB_ZONE_PROPS`: per-zone placements with offsets/rotY/tints — complete for all 7 zones.
- `LAB_ASSET_SHA256`: **empty** — no prop or character hash is recorded. `provenance.md` has tri counts and sources but no SHA-256 column.
- `LAB_ASSETS` (Evidence Fabric entries): only `lab_shell` + `humanoid`, both `src: null` → evidence reports UNAVAILABLE/SIMULATED honestly.
- `LabZonePropsBoundary` uses `<Suspense fallback={null}>` — spec §2.F confirmed.
- Module-level `useGLTF.preload()` loop over **all 13 prop GLBs at import time** (`LabZoneProps.tsx:19-21`) — spec §2.E confirmed.
- `LabEnvironment.tsx` (200 lines) is procedural shell; no GLB shell (`LAB_SHELL_MODEL.tracked = false`).

## 6. Voice & agent integration — Confirmed

- **Speech input:** `useSpeechNavigation` hook (Web Speech API) inside `HoloKaiVoiceModal` — browser STT only.
- **LLM/retrieval:** `POST /api/world-model/navigator` (`{query, hybrid, history}`) → `normalizeNavigatorResponse` → provenance-labelled response (`LIVE`/`FALLBACK`/`UNAVAILABLE` via `DataSourceBadge`).
- **TTS:** `window.speechSynthesis` (`SpeechSynthesisUtterance`, en voice preference) — browser TTS, no audio stream.
- **Speech→face signal:** `speechLevel.ts` — module-level 0..1 gate set on utterance `onstart/onend`; `HumanoidModel` turns it into a **two-sine syllabic jaw envelope** (~4–6 Hz) + smile. Spec §2.D confirmed: synthetic, not audio-derived, no phonemes/visemes.
- **EIL agent runtime:** `client/lib/eil/useEILAgentRuntime.ts` + `agentProjection.ts` — ephemeral projection, `EIL_PROJECTION_ENABLED` kill-switch in `projectionConfig.ts`. `HoloKaiVoiceModal` projects speech/loading/playback/evidenceRefs into it.
- **Floating chatbot:** `CommandLauncher` mounted in `Landing.tsx` (landing page); `GlobalHoloKaiHotbar` mounted in `DashboardLayout.tsx:441` (authenticated shell); `HoloKaiInterface`/`HoloKaiVoiceModal` also used by `SpatialWorld.tsx` and `FeexSovereignEngine.tsx`. Spec §14 "remove floating chatbot from this experience" maps to `CommandLauncher` on `/` and the hotbar on dashboard surfaces — scope decision needed (hotbar is global, not landing-only).
- **No LiveKit/Pipecat/Whisper/talking-avatar deps** — all spec §10 candidates absent.

## 7. World Model & Evidence Fabric interfaces — Confirmed

- `client/landing/world/WorldModel.ts` — derived views over canonical `PLANETARY_ECOSYSTEMS` (`@/world-model`); `getWorldEvidence(worldId)` returns `WorldEvidenceView` (evidenceClass, source, verified, reference, repositoryUrl).
- `lab-world-model.ts` — zone→world links (`LAB_ZONE_WORLD_LINKS`), per-zone evidence refs, registry-revision staleness fingerprint. Read-only projection; honest UNAVAILABLE paths.
- Server side: `/api/world-model/navigator` (POST), `/api/world-model/projects|graph|evidence/:projectId`, omni-command routes per AGENTS.md — **not exercised in this audit**.
- `SORL_AGENT_TOOLS` tool registry (spec §10.3): **does not exist** — no schema-validated tool layer found.

## 8. Scene routes & navigation to retire — Confirmed (with correction)

"Destinations" are **scroll scenes**, not routes. `client/landing/registry/landingAssets.ts` `SCENE_ASSETS` (12 scenes) drives `SceneController`, `AssetPreloader`, `useSceneProgress`:

| Spec label | Scene id(s) | Component(s) |
|---|---|---|
| Cinematic | `hero`, `galaxy` | `HeroScene`, `GalaxySequenceScene` |
| Interface | `fx-primitives` | `NoirPrimitivesScene` |
| Surfaces | `fx-webgl` | `NoirWebGLScene` |
| Capabilities | `fx-capabilities` | `NoirCapabilitiesScene` |

Also in composition: `systems` (`Section03CoreArchitecture`), `worlds` (`WorldsScene`), `missions` (`MissionCapabilityScene`), `convergence`, `ui-loops`, `architect-origin` (`SectionArchitectOrigin`). Spec §14 says retire Cinematic/Interface/Surfaces/Capabilities **as destinations** while preserving Pipeline/FAQ/Systems-cards — note `fx-capabilities` currently *contains* the pipeline/FAQ/systems-cards content, so retirement = extracting those sections, not deleting the scene file. `humanoid-hero` is Scene 01 and hosts the lab.

Routes (`App.tsx`): `/` landing; `/world`, `/projects`, `/navigator`, `/evidence`, `/omni`, dashboard/admin — unaffected by scene retirement.

## 9. Reusable components to preserve — Confirmed

- `LabEnvironment`, `LabZoneSet` (zone furniture + hotspot beacons + `SignatureEquipment` fallback), `LAB_ZONES`/`zoneCenterToScene` geometry, `lab-zone-graph` waypoint data (repurpose as semantic destination registry), `lab-world-model` evidence projection, `lab-manifest` registries, `useLabState`/`useLabSelection`, `resolveMorphIndices`/`arkitMorphMapper`, `HoloKaiVoiceModal` conversation logic (navigator call, provenance labels, EIL projection), `useSpeechNavigation`, `useEILAgentRuntime`, noir palette (`landing/config/noir.ts`), `verify-feex-humanoid-clips.mjs` + `validate_feex_sorl_glbs.mjs` + `validate_feex_sorl_scene.py` verification scripts, all `scripts/authoring/*.py` Blender pipeline.
- Tests to update, not delete: `client/test/landing/HumanoidLabAudit.test.tsx`, `LandingComposition.test.tsx`, `RouteMatrix.test.tsx`, `CommandLauncher.test.tsx`, `HoloKaiVoiceModal.test.tsx`, `FeexSovereignEngine.test.tsx`.

## 10. Test & build commands — Confirmed

`package.json` scripts (verified): `check:node`, `typecheck` (tsconfig.landing + tsconfig.effects), `typecheck:all`, `typecheck:server`, `test`/`test:unit` (vitest projects), `test:e2e`, `test:e2e:smoke` (`e2e/living-world-smoke.spec.ts`), `build`/`build:client`/`build:server`, `docs:verify`, `lint`, `db:*`. Spec §17.8 lists `test:e2e:smoke` and `docs:verify` — both exist. `npm run check:node` gates via `pretest`/`prepush`.

---

## Release-gate summary (Phase 0 exit criteria)

| Item | Status | Evidence |
|---|---|---|
| Branch/commit confirmed | Pass | `feat/feex-sorl-character-gate` @ `1ca516a`, clean tree |
| Active GLB identified + hashed | Pass | §1 — sha256 recorded above |
| Clips/skeleton/morphs enumerated | Pass | §1–3 (binary parse) |
| Raised-arm root cause | Unknown | needs clip diagnostic viewer / visual run |
| Navmesh deps | Fail (absent) | §4 — to be added per §4.3 |
| Camera-follow/actor movement | Fail (absent) | §4 — camera-only today |
| Lip-sync pipeline | Fail (synthetic) | §6 — speechLevel sine envelope |
| Conversation dock | Fail (absent) | §6 — modal + floating launcher instead |
| Manifest hashes/provenance | Fail (empty) | §5 — `LAB_ASSET_SHA256 = {}` |
| Evidence consistency | Fail (stale) | §1 — three sources disagree |
| Tests/typecheck executed this audit | Unknown | not run — Phase 0 is read-only audit |

## Decisions (resolved 2026-11-28, user-directed)

1. **Open-source stack — approved for implementation:** Quaternius Universal Animation Library (CC0) as the animation source; Blender Retarget extension for authoring; `@recast-navigation/core` + `@recast-navigation/three` (MIT) for navmesh/pathfinding; `@interviewflowai/talking-avatar` (MIT) evaluated as the audio-to-viseme engine; LiveKit Agents as the preferred voice-agent framework (Pipecat rejected — one framework only). All installs must be verified for `three@0.176`/R3F 9 / React 19 compatibility, licence, and bundle impact before use.
2. **Chatbot removal scope:** landing page only — `CommandLauncher` in `Landing.tsx`. `GlobalHoloKaiHotbar` in `DashboardLayout` and `HoloKaiInterface`/`FeexSovereignEngine`/`SpatialWorld` are **out of scope**.
3. **Rig policy:** the shipped AvatarSDK animated GLB already preserves the full 73-joint rig with finger tracks; the 19-joint contract is a semantic map only. Finger articulation is retained — no stripping.

## Remaining blockers before Phase 1 code

1. **Raised-arm defect:** cannot be root-caused from static inspection. Build the §6.4 diagnostic clip viewer first; also run a data-level pose analysis (per-clip bone world orientations vs rest) to identify which clips elevate the arms.
2. **Asset verification:** record SHA-256 for all 14 GLBs + the animated character into `LAB_ASSET_SHA256`/`provenance.md` before marking anything verified.

<details><summary>Original blocker list (superseded)</summary>

1. **Rig policy (spec §6.1 + user directive):** the active GLB already preserves all 73 joints *and* animates finger tracks — the "19-joint contract" exists only as a semantic bone-name map, not a stripped rig. The user's directive is satisfied by the current asset; finger-track *quality* is unverified.
2. **Raised-arm defect:** cannot be root-caused from static inspection. Recommend building the §6.4 diagnostic viewer as the first Phase 1 deliverable.
3. **Nav library choice:** `@recast-navigation/three` (MIT) vs `three-pathfinding` — needs compat check against `three@0.176`/R3F 9 before install.
4. **Voice framework:** LiveKit Agents vs Pipecat vs extending existing Web-Speech+navigator path — spec prefers one primary framework; current stack is browser-API-only.
5. **Chatbot scope:** remove `CommandLauncher` from landing only, or also `GlobalHoloKaiHotbar` from `DashboardLayout`? Spec says "this experience" — recommend landing-scoped removal, hotbar decision deferred.
</details>
