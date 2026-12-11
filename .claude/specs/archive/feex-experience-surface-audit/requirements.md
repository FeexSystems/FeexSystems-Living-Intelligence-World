# Requirements Document

**Status:** draft
**Updated:** 2026-12-09

## Introduction

This document converts the verified findings of the Feex-SORL experience-surface audit (AvatarSDK character pipeline, FEEX-SORL laboratory in landing Scene 01, and the 12-scene cinematic landing page) into testable EARS requirements. It is an audit-driven "hardening spec": every requirement names concrete acceptance criteria — exact file paths, exact script names, exact thresholds, and exact verification commands — so that each can be independently verified in CI or by a reviewer without re-running the audit.

The document intentionally does **not** schedule the AvatarSDK Path B server proxy. Path B remains gated on written ItSeez3D authorization, and Path A (client-side consumption of the pre-processed GLB) remains the only shipped integration. No requirement in this document introduces physical actuation, live hardware control, or a second humanoid Canvas.

Cross-cutting obligations carried forward unchanged from `AGENTS.md`: the canonical World Model remains authoritative; models reason over, never mutate, canonical facts; WebGL canvases clamp `dpr` to `[1, 2]`; GLSL transform plugins are registered in both `vite.config.ts` and `vitest.config.ts`; telemetry and omni-command streams degrade gracefully with clearly-labeled procedural fallbacks; SIMULATED / NOT CONNECTED / TEXT-ESTIMATED disclosures are preserved wherever physical action is implied.

## Requirements

### Group 1 — Pipeline verification in CI

The `verify:feex-sorl*` npm scripts exist (`package.json:84-88`) but are absent from both CI surfaces (`.github/workflows/test.yml`, `.dagger/` module), so regressions in the manifest, asset inventory, animation clips, and structural invariants can merge undetected.

#### Requirement 1 — CI must run the FEEX-SORL verification suite

**User Story:** As a maintainer, I want every push to run the FEEX-SORL verification scripts so that manifest drift, missing clips, or duplicate Canvas regressions are caught before merge.

##### Acceptance Criteria

1. WHEN a pull request or push triggers CI, the `.github/workflows/test.yml` workflow SHALL execute `npm run verify:feex-sorl` and fail the job on non-zero exit.
2. WHEN the `.dagger/` CI module runs its validate stage, it SHALL execute `npm run verify:feex-sorl` as part of the validate pipeline (or an equivalent dedicated step) and propagate failure.
3. The CI step SHALL run all four sub-scripts (`verify:feex-sorl:manifest`, `verify:feex-sorl:inventory`, `verify:feex-sorl:clips`, `verify:feex-sorl:invariants`) — a single combined command alone does not satisfy this requirement unless it is the `verify:feex-sorl` aggregator, which already chains all four.
4. IF any verify script is temporarily unavailable on a runner (e.g., missing binary), the workflow SHALL document the skip path explicitly rather than silently omitting the step.

#### Requirement 2 — Ingest and authoring scripts must have test coverage

**User Story:** As a maintainer, I want the AvatarSDK ingest and retarget scripts covered by tests so that script regressions surface before they corrupt generated assets.

##### Acceptance Criteria

1. WHEN `scripts/ingest-avatarsdk-move-clip.mjs` or `scripts/retarget_avatarsdk_*.py` / `scripts/author_avatarsdk_pose_clips.py` are modified, targeted tests SHALL exist that exercise their pure functions and fail on regression.
2. The existing coverage at `server/lib/services/__tests__/authoring-tools.test.ts:106-145` for `avatarsdk-move-clip.mjs` SHALL be preserved and extended to the ingest script's contract (input manifest → output clip JSON), not deleted or weakened.
3. IF a script is intentionally a thin CLI wrapper with no testable pure functions, a `*.test.ts` SHALL assert at minimum its CLI argument validation and failure modes.
4. Verification SHALL be `npx vitest run server/lib/services/__tests__/authoring-tools.test.ts` (plus any new colocated test files) with zero failures.

### Group 2 — Asset provenance and honest disclosures

The manifest's SHA-256 map is the provenance backbone; it must not contain placeholders, and asset bytes in git must match registered digests.

#### Requirement 3 — LAB_ASSET_SHA256 must be null-until-verified and cover pipeline versioning

**User Story:** As a reviewer, I want the lab manifest to only carry verified digests and record enough provenance to reproduce assets, so that "evidence, not claims" holds for shipped GLBs.

##### Acceptance Criteria

1. WHEN `client/lib/lab/lab-manifest.ts` is edited, `LAB_ASSET_SHA256` entries SHALL remain `null` (or absent) for any asset not yet verified; the file SHALL NOT contain placeholder digests such as `"0".repeat(64)`, empty strings, or `TBD` markers in SHA fields.
2. `scripts/verify-feex-lab-manifest.mjs` SHALL fail if any registered SHA-256 does not match the bytes of the corresponding file under `public/models/feex-sorl/`.
3. The manifest SHALL record, per character asset: retarget-script version, Blender version used for retargeting, and visual-review timestamp(s) — currently missing per audit finding (LAB_ASSET_SHA256 covers only digests).
4. WHERE a manifest field is genuinely unknown, it SHALL be represented as an explicit `null` with a code comment stating why, not omitted silently.

#### Requirement 4 — Repository size and asset deduplication

**User Story:** As a maintainer, I want ~33 MB of AvatarSDK GLBs out of the working tree's critical path so clones and CI stay fast.

##### Acceptance Criteria

1. WHEN the migration to Git LFS or object storage is scheduled (M-5), the `public/` 14 MB active GLB and `assets/` 17–19 MB source GLBs SHALL be deduplicated: identical content-addressed files SHALL exist exactly once, referenced by path or pointer.
2. After migration, `git count-objects -vH` SHALL show the pack size reduced by at least the deduplicated GLB bytes; the requirement is satisfied when `du -sh .git` no longer contains the raw GLB payloads.
3. IF LFS is not adopted, an equivalent object-storage + fetch-on-demand mechanism SHALL be documented in `docs/` with the same dedupe guarantee.
4. The runtime SHALL still resolve every `LAB_ASSET_SHA256`-registered asset path in production builds; no requirement may break the manifest verification contract.

#### Requirement 5 — Redistribution terms review gate before public ship

**User Story:** As a legal/compliance reviewer, I want Mixamo-derived and AvatarSDK-derived assets cleared before the surface ships publicly, so redistribution terms are not violated.

##### Acceptance Criteria

1. WHEN any asset derived from Mixamo or AvatarSDK/ItSeez3D is shipped in `public/`, a terms-review record SHALL exist in `docs/` (e.g., `docs/FEEX-3D-ANIMATION-INTELLIGENCE.md` §148 or a dedicated review note) stating the applicable license and the redistribution decision.
2. IF the review concludes attribution or non-commercial terms apply, the shipped surface SHALL include the required attribution text and the manifest SHALL carry a `license`/`terms` field.
3. This review SHALL be completed before the landing/lab surface is promoted to public production; it is not a blocker for local development.

### Group 3 — Character runtime correctness

#### Requirement 6 — Humanoid stage: gaze offset must not compound

**User Story:** As a user watching the Scene 01 character, I want gaze offsets to apply relative to the animated head pose each frame, so the head does not drift or accumulate rotation.

##### Acceptance Criteria

1. WHEN `client/landing/components/humanoid/HumanoidModel.tsx` (approx. lines 210–213) applies gaze offset, it SHALL read the current animated head rotation, apply the offset, and SHALL restore/overwrite rather than accumulate across frames.
2. A vitest test SHALL assert that after N simulated frames with a constant gaze target, the applied head quaternion equals `animatedPose * offset` (not `animatedPose * offset^N`), or that an explicit pose-restore occurs each frame.
3. IF head animation is absent (static pose), the offset SHALL still be applied exactly once per render without accumulation.

#### Requirement 7 — Stale comments must be corrected

**User Story:** As a maintainer, I want `humanoid.config.ts` comments to reflect the shipped AvatarSDK pipeline so future work does not follow a phantom rollback path.

##### Acceptance Criteria

1. WHEN `client/landing/config/humanoid.config.ts` lines ~65–81 are reviewed, the "rollback synthetic GLB" comment SHALL be replaced with text describing the actual AvatarSDK-active configuration and the conditions under which the synthetic path would apply (or removed if obsolete).
2. No code behavior change is required; this requirement is comment/doc accuracy only.

#### Requirement 8 — Runtime verification of viseme and finger coverage

**User Story:** As a maintainer, I want the shipped GLB's morph targets and bone coverage verified at runtime, so speech/lip-sync and finger articulation claims are evidence-backed.

##### Acceptance Criteria

1. A test or script SHALL load `public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb` and assert the ARKit viseme morph set is present (at minimum `viseme_aa`, `viseme_E`, `viseme_I`, `viseme_O`, `viseme_U`, `viseme_PP`, `viseme_FF`, `viseme_TH`, `viseme_DD`, `viseme_CH`, `viseme_SS`, `viseme_nn`, `viseme_RR`, `jawOpen` — exact list per the project's viseme contract) or document which are missing.
2. The 54 finger/intermediate bones carried from AvatarSDK SHALL either be independently retargeted with a verifiable clip or explicitly waived in `docs/` with a named approver; silent carry-over does not satisfy this requirement.
3. Verification SHALL run under `npx vitest run` or an existing `scripts/verify-*` harness; results SHALL be recorded in the manifest's visual-review fields (Requirement 3.3).

#### Requirement 9 — AvatarSDK Path B remains gated; no actuation surface

**User Story:** As a compliance owner, I want the hardening work to preserve the authorization boundary on AvatarSDK Path B and the no-actuation invariant.

##### Acceptance Criteria

1. The implementation SHALL NOT add a server proxy for AvatarSDK Path B; `verify:feex-sorl:invariants` → `scripts/verify-no-physical-actuation-surface.mjs` SHALL continue to pass.
2. WHEN any lab/landing surface implies physical action (e.g., pointing, manipulation), it SHALL render SIMULATED / NOT CONNECTED / TEXT-ESTIMATED disclosure text; no UI element SHALL present simulated motion as hardware-connected.
3. The system SHALL NOT introduce any path that sends commands to physical hardware; telemetry and omni-command streams remain read/observational or clearly simulated.

### Group 4 — FEEX-SORL laboratory runtime robustness

#### Requirement 10 — Per-prop error boundary for zone-prop GLBs

**User Story:** As a user in the lab, I want a single failing GLB prop to degrade locally, so the lab scene keeps working.

##### Acceptance Criteria

1. WHEN a zone-prop GLB fails to load or parse, the component responsible (see `client/components/sovereign/lab/LabZoneSet.tsx`, props wired at ~lines 223–224) SHALL catch the failure within a React error boundary scoped to that prop, render a clearly-labeled fallback (placeholder or disabled state), and SHALL NOT unmount the parent lab scene.
2. A vitest test SHALL simulate a GLB load rejection and assert the boundary fallback renders while sibling props remain mounted.
3. The fallback SHALL log the failure with asset path and error to the console/telemetry stream for diagnosability.

#### Requirement 11 — Conversation dock and navigation rig resilience

**User Story:** As a user conversing with FEEX-SORL, I want the navigator POST and agent pathing to time out and recover, so the lab does not hang silently.

##### Acceptance Criteria

1. WHEN `client/components/sovereign/lab/SorlConversationDock.tsx` (~line 210) issues the navigator POST, it SHALL pass an `AbortSignal` timeout of **10 seconds** and SHALL implement bounded retry (maximum **2 retries**, exponential backoff starting at 500 ms).
2. WHEN `client/components/sovereign/lab/ActorNavigationRig.tsx` (~lines 70–88) executes a path, it SHALL enforce a path-execution timeout of **15 seconds**, detect stuck state (no position delta > 0.05 units over 3 consecutive 1-second ticks), and trigger a single re-path before failing visibly.
3. On timeout/failure, the dock SHALL surface a user-visible error state (not a silent hang) and the rig SHALL return the actor to a safe pose or stop cleanly.
4. Vitest tests with fake timers SHALL cover: request timeout → retry → success; exhausted retries → error state; path timeout → re-path → recovery.

#### Requirement 12 — Lab canvas DPR adaptive cap

**User Story:** As a mobile user, I want the lab canvas to reduce pixel ratio on small screens, so the lab stays at interactive frame rates.

##### Acceptance Criteria

1. WHEN `client/landing/components/humanoid/HumanoidStage.tsx` (~line 200) configures its Canvas, the `dpr` prop SHALL remain clamped to `[1, 2]` and SHALL additionally cap at **1.5** when viewport width < 768 px (mirroring the adaptive pattern at `client/pages/SpatialWorld.tsx:334-337`).
2. The cap SHALL be implemented via `useMemo` on a quality/viewport signal, not a hardcoded constant, so desktop retains `dpr` up to 2.
3. No canvas in the codebase SHALL exceed `dpr={2}`; `grep -rn "dpr={" client/` SHALL show no literal > 2.

#### Requirement 13 — Lab draw-call budget

**User Story:** As a maintainer, I want the lab's ~400–500 draw calls reduced so the scene holds 60 FPS on mid-range hardware.

##### Acceptance Criteria

1. WHEN the lab scene renders steady-state, total draw calls SHALL be ≤ **250** as measured by a documented profiling method (e.g., `renderer.info.render.calls` logged in dev, recorded in the spec tasks.md or a profiling doc). The ≤250 figure is a **target-to-measure budget, not a current result**; it is cross-referenced with the quantified FPS targets in Requirement 39 and both SHALL be verified together.
2. Reduction SHALL be achieved via instancing, geometry merging, or LOD for procedural lab geometry — not by removing features.
3. A repeatable profiling script or documented manual procedure SHALL exist so the draw-call count is re-measurable after future changes.

#### Requirement 14 — Progressive character GLB loading

**User Story:** As a first-time visitor, I want the 12.91 MB character GLB to load progressively, so Scene 01 is interactive before full download completes.

##### Acceptance Criteria

1. WHEN Scene 01 mounts, the character SHALL render a low-cost placeholder or simplified state while `feex-character-avatarsdk-animated.glb` streams; full skeletal animation SHALL begin only after load completes.
2. The existing `index.html` preload (lines ~95-100) SHALL remain but SHALL NOT block first paint; loading state SHALL be visibly labeled (spinner or silhouette), consistent with honest-disclosure rules.
3. On slow connections (throttled 3G emulation), time-to-interactive for the landing hero SHALL improve measurably vs. the blocking-load baseline; the metric and threshold SHALL be recorded in tasks.md.
4. This requirement covers the **character** GLB only; zone-prop GLB loading is governed by Requirement 38 (zone-aware asset loading). The two SHALL NOT impose conflicting preload or budget numbers — where they overlap, Requirement 39's quantified targets are authoritative.

#### Requirement 15 — LabPatrolAgents navmesh cache

**User Story:** As a maintainer, I want patrol-agent navmesh queries cached so per-frame path queries do not thrash the navmesh.

##### Acceptance Criteria

1. WHEN `LabPatrolAgents` queries the navmesh, results for a given agent+target SHALL be cached with a TTL of at least **500 ms** or invalidated on navmesh/obstacle change — never re-queried every frame for an unchanged target.
2. A vitest test SHALL assert the navmesh query function is called at most once per agent per TTL window under a simulated frame loop.

### Group 6 — Laboratory test coverage

#### Requirement 16 — Missing lab component tests and speechSynthesis mock

**User Story:** As a maintainer, I want the untested lab components covered and `speechSynthesis` mocked, so lab regressions are caught by `npm test`.

##### Acceptance Criteria

1. Colocated `*.test.ts(x)` files SHALL exist for `SorlConversationDock`, `ActorNavigationRig`, `SorlCameraRig`, `LabPhysicsProps`, and `LabPatrolAgents`.
2. A shared test setup SHALL mock `window.speechSynthesis` (speak/cancel/getVoices) so viseme/voice tests do not hit the real API; the mock SHALL be registered in the vitest setup file or per-test `vi.stubGlobal`.
3. `npx vitest run client/components/sovereign/lab` SHALL pass with the new tests included; `npm test` SHALL remain green.

#### Requirement 17 — Viseme timing must use measured utterance duration (interim)

**User Story:** As a user, I want lip-sync to track actual speech duration, so visemes don't run at a fixed rate regardless of utterance length.

**Note:** This is the **interim** fix pending the audio-clock lip-sync architecture in Requirement 35. It SHALL remain the fallback behavior when no audio/phoneme timeline is available, and SHALL be visibly labeled as estimated motion per Requirement 35.4.

##### Acceptance Criteria

1. WHEN `viseme.ts` (~line 42) schedules viseme events, it SHALL derive timing from measured utterance duration (e.g., `SpeechSynthesisUtterance` boundary events or estimated duration from text length at a measured chars-per-second calibrated once), not the hardcoded `CHARS_PER_SECOND` constant alone.
2. IF boundary events are unavailable, the fallback rate SHALL be documented and the constant renamed/commented as an estimate, not presented as measured.
3. A test SHALL assert two utterances of different lengths produce proportionally different total viseme timelines.
4. WHEN Requirement 35's audio-clock pipeline is present, this requirement's code path SHALL be demoted to the labeled fallback and SHALL NOT be presented as phoneme-accurate.

### Group 7 — Landing page performance and architecture

#### Requirement 18 — InteractionLinesBackground DPR scaling

**User Story:** As a user on a high-DPI display, I want the landing background's canvas to respect device pixel ratio, so it renders crisply without thermal runaway.

##### Acceptance Criteria

1. WHEN `client/landing/cinematic/InteractionLinesBackground.tsx` (~line 50) sizes its canvas, it SHALL scale the backing store by `Math.min(window.devicePixelRatio, 2)` — matching the repo-wide `dpr [1,2]` clamp.
2. On `resize` and DPR change, the canvas SHALL re-scale correctly; a vitest or manual verification step SHALL confirm no blurry or oversized backing store.

#### Requirement 19 — GLB preload fetchpriority for LCP

**User Story:** As a first-time visitor, I want the hero GLB preload prioritized appropriately so it neither blocks LCP nor starves.

##### Acceptance Criteria

1. WHEN `index.html` (~lines 95–100) preloads `/models/feex-sorl/character/feex-character-avatarsdk-animated.glb`, the `<link>` SHALL include an explicit priority attribute appropriate to its role — `fetchpriority="low"` if intentionally off the critical path (matching the existing comment) or `fetchpriority="high"` if promoted to LCP candidate — and the comment SHALL match the chosen value.
2. Lighthouse or equivalent SHALL show no LCP regression attributable to the preload after the change.

#### Requirement 20 — Landing world barrel export

**User Story:** As a maintainer, I want `client/landing/world/` to expose a barrel `index.ts` so consumers import from a stable surface.

##### Acceptance Criteria

1. WHEN `client/landing/world/` is imported by landing components, a new `client/landing/world/index.ts` SHALL re-export the module's public symbols; no consumer SHALL need deep relative imports into `world/` internals.
2. `npm run typecheck` SHALL remain clean after the barrel is added; no circular-import warnings SHALL be introduced.

#### Requirement 21 — Scene-count documentation sync

**User Story:** As a maintainer, I want migration docs to reflect the real 12-scene landing so planning docs are not misleading.

##### Acceptance Criteria

1. WHEN `docs/FEEX-LANDING-ARCHITECTURE-MIGRATION.md` is updated, every scene-count reference SHALL match the canonical `landingAssets.ts` registry (12 scenes), including any diagrams or phase tables.
2. A grep for `seven`/`7 scene`/`Scene 7` patterns in landing docs SHALL return only historically-scoped mentions (e.g., "originally 7"), each with a clarifying note.

#### Requirement 22 — Sovereign HUD telemetry fallback resilience

**User Story:** As a user viewing the Sovereign `/world` HUD, I want the telemetry stream to degrade to a labeled procedural feed when the SSE endpoint is unavailable, so the HUD never shows dead air.

##### Acceptance Criteria

1. WHEN `GET /api/world-model/telemetry/stream` fails or disconnects, the Sovereign HUD consumer SHALL switch to a procedural fallback feed that is visually labeled "PROCEDURAL / NOT LIVE TELEMETRY" (or equivalent existing label convention).
2. The fallback SHALL auto-reconnect to the real stream with exponential backoff (initial 1 s, cap 30 s) and SHALL NOT spam reconnect attempts.
3. A vitest test SHALL simulate SSE failure and assert the fallback engages and labels itself; existing fallback tests SHALL NOT be weakened.

### Group 8 — Preservation invariants (regression guards)

These requirements exist to **lock in** verified-good behavior; they are acceptance criteria on the implementation, not new features.

#### Requirement 23 — Preserve landing accessibility and gating

**User Story:** As an accessibility-focused maintainer, I want the hardening changes to preserve reduced-motion gating, capability gates, keyboard nav, and non-blocking preload.

##### Acceptance Criteria

1. WHEN `prefers-reduced-motion` is active, all six reduced-motion gating layers SHALL remain effective; no new animation SHALL bypass them.
2. `EffectGate` capability checks SHALL gate every WebGL effect exactly as today; no effect SHALL run unconditionally.
3. Keyboard navigation across landing scenes SHALL remain functional (Tab/arrow traversal, focus-visible states); no new overlay SHALL trap focus.
4. `AssetPreloader` SHALL remain non-blocking; it SHALL NOT be converted to a render-blocking loader by any change in this spec.

#### Requirement 24 — Preserve one-Canvas and World Model authority

**User Story:** As an architecture reviewer, I want the hardening work to keep exactly one humanoid Canvas and keep the World Model authoritative.

##### Acceptance Criteria

1. `scripts/verify-no-duplicate-humanoid-canvas.mjs` SHALL continue to pass; no second humanoid Canvas SHALL be introduced anywhere under `client/`.
2. WHEN landing or lab surfaces display project/repo/technology facts, they SHALL source them from `/api/world-model/*` endpoints or canonical local registries (`client/world-model/`); no hardcoded factual claims about repos/SHAs SHALL be added.
3. Model-generated text SHALL remain visibly distinguished from canonical data wherever both appear.

#### Requirement 25 — WebGL and GLSL config invariants

**User Story:** As a build maintainer, I want every new canvas/effect to respect the repo's WebGL safeguards.

##### Acceptance Criteria

1. Every `<Canvas>` added or modified SHALL use `dpr={[1, 2]}` (or the adaptive equivalent in Requirement 12); no literal `dpr` value > 2 SHALL exist.
2. WHEN a new GLSL/raw-shader transform plugin is added, it SHALL be registered in **both** `vite.config.ts` and `vitest.config.ts`; a test or lint check SHALL fail if the two registries diverge.
3. Every telemetry/procedural stream SHALL implement a resilient fallback loop (no single point of failure on SSE disconnect).

### Group 9 — Landing information architecture consolidation

Incorporates the external master audit ("FEEXSYSTEMS Landing/AvatarSDK/Laboratory Master Audit 2026-12-09"), which prescribes consolidating the landing page into one continuous embodied laboratory experience. Requirements below retire cinematic scene *entries* while preserving and reusing their content — no content is deleted, only re-homed.

#### Requirement 26 — Retire Interface/Surfaces/Capabilities scene entries; reuse their content

**User Story:** As a visitor, I want the landing page to read as one continuous laboratory experience rather than a 12-scene slideshow, so the embodied lab is the primary surface.

##### Acceptance Criteria

1. WHEN scene navigation is rendered, the Interface, Surfaces, and Capabilities cinematic scene entries (`fx-primitives`, `fx-webgl`, `fx-capabilities` in `client/landing/registry/landingAssets.ts`) SHALL be retired from user-facing scene navigation/selection.
2. The copy, cards, pipeline, and FAQ content from those scenes SHALL be reused in consolidated sections (Hero/Humanoid Stage, Interactive SORL Laboratory, Pipeline, FAQ, System/project cards, Evidence/footer) — content is re-homed, not discarded.
3. The underlying source files and registry entries SHALL NOT be deleted until dependency and route checks prove them unused; removal SHALL be a separate, verified step.
4. A scene-selector test or registry audit SHALL assert no retired scene entries appear in the user-facing selector.

#### Requirement 27 — Single conversation dock replacing chatbot launcher and redundant controls

**User Story:** As a visitor, I want one conversation dock directly below the humanoid stage, so I can talk to FEEX-SORL without scattered buttons and overlays.

##### Acceptance Criteria

1. WHEN the lab surface renders, the floating chatbot launcher and the redundant GREET/OBSERVE/EXPLAIN button clusters and duplicated lab controls SHALL be removed from the user-facing UI.
2. A single conversation dock positioned directly below the humanoid stage SHALL provide: text input, send, mic start/stop, mute/unmute, cancel-response, a status line (listening/thinking/speaking/moving/inspecting), a compact transcript with source/evidence labels, and a "Stop movement" accessibility action while travelling.
3. The dock SHALL NOT obscure the avatar's face or laboratory equipment at any supported viewport size.
4. A production browser smoke test SHALL pass on the exact commit SHA under test.

#### Requirement 28 — All interactive controls accessible in DOM

**User Story:** As a keyboard/screen-reader user, I want every lab interaction reachable without clicking 3D objects, so the surface is operable accessibly.

##### Acceptance Criteria

1. WHEN any lab control exists (dock actions, navigation, zone interactions), it SHALL be present in the DOM with an accessible name and visible focus state.
2. No critical interaction SHALL rely solely on raycasting/clicking a 3D object; every 3D-clickable target SHALL have an equivalent DOM control.
3. WHEN CTA buttons/links are audited, there SHALL be no dead CTAs, and CTA semantics SHALL match their tests (anchors for navigation, buttons for actions).

### Group 10 — Animation motion grammar and clip library

#### Requirement 29 — Required clip set on the AvatarSDK rig

**User Story:** As a maintainer, I want the shipped rig to carry a defined clip library covering locomotion, awareness, speech, task gestures, and recovery, so actor behavior is expressive and bounded.

##### Acceptance Criteria

1. The character rig SHALL provide clips covering: Idle/Breath/WeightShift; Aware/Listen/Think; Acknowledge/Explain/Speak/Unavailable; Walk/TurnLeft/TurnRight (+optional Run, in-place only — the actor rig owns world translation); Inspect/Point/Operate/Reach/ObserveScreen/ReturnToIdle; Greet/Nod/HeadShake; Stop/Recover/Neutral.
2. IF a clip is not yet authored, it MAY alias to the nearest existing clip **with an honest label** in code/comments — silent mislabeling is not permitted.
3. The clip inventory SHALL be verifiable via `npm run verify:feex-sorl:clips` or an equivalent manifest check extended to the new set.

#### Requirement 30 — Deterministic clip controller semantics

**User Story:** As a maintainer, I want animation transitions driven by semantic events through a deterministic controller, so motion is reproducible and testable.

##### Acceptance Criteria

1. WHEN actor state changes, a deterministic clip controller (conceptually `client/lib/lab/actor-animation-controller.ts`, or a consolidation of the existing actor state machine) SHALL transition on events: `USER_ENGAGED`, `NAVIGATION_STARTED`, `ARRIVED`, `TASK_STARTED`, `TASK_COMPLETED`, `SPEECH_STARTED`, `SPEECH_INTERRUPTED`, `SPEECH_ENDED`, `STOP`.
2. One-shot clips SHALL have explicit completion handlers that return the actor to its base/idle state.
3. The controller SHALL NOT apply a default crossfade between two high-amplitude arm gestures; it SHALL stop the previous action, reset the target clip to time 0, set weight/timescale, and play. A short neutral transition is permitted only if pose popping is unacceptable.
4. Clip changes SHALL fire only on semantic state change — never per React render or per frame.

#### Requirement 31 — Animation layering and single-writer-per-channel rule

**User Story:** As a maintainer, I want animation channels partitioned so no two writers conflict on the same bones, so gaze, speech, and locomotion compose cleanly.

##### Acceptance Criteria

1. Animation SHALL be separated into layers: locomotion owns root translation; head/eye gaze is layered with strict angular limits; facial expression is a separate morph layer; task gestures are finite one-shots.
2. An audit SHALL verify that `AnimationMixer`, pointer gaze, speech morphs, and actor locomotion do not write conflicting bones/channels — the Req 6 gaze fix is the seed; the general rule is **single writer per channel**.
3. WHERE a conflict is found, resolution SHALL be recorded (which writer owns the channel) in code comments and/or `docs/`.

### Group 11 — Zone interaction contracts

#### Requirement 32 — Formal LabInteraction contract per station

**User Story:** As a visitor, I want clicking a lab zone to trigger walk → face equipment → task clip → knowledge response, so stations behave like real interactive equipment.

##### Acceptance Criteria

1. WHEN `LabZoneProps`/station components are implemented, each station SHALL declare a `LabInteraction` contract: `{id, zoneId, assetId, approachPoint, faceYaw, intent(NAVIGATE|OBSERVE|INSPECT|ANALYZE|OPERATE|EXPLAIN|STOP), actionClip, evidenceRefs, allowedTools, requiresConfirmation}`.
2. A zone click SHALL trigger the full sequence (approach → face → task clip → knowledge response), not merely a label change.
3. Interaction anchors (approach points, facing yaw) SHALL be derived from actual GLB prop transforms via `LAB_ZONES`/`LAB_ZONE_PROPS`/asset transforms; illustrative coordinates from the audit SHALL NOT be pasted blindly.
4. Vitest tests SHALL cover at least one zone's full interaction sequence.

#### Requirement 33 — OPERATE safety, navigation feedback, and collider fidelity

**User Story:** As a safety-conscious maintainer, I want simulated operations labelled, external effects gated, and navigation honest about failures.

##### Acceptance Criteria

1. WHEN intent is `OPERATE`, the default SHALL be visual simulation; simulated systems SHALL be labelled (SIMULATED / NOT CONNECTED convention preserved).
2. External side effects SHALL require explicit user confirmation and authorization; the system SHALL NOT execute arbitrary SQL/shell/hardware commands derived from model text.
3. WHEN navigation targets are unreachable or cancelled, the actor SHALL stop/cancel cleanly and surface user-visible unreachable-target feedback.
4. The collider/obstacle map SHALL match visible lab geometry; discrepancies found during implementation SHALL be fixed or documented.

### Group 12 — Engage camera mode

#### Requirement 34 — "Engage" conversation camera mode

**User Story:** As a visitor, I want the camera to frame the avatar conversationally during dialogue and follow during tasks, so the scene feels directed without cuts.

##### Acceptance Criteria

1. WHEN the first visitor interaction occurs, the camera SHALL transition (no scene cut) to an "engage" mode framing the actor's front three-quarter upper body, using damped position/look-target interpolation.
2. The actor SHALL turn to face the visitor during engage mode.
3. WHEN a zone task starts, the camera SHALL follow the task; WHEN the actor arrives/inspects, it SHALL hold an inspect framing; WHEN the task completes, it SHALL return to engage/anchor framing.
4. The camera SHALL NOT fake zoom by scaling the model; transitions SHALL be continuous and interruptible.
5. Camera mode transitions SHALL be unit-testable (mode state machine) per Requirement 40.

### Group 13 — Voice and lip-sync architecture

#### Requirement 35 — Audio-clock lip-sync with honest fallback labeling

**User Story:** As a user, I want mouth motion driven by actual audio timing when a voice pipeline exists, so lip-sync is honest about its fidelity.

##### Acceptance Criteria

1. WHEN a TTS/audio pipeline is present, it SHALL return actual audio plus word/phoneme/viseme timestamps (or an audio-clock equivalent), and mouth morphs SHALL be driven by the same clock as playback.
2. Blink, brow, gaze, and expression channels SHALL be independent from jaw/mouth channels; morph weights SHALL be bounded; all channels SHALL reset to neutral on interruption, cancel, error, or end.
3. Barge-in: WHEN the user speaks while the agent is speaking, the system SHALL cancel agent audio and return the actor to a listening state.
4. The text-driven `viseme.ts` path (Requirement 17) SHALL remain only as a clearly labeled fallback ("estimated lip motion"); the system SHALL NOT claim phoneme-accurate lip-sync from `SpeechSynthesisUtterance`, which has no portable phoneme timeline.

#### Requirement 36 — Voice runtime: gated evaluation spike (contract, not vendor)

**User Story:** As an architect, I want the voice runtime chosen by a gated evaluation with a defined contract, so vendor selection is evidence-based.

##### Acceptance Criteria

1. WHEN the voice runtime is evaluated, **LiveKit Agents SHALL be evaluated first**; Pipecat SHALL be evaluated only if LiveKit fails the requirements.
2. The required contract SHALL be: streaming STT → LLM → TTS with turn detection and barge-in; secrets server-side only; timeouts, retries, cancellation, and rate limits defined.
3. This is a **gated evaluation spike** — requirements describe the contract, not a mandated vendor; no vendor SHALL be hardcoded into shared contracts before the spike concludes.
4. The spike outcome SHALL be recorded in `docs/` or the spec `tasks.md` with the decision rationale.

### Group 14 — Knowledge, memory, and tool governance

#### Requirement 37 — Avatar as conversational identity; intelligence in services

**User Story:** As an architect, I want the avatar to be a single user-facing identity backed by governed services, so intelligence stays canonical and auditable.

##### Acceptance Criteria

1. WHEN the avatar responds, intelligence SHALL live in services: World Model (canonical facts), Evidence Fabric (provenance/confidence), pgvector + graph retrieval, session state (zone/pose/intent/pending task), user memory (explicit preferences only, with consent, retention, and deletion controls), and policy-gated tools.
2. Answers SHALL expose a compact source-state label: `LIVE | RETRIEVED | SIMULATED | FALLBACK | UNAVAILABLE`.
3. The LLM SHALL interpret the World Model but SHALL NEVER mutate canonical state; it SHALL NOT invent sensor readings, telemetry, or actuation.
4. This requirement is consistent with `AGENTS.md` principles 1–4 and SHALL NOT introduce a second source of truth.

### Group 15 — Zone-aware asset loading

#### Requirement 38 — Zone-aware GLB loading replaces eager preload

**User Story:** As a visitor, I want lab zones to load as I approach them, so initial load is fast and failures are isolated.

##### Acceptance Criteria

1. WHEN `LabZoneProps` currently preloads ALL `LAB_ASSET_FILES` at module scope, it SHALL be replaced with: preload the initial zone plus likely-next zones; load additional zone assets on approach/intent; retain a cache so visited zones are not re-downloaded.
2. A visible loading indicator SHALL be shown during zone asset loads.
3. WHEN a GLB fails to load, a clearly labelled procedural fallback SHALL render for that zone; the failure SHALL be isolated from the character and the Canvas.
4. `LabZonePropsBoundary`'s `Suspense fallback={null}` SHALL be replaced with a real loading/failure fallback — no silently empty stations.
5. WHEN `HumanoidStage`'s `HumanoidFallback` triggers in lab mode, it SHALL isolate the character failure inside the character subtree; the lab shell, navigation, and conversation dock SHALL remain available.

### Group 16 — Performance targets (quantified)

#### Requirement 39 — Quantified performance targets (targets-to-measure, not current results)

**User Story:** As a maintainer, I want explicit, measurable performance targets so "fast" is verifiable rather than aspirational.

##### Acceptance Criteria

1. The following SHALL be recorded as **targets-to-measure** (not claimed as current results) and verified during implementation: stable 60 FPS on modern desktop at primary quality; 30 FPS graceful minimum on supported mid-range mobile.
2. There SHALL be no unbounded preload; the first interactive stage SHALL be reachable before all 7 zones load.
3. No repeated GLB downloads SHALL occur after a zone has been visited (cache retention per Requirement 38).
4. There SHALL be no long main-thread stalls during navigation or speech.
5. Demand rendering SHALL be used when idle (the existing frameloop gate SHALL be extended/verified); KTX2/Basis and Draco/Meshopt compression SHALL be adopted only when a measured tradeoff justifies them.
6. Materials/geometries SHALL be reused and disposed on unmount; shadows and post-processing SHALL be limited; a static/low-motion fallback SHALL exist for reduced-motion and low-end devices.

### Group 17 — Release gate and test matrix

#### Requirement 40 — Required test additions for the lab/landing surface

**User Story:** As a maintainer, I want the new animation, camera, zone, voice, and accessibility behaviors covered by tests so regressions are caught.

##### Acceptance Criteria

1. The test suite SHALL include: animation state-transition unit tests; actor path/arrival tests; camera-mode transition tests; zone-interaction tests; conversation interruption/barge-in tests; morph-mapping tests; and accessibility tests for the conversation dock and navigation.
2. Playwright coverage SHALL include desktop, tablet, and mobile viewports, plus screenshot comparison of hero/overview/each zone.
3. CI SHALL run against the exact commit SHA under test (no "latest" or branch-floating builds for release verification).

#### Requirement 41 — Release gate chain before merge/deploy

**User Story:** As a release manager, I want an explicit all-green gate chain so nothing ships half-verified.

##### Acceptance Criteria

1. The release gate SHALL be, in order: `npm ci` → `typecheck` → unit tests → GLB verification → manifest/provenance verification → production build → Playwright smoke → accessibility → performance audit → visual review → human sign-off.
2. All gates SHALL be green on the **same commit**; no merge or deploy SHALL occur without explicit authorization and a fully green chain.

### Group 18 — Character pipeline roadmap (evaluated options — gated, not scheduled builds)

These requirements record evaluated open-source options as **documentation/evaluation requirements, not build requirements**. Each option, WHEN the character-pipeline roadmap is revisited, SHALL be recorded with license, dependency, size-budget, and visual-gate assessment before any adoption decision.

#### Requirement 42 — Roadmap options must be recorded with full assessment

**User Story:** As an architect, I want candidate character-pipeline options documented with license/dependency/size/visual-gate analysis, so future decisions are evidence-backed.

##### Acceptance Criteria

1. WHEN the character-pipeline roadmap is revisited, the system/docs SHALL record each evaluated option with: license, dependency requirements, output size budget, and visual-quality gate criteria.
2. Adoption of any option SHALL additionally require the Req 5 license/terms review and Req 8 runtime verification before shipping.
3. No option in this group SHALL be scheduled for implementation by this spec; they are gated research inputs only.

#### Requirement 43 — MH-FaceScan-to-glb as a gated candidate pipeline

**User Story:** As an architect, I want the proven FaceScan → MetaHuman → web-GLB pipeline recorded as a candidate for future character fidelity.

##### Acceptance Criteria

1. WHEN the roadmap is revisited, `MH-FaceScan-to-glb` (github.com/smorchj/MH-FaceScan-to-glb, MIT) SHALL be recorded: FaceScan MetaHuman → UE 5.7 export → Blender ARKit shape keys + baked scalp/hair AO → Draco GLB ~40 MB → three.js viewer; 51 ARKit blendshapes.
2. The assessment SHALL note: output ~40 MB requires decimation/compression budget work; UE 5.7 + Epic OAuth dependency; candidate path to MetaHuman-grade fidelity with ARKit morphs matching the project's morph contract.
3. Any adoption SHALL require license/dependency review, size budget, and visual gate per Requirement 42.

#### Requirement 44 — scan-to-metahuman as a gated candidate pipeline

**User Story:** As an architect, I want the deterministic face-scan → rigged MetaHuman pipeline recorded for future custom-persona work.

##### Acceptance Criteria

1. WHEN the roadmap is revisited, `scan-to-metahuman` (github.com/smorchj/scan-to-metahuman, MIT) SHALL be recorded: deterministic arbitrary-face-scan → rigged MetaHuman in UE 5.6 via Editor Python; two-stage ICM structure (normalize-scan, ue-mesh-to-metahuman); upstream of metahuman-to-glb.
2. The assessment SHALL note: future custom-persona pipeline; requires UE 5.6 + Epic OAuth + cloud auto-rig.
3. Same gated-option treatment as Requirement 43 — evaluation record only, no scheduled build.

#### Requirement 45 — MetaHuman toolchain as research inputs

**User Story:** As an architect, I want Epic's MetaHuman tooling recorded as reference inputs for facial-animation quality and morph naming.

##### Acceptance Criteria

1. WHEN the roadmap is revisited, the following SHALL be recorded in `docs/` as research inputs to Req 5's license/quality review: MetaHuman-DNA-Calibration (github.com/EpicGames/MetaHuman-DNA-Calibration — DNA file tooling: dnacalib, dna_viewer, Blender DNA plugin; DNA = canonical MetaHuman identity format; **not updated for UE 5.6+** characters, which use the MetaHuman for Maya plugin); MetaHuman Creator/Capture (Live Link Face)/Animator (video→animation)/Devkit and the Facial Description Standard.
2. MetaHuman Animator and the Facial Description Standard SHALL be noted as candidate high-quality facial-animation/morph-naming references for the hybrid pipeline's MetaHuman quality bar.
3. These are research inputs only — no build task is created.

#### Requirement 46 — FreeCAD as CAD-to-GLB research note

**User Story:** As an architect, I want the open-source parametric modeler recorded as a candidate authoring tool for lab props.

##### Acceptance Criteria

1. WHEN the roadmap is revisited, FreeCAD 26.3 SHALL be recorded as a research note: candidate authoring tool for Engineering Workshop zone props and future CAD-to-GLB exploration.
2. This is a documentation-only requirement; no implementation is scheduled.

## Assumptions

- The three-part audit findings cited above are accurate as of 2026-12-09; line numbers are approximate anchors, not contractual.
- "Lab canvas" refers to the FEEX-SORL laboratory embedded in landing Scene 01 (`client/components/sovereign/lab/` + `client/landing/components/humanoid/`), not the Sovereign `/world` runtime — though both share the one-Canvas and dpr invariants.
- Draw-call target of ≤250 is an initial budget to be validated during implementation; if profiling shows it infeasible without feature removal, the number SHALL be renegotiated in `tasks.md` rather than silently abandoned. It is a target-to-measure per Requirement 39, not a current result.
- Git LFS availability on the hosting provider is assumed; if unavailable, Requirement 4.3's object-storage alternative applies.
- The Mixamo/AvatarSDK redistribution review (Requirement 5) may conclude "no action needed"; the requirement is that the review *happens and is recorded*, not that a specific license outcome occurs.
- **Master-audit illustrative coordinates are placeholders.** Any approach points, yaw values, or zone coordinates appearing in the external audit are illustrative only and SHALL NOT be pasted into code; anchors SHALL be derived from actual GLB prop transforms (Requirement 32.3).
- **Voice-runtime vendor choice is a gated spike.** LiveKit Agents is evaluated first and Pipecat only as fallback (Requirement 36); no vendor is mandated and no vendor-specific code SHALL enter shared contracts before the spike concludes.
- **MetaHuman Fashion Starter Kit was reviewed and rejected as out-of-scope** — it is a UE-side runway/turntable showcase project with no web relevance; it is intentionally absent from Requirements 42–46.
- **klonode (github.com/smorchj/klonode, MIT) was reviewed and deferred** — it is context-routing for AI coding assistants, tangential to this spec (agent-infra concern, not landing/lab); recorded here for traceability only.
- **MetaHuman pipeline options are UE-dependent and gated.** Requirements 43–45 assume Unreal Engine 5.6/5.7 + Epic OAuth availability for any future evaluation; none are scheduled builds.
- The landing IA consolidation (Group 9) supersedes scene-count expectations from Requirement 21 where they conflict; Requirement 21 remains valid for any surviving scene registry documentation.
