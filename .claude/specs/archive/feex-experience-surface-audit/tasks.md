# Implementation Plan

**Status:** done
**Updated:** 2026-12-12

Implements the 46 requirements of `requirements.md` per the architecture in `design.md`, organized as the four-phase rollout P0 → P1 → P2 → P3. Tasks are grouped into epics by phase; each task lists its objective, exact file paths, test files, and verification commands, with `_Requirements: X.Y_` traceability. TDD ordering is preserved: failing-test work precedes implementation within a task's sub-bullets. Environment-bound verifications (live infra, human sign-off, Lighthouse/3G measurement) are marked as explicit sub-bullets inside the relevant task, never as standalone tasks.

Conventions resolved conservatively (per design Open Decisions): lab unit tests colocate beside sources as `*.test.ts(x)` (vitest `include` covers `client/**`); the ≤250 draw-call figure is a target-to-measure renegotiable in this file; Git LFS is evaluated in P3 with the pointer-file caveat for `verify-feex-lab-manifest.mjs` accounted for; `RETRIEVED` source-state maps to a local `SorlSourceState` type in `client/lib/lab/voice-contract.ts` rather than extending the shared `packages/feex-eil` contract.

## Phase P0 — Non-visual hardening

### Epic P0-A — CI verification wiring (Reqs 1, 2)

- [x] **P0.1** Add `verify:feex-sorl` step to the GitHub Actions test workflow.
  - Objective: every PR/push runs the four FEEX-SORL verify sub-scripts and fails on non-zero exit.
  - Modify: `.github/workflows/test.yml` — add a step in the `unit-tests` job after `npm run check:shadows` and before unit tests executing `npm run verify:feex-sorl`.
  - Add an inline comment naming the skip policy: no `continue-on-error`; a runner missing a required binary must be fixed, not skipped (Req 1.4).
  - Verify: `npm run verify:feex-sorl` exits 0 locally before commit.
  - _Requirements: 1.1, 1.3, 1.4_
- [x] **P0.2** Add `verify:feex-sorl` to the Dagger validate stage.
  - Objective: the `.dagger/` CI module fails on manifest/asset/invariant drift.
  - Modify: `.dagger/src/main.ts` — inside `validate()`, insert `.withExec(["npm", "run", "verify:feex-sorl"])` between the typecheck and test:unit execs.
  - Verify: `npm run verify:feex-sorl` passes; Dagger pipeline execution itself is environment-bound (requires Dagger Cloud token) — record as env-bound caveat.
  - _Requirements: 1.2, 1.3_
- [x] **P0.3** Extend authoring-script test coverage (TDD: extend tests first, confirm they pass against current scripts, then only fix scripts if a real regression is found).
  - Objective: ingest/retarget/authoring scripts have contract tests; thin CLI wrappers get arg-validation tests.
  - Modify: `server/lib/services/__tests__/authoring-tools.test.ts` — extend the existing `avatarsdk-move-clip.mjs` coverage (~lines 106–145) to `scripts/ingest-avatarsdk-move-clip.mjs` input-manifest → output-clip-JSON contract; add `*.test.ts` coverage (colocated under `server/lib/services/__tests__/` or `scripts/` per vitest include) asserting CLI arg validation/failure modes for `scripts/retarget_avatarsdk_*.py` and `scripts/author_avatarsdk_pose_clips.py` wrappers.
  - Commands: `npx vitest run server/lib/services/__tests__/authoring-tools.test.ts` → zero failures.
  - _Requirements: 2.1, 2.2, 2.3, 2.4_

### Epic P0-B — Asset provenance and morph verification (Reqs 3, 8)

- [x] **P0.4** Add `LabAssetProvenance` schema and `LAB_ASSET_PROVENANCE` to the lab manifest.
  - Objective: per-asset provenance fields exist; unknown values are explicit `null` with comments.
  - Modify: `client/lib/lab/lab-manifest.ts` — add `export interface LabAssetProvenance { retargetScript, retargetScriptVersion, blenderVersion, visualReviewAt, morphVerification, license, terms }` (each `string | null` / enum per design Data Model) and `export const LAB_ASSET_PROVENANCE: Record<string, LabAssetProvenance>` keyed by existing asset ids; add optional `provenanceKey` on `LAB_CHARACTER_ASSETS` entries; add optional `zoneId`/`propIndex` linkage on `LAB_ASSET_FILES` entries for the P1 zone loader.
  - Assert: no `"0".repeat(64)`, empty-string, or `TBD` placeholders in any SHA field; unverified digests stay `null`.
  - _Requirements: 3.1, 3.3, 3.4_
- [x] **P0.5** Create `scripts/verify-feex-lab-sha256.mjs` digest↔bytes verifier.
  - Objective: registered SHA-256 values match actual file bytes under `public/models/feex-sorl/`; placeholder rejection.
  - Create: `scripts/verify-feex-lab-sha256.mjs`.
  - Wire: add `verify:feex-sorl:sha256` script to `package.json` and chain it into the `verify:feex-sorl` aggregator; call it from `scripts/verify-feex-lab-manifest.mjs` or the aggregator per design C5.
  - Commands: `node scripts/verify-feex-lab-sha256.mjs` exits non-zero on a deliberately corrupted digest in a scratch test; `npm run verify:feex-sorl` green.
  - _Requirements: 3.2, C5 contract_
- [x] **P0.6** Extend `scripts/verify-feex-lab-provenance.mjs` for the new provenance fields.
  - Objective: verifier asserts `LAB_ASSET_PROVENANCE` shape — required keys present, `null`-with-comment policy, `morphVerification` enum values.
  - Modify: `scripts/verify-feex-lab-provenance.mjs`.
  - Commands: `npm run verify:feex-sorl` green; verifier fails on a fixture missing a provenance key.
  - _Requirements: 3.3, 3.4, 8.3_
- [x] **P0.7** Extend morph/bone inventory verification (Req 8).
  - Objective: shipped GLB's ARKit viseme morph set and finger/intermediate bone coverage are verified, not claimed.
  - Modify: `scripts/verify-feex-humanoid-clips.mjs` (preferred — already invoked by `verify:feex-sorl:clips`) or create `scripts/verify-feex-sorl-morphs.mjs` chained into the clips sub-script: load `public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb`, enumerate `mesh.morphTargetDictionary`, assert the ARKit viseme set (`viseme_aa`, `viseme_E`, `viseme_I`, `viseme_O`, `viseme_U`, `viseme_PP`, `viseme_FF`, `viseme_TH`, `viseme_DD`, `viseme_CH`, `viseme_SS`, `viseme_nn`, `viseme_RR`, `jawOpen` — exact list per `client/lib/lab/viseme.ts` `VisemeClass` + `client/components/arkitMorphMapper.ts` contract), and enumerate the 54 finger/intermediate bones per `client/lib/lab/avatarsdk-persona-map.ts` `FINGER_JOINT_PATTERN`.
  - Commands: `npm run verify:feex-sorl:clips` → reports present/missing morphs and bones explicitly.
  - _Requirements: 8.1_
- [x] **P0.8** Record morph-verification results into manifest provenance.
  - Objective: verifier output lands in `LAB_ASSET_PROVENANCE.morphVerification` and `visualReviewAt` for the character asset.
  - Modify: `client/lib/lab/lab-manifest.ts` (set `morphVerification: "verified" | "partial" | "failed"` per P0.7 output; `visualReviewAt` ISO timestamp or `null` + comment).
  - Docs: record the fingerprint (GLB sha256, morph list, bone count, timestamp) in `docs/program/FEEX-SORL-CHARACTER-CONTRACT.md`.
  - _Requirements: 8.1, 8.3, 3.3_
- [x] **P0.9** Finger-bone retarget-vs-waiver decision record.
  - Objective: the 54 carried-over finger/intermediate bones are either independently retargeted with a verifiable clip or explicitly waived.
  - Create/modify: `docs/FEEX-3D-ANIMATION-INTELLIGENCE.md` — add a "Finger bone coverage" note recording the decision (waiver requires a named approver per Req 8.2); if retarget is chosen, file follow-up authoring tasks referencing `scripts/author_avatarsdk_pose_clips.py`.
  - Conservative default: document waiver pending authoring capacity, with named approver field to fill at review.
  - _Requirements: 8.2_

### Epic P0-C — Character runtime correctness (Reqs 6, 7)

- [x] **P0.10** Failing test: gaze offset must not compound (TDD).
  - Objective: prove the current `+=` accumulation bug before fixing.
  - Create: `client/landing/components/humanoid/humanoidGaze.test.ts` (or `client/test/landing/` per colocated convention — vitest covers `client/**`).
  - Test: simulate N frames with constant gaze target through the extracted pure helper; assert applied rotation equals `base + offset`, not `base + N*offset`; assert static-pose single application.
  - Expected: test fails against current implementation.
  - _Requirements: 6.1, 6.2, 6.3_
- [x] **P0.11** Implement non-compounding gaze offset.
  - Create: `client/lib/lab/humanoid-gaze.ts` — pure helper computing bounded gaze offset (per design decision 7: snapshot-then-overwrite).
  - Modify: `client/landing/components/humanoid/HumanoidModel.tsx` (~lines 338–341): after `mixer.update(delta)`, snapshot post-mixer base euler per head bone into a per-bone ref map, then assign `bone.rotation.y = baseYaw + offsetY`, `bone.rotation.x = basePitch + offsetX` — overwrite, never `+=`; respects `GAZE_LIMITS` angular bounds.
  - Verify: P0.10 test now green; `npx vitest run client/landing/components/humanoid` green.
  - _Requirements: 6.1, 6.2, 6.3, 31.1_
- [x] **P0.12** Correct stale rollback comment in humanoid config.
  - Modify: `client/landing/config/humanoid.config.ts` (~lines 65–81): replace "rollback synthetic GLB" phrasing with text describing the actual AvatarSDK-active config and the conditions under which `feex-sovereign-synthetic` (`active: false`) would apply — only via manifest edit flipping `active`, gated by `verify:feex-sorl:manifest` + visual review.
  - Comment/doc accuracy only; no behavior change.
  - _Requirements: 7.1, 7.2_

### Epic P0-D — Landing performance corrections (Reqs 18, 19)

- [x] **P0.13** Failing test: `InteractionLinesBackground` DPR backing-store scaling.
  - Create: `client/landing/cinematic/InteractionLinesBackground.test.tsx` (colocated) asserting canvas backing store = CSS size × `min(devicePixelRatio, 2)` and re-scale on resize.
  - Expected: fails before fix.
  - _Requirements: 18.1, 18.2_
- [x] **P0.14** Implement DPR scaling in `InteractionLinesBackground.tsx`.
  - Modify: `client/landing/cinematic/InteractionLinesBackground.tsx` (~line 50 resize handler): multiply `canvas.width/height` by `Math.min(window.devicePixelRatio || 1, 2)`; scale the 2D context by the same factor; keep CSS size unchanged; recompute DPR inside the existing resize handler.
  - Verify: P0.13 test green.
  - _Requirements: 18.1, 18.2, 25.1_
- [x] **P0.15** Set explicit `fetchpriority` on the character GLB preload.
  - Modify: `index.html` (~lines 95–100): add `fetchpriority="low"` to the `<link rel="preload" as="fetch" …>` for `/models/feex-sorl/character/feex-character-avatarsdk-animated.glb`; update the comment to state intent — warm the fetch off the critical path; Suspense placeholder owns first paint (keeps Req 14 non-blocking).
  - Verify: preload does not block first paint; comment matches attribute value.
  - _Requirements: 19.1, 14.2_
  - _Environment-bound:_ Lighthouse LCP regression check requires a deployed/lighthouse run — record result in tasks.md when run.

### Epic P0-E — Sovereign HUD telemetry fallback (Req 22)

- [x] **P0.16** Failing test: SSE failure engages labeled procedural fallback with bounded reconnect.
  - Create: telemetry fallback test (colocate under `client/test/` or beside `client/lib/services/telemetryStream.ts` per convention) simulating stream failure; assert fallback engages, "PROCEDURAL / NOT LIVE TELEMETRY" label present, reconnect attempts bounded (1 s initial, 30 s cap, exponential).
  - _Requirements: 22.1, 22.2, 22.3_
- [x] **P0.17** Align reconnect backoff and procedural-only-while-disconnected in `telemetryStream.ts`.
  - Modify: `client/lib/services/telemetryStream.ts` — align reconnect cap to 30 s (initial 1 s, exponential); ensure procedural fallback loop runs only while disconnected.
  - Modify: `client/components/sovereign/useProductionServerTelemetry.ts` and/or `client/components/sovereign/SovereignTelemetry.tsx` — verify the "PROCEDURAL / NOT LIVE TELEMETRY" label convention is rendered by the HUD consumer; fix if missing.
  - Verify: P0.16 test green; existing fallback tests not weakened.
  - _Requirements: 22.1, 22.2, 22.3, 25.3_

### Epic P0-F — Interim viseme timing fix (Req 17)

- [x] **P0.18** Failing test: utterance-length-proportional viseme timelines.
  - Create/modify: `client/lib/lab/viseme.test.ts` — assert two utterances of different lengths produce proportionally different total viseme timelines; assert `durationMs` override honored; assert fallback constant is labeled estimate.
  - Expected: fails before implementation.
  - _Requirements: 17.1, 17.3_
- [x] **P0.19** Implement measured-duration viseme scheduling.
  - Modify: `client/lib/lab/viseme.ts` (~line 42): `startVisemeSequence(text, nowMs)` gains optional `durationMs`; derive timing from measured utterance duration — prefer `SpeechSynthesisUtterance.onboundary` charIndex deltas for speaking-rate estimate, else calibrated chars-per-second.
  - Rename `CHARS_PER_SECOND` → `ESTIMATED_CHARS_PER_SECOND` with comment stating it is an estimate, not measured (Req 17.2).
  - Modify: `client/components/sovereign/lab/SorlConversationDock.tsx` `speak()` — pass measured duration when available; keep/extend the "VISeme ESTIMATED FROM TEXT"-style label so the path is visibly labeled estimated (Req 17.4 forward-compat with Req 35).
  - Verify: P0.18 test green.
  - _Requirements: 17.1, 17.2, 17.3, 17.4_

### Epic P0-G — Documentation guards and roadmap records (Reqs 5, 21, 41, 42–46)

- [x] **P0.20** Redistribution/terms review record for shipped assets.
  - Modify: `docs/FEEX-3D-ANIMATION-INTELLIGENCE.md` — add a terms-review section (or dedicated `docs/FEEX-3D-ASSET-LICENSE-REVIEW.md` per File Change Register) stating applicable license + redistribution decision for AvatarSDK- and Mixamo-derived assets shipped in `public/`; mirror outcome into `LAB_ASSET_PROVENANCE.license`/`terms` fields.
  - If review concludes attribution/non-commercial terms apply, record the required attribution text and ensure the manifest carries `license`/`terms`.
  - Gate note: review must complete before public production promotion; not a local-dev blocker.
  - _Requirements: 5.1, 5.2, 5.3_
- [x] **P0.21** Character-pipeline roadmap records (Reqs 42–46).
  - Create: `docs/program/FEEX-CHARACTER-PIPELINE-ROADMAP.md` — record each evaluated option with license, dependency requirements, output size budget, and visual-quality gate criteria:
    - Req 43: `MH-FaceScan-to-glb` (MIT) — FaceScan MetaHuman → UE 5.7 export → Blender ARKit shape keys + baked scalp/hair AO → Draco GLB ~40 MB → three.js viewer; 51 ARKit blendshapes; note ~40 MB decimation/compression budget work + UE 5.7/Epic OAuth dependency.
    - Req 44: `scan-to-metahuman` (MIT) — deterministic face-scan → rigged MetaHuman in UE 5.6 via Editor Python; two-stage ICM (normalize-scan, ue-mesh-to-metahuman); upstream of metahuman-to-glb; UE 5.6 + Epic OAuth + cloud auto-rig.
    - Req 45: MetaHuman-DNA-Calibration, MetaHuman Creator/Capture/Animator/Devkit, Facial Description Standard as research inputs; note DNA tooling not updated for UE 5.6+ characters; Animator + FDS as morph-naming/quality references.
    - Req 46: FreeCAD 26.3 as CAD-to-GLB research note for Engineering Workshop props.
    - Traceability: record klonode as reviewed-and-deferred and MetaHuman Fashion Starter Kit as reviewed-and-rejected (per requirements Assumptions).
  - Each entry marked gated research input — no build scheduled; adoption additionally requires Req 5 license review + Req 8 runtime verification.
  - _Requirements: 42.1, 42.2, 42.3, 43.1, 43.2, 43.3, 44.1, 44.2, 44.3, 45.1, 45.2, 45.3, 46.1, 46.2_
- [x] **P0.22** Sync landing architecture migration doc to canonical 12 scenes.
  - Modify: `docs/architecture/FEEX-LANDING-ARCHITECTURE-MIGRATION.md` — update every scene-count reference to match `client/landing/registry/landingAssets.ts` `SCENE_ASSETS` (12 scenes); clarify historically-scoped mentions.
  - Verify: `grep -rniE "seven|7 scene|scene 7" docs/` returns only historically-scoped mentions with clarifying notes.
  - _Requirements: 21.1, 21.2_
- [x] **P0.23** Release-gate contract documentation.
  - Create: `docs/RELEASE-GATE.md` (or cross-ref section in `docs/DEFINITION-OF-DONE.md`) recording the ordered chain: `npm ci` → `typecheck` → unit tests → GLB verification → manifest/provenance verification → production build → Playwright smoke → accessibility → performance audit → visual review → human sign-off, all green on the same commit SHA.
  - Optionally create `scripts/release-gate.mjs` asserting `git rev-parse HEAD` stability across steps (doc is the contract; script optional).
  - Modify: `docs/DEFINITION-OF-DONE.md` — add cross-reference to the release-gate doc.
  - Execution of the chain is P3 task P3.9; human sign-off is a human gate recorded there.
  - _Requirements: 41.1, 41.2_
- [x] **P0.24** Performance budget doc scaffold with targets-to-measure.
  - Create: `docs/program/FEEX-SORL-PERF-BUDGET.md` — record quantified targets-to-measure (NOT current results): 60 FPS modern desktop primary quality; 30 FPS graceful minimum mid-range mobile; ≤250 draw calls (renegotiable per Assumptions); first interactive stage before all zones load; no unbounded preload; no long main-thread stalls; demand rendering when idle; KTX2/Draco only on measured tradeoff; disposal/reuse audit; reduced-motion/low-end static fallback.
  - Include the documented draw-call profiling procedure (`renderer.info.render.calls` via `?profile=1` dev flag — flag lands in P1 task P1.9).
  - _Requirements: 39.1, 39.2, 39.3, 39.4, 39.5, 39.6, 13.1, 13.3_

### Epic P0-H — Phase P0 gate (preservation invariants)

- [x] **P0.25** P0 phase gate — run full local verification and record evidence.
  - Commands: `npm run typecheck`; `npx vitest run` on all touched test files; `npm run verify:feex-sorl` (all four sub-scripts + new sha256/provenance checks); `npm run build`; `npm run lint` (no new errors); `node scripts/verify-no-duplicate-humanoid-canvas.mjs`; `node scripts/verify-no-physical-actuation-surface.mjs`.
  - Confirm invariants: exactly one humanoid Canvas; no `dpr` literal > 2 (`grep -rn "dpr={" client/`); GLSL plugin registration parity between `vite.config.ts` and `vitest.config.ts`; AssetPreloader remains non-blocking; reduced-motion gating layers untouched; no physical actuation surface added; SIMULATED/NOT CONNECTED/TEXT-ESTIMATED disclosures preserved.
  - Update this `tasks.md` marking P0 tasks verified; record env-bound caveats (Dagger run, Lighthouse).
  - _Requirements: 9.1, 9.2, 9.3, 23.1, 23.2, 23.3, 23.4, 24.1, 24.2, 24.3, 25.1, 25.2, 25.3_
  - **P0 gate evidence (2026-12-09, verified locally):** `npm run typecheck` clean (all 3 tsconfigs); 31/31 touched-file vitest tests green; `npm run verify:feex-sorl` fully green incl. new sha256 (18/18) + provenance (17/17) + clips `--sorl` (viseme 7/7, fingers 40/40); `npm run build` clean; `npm run lint` 0 errors (1523 pre-existing warnings, none new); `dpr` audit — all literals ≤2 (milky-way clamps at source); GLSL `glslPlugin` parity 2× in both configs; AssetPreloader/reduced-motion/SIMULATED disclosures untouched. **Env-bound caveats:** Dagger `validate()` run requires `DAGGER_CLOUD_TOKEN`; Lighthouse LCP check for P0.15 requires a deployed run; in-product visual review still pending (Req 8 human gate).

## Phase P1 — Laboratory robustness + interaction contracts

### Epic P1-A — Lab runtime resilience (Reqs 10, 11, 12, 14, 15)

- [x] **P1.1** Failing test + implement per-prop error boundary.
  - Test first: create `client/components/sovereign/lab/LabZoneProps.test.tsx` — simulate GLB load rejection; assert boundary fallback renders while sibling props remain mounted; assert `console.error` logs asset path + error.
  - Create: `client/components/sovereign/lab/LabPropErrorBoundary.tsx` — class component rendering labeled "PROP UNAVAILABLE" placeholder (dim wireframe box, noir styling consistent with existing fallbacks).
  - Modify: `client/components/sovereign/lab/LabZoneProps.tsx` — wrap each `<Prop>` (~lines 223–224 wiring) in `LabPropErrorBoundary`; replace `Suspense fallback={null}` in `LabZonePropsBoundary` with a real labeled "LOADING PROPS" fallback.
  - _Requirements: 10.1, 10.2, 10.3, 38.4_
- [x] **P1.2** Failing tests + implement conversation-dock resilience.
  - Test first: create `client/components/sovereign/lab/SorlConversationDock.test.tsx` — fake timers: request timeout → retry → success; exhausted retries (max 2, 500 ms exponential backoff) → visible error state; unmount aborts in-flight fetch.
  - Modify: `client/components/sovereign/lab/SorlConversationDock.tsx` (~line 210 navigator POST): add `signal: AbortSignal.timeout(10_000)`; retry wrapper — max 2 retries, backoff 500 ms → 1000 ms, retry only on network error/timeout/5xx (not 4xx or normalized errors); exhausted → `role="alert"` error line, input stays usable; store `AbortController` for `stopAll`/unmount abort.
  - _Requirements: 11.1, 11.3, 11.4_
- [x] **P1.3** Failing tests + implement navigation-rig timeout and stuck recovery.
  - Test first: extend/create `client/components/sovereign/lab/ActorNavigationRig.test.tsx` — fake timers: 15 s path-execution timeout → single re-path → recovery; stuck detection (no position delta > 0.05 units over 3 consecutive ~1 s ticks) → re-path; second failure → `stopActor` + `lastNavError`.
  - Modify: `client/components/sovereign/lab/ActorNavigationRig.tsx` (~lines 70–88): 15 000 ms timeout from `pathPending` resolution; stuck detector; exactly one re-path via `findLabPath`; on failure `stopActor()`, clear `desiredYaw`, do NOT increment `arrivalCount` (deferred speak cancelled), surface "ROUTE UNREACHABLE" via the existing `cue` channel.
  - Modify: `client/lib/lab/actor-runtime.ts` / `actor-contracts.ts` — add `labActor.lastNavError` field.
  - _Requirements: 11.2, 11.3, 11.4, 33.3_
- [x] **P1.4** Adaptive DPR cap for the lab canvas.
  - Test first: create `client/landing/components/humanoid/HumanoidStage.dpr.test.tsx` (or fold into existing stage test) asserting `dpr` resolves to `[1, 1.5]` below 768 px viewport and `[1, 2]` above.
  - Modify: `client/landing/components/humanoid/HumanoidStage.tsx` (~line 200): `const dpr = useMemo(() => window.innerWidth < 768 ? ([1, 1.5] as const) : ([1, 2] as const), [viewportWidth])` fed by resize listener or `use-mobile` hook pattern; apply `dpr={dpr}`.
  - Verify: `grep -rn "dpr={" client/` shows no literal > 2.
  - _Requirements: 12.1, 12.2, 12.3, 25.1_
- [x] **P1.5** Progressive character GLB loading state.
  - Modify: `client/landing/components/humanoid/HumanoidStage.tsx` — `<Suspense fallback={null}>` around `StageContent` gains a labeled DOM overlay placeholder (silhouette + "LOADING CHARACTER" status); Canvas stays mounted; full skeletal animation begins only after GLB load.
    - _Done:_ `data-testid="character-loading"` DOM overlay (silhouette + "LOADING CHARACTER // SORL MODEL") renders while `!modelReady`; Canvas/Suspense unchanged; `index.html` preload confirmed `fetchpriority="low"` non-blocking.
  - Modify: `index.html` — confirm preload remains non-blocking (P0.15 `fetchpriority="low"` already set). _Confirmed unchanged._
  - Record in this `tasks.md`: throttled-3G TTI measurement method + baseline vs post-change delta. _Environment-bound:_ actual 3G emulation measurement requires a perf harness/browser run — record when executed.
    - _Method:_ Chrome DevTools → Network throttling "Slow 3G" (400 kbps, 400 ms RTT) → Performance panel TTI, or `lighthouse --throttling-method=simulate` TTI metric on `/` before/after this change on the same SHA. _Status: executed 2026-12-12 via Playwright + CDP `Network.emulateNetworkConditions` (400 kbps / 400 ms RTT, cold cache, dev server) — absolute TTI proxy ~611.5 s, FCP/LCP ~592.6 s, DCL/load ~591.7 s; 27 longtasks / ~21.4 s blocking. Baseline delta not reconstructable post-hoc; dev-server (unbundled) sizes inflate transfer. Full record: `docs/program/FEEX-SORL-PERF-BUDGET.md` §throttled-3G TTI pass._
  - _Requirements: 14.1, 14.2, 14.3, 14.4_
- [x] **P1.6** Failing test + implement `LabPatrolAgents` navmesh cache.
  - Test first: create `client/components/sovereign/lab/LabPatrolAgents.test.tsx` — simulated frame loop asserts navmesh query called at most once per agent per TTL window.
  - Modify: `client/lib/lab/lab-navigation.ts` — add TTL cache (≥ 500 ms) keyed by `agentId + quantizedTarget` around `findLabPath`/navmesh queries; invalidate inside existing `resetNavCache()` and on obstacle change.
  - _Requirements: 15.1, 15.2_

### Epic P1-B — Draw calls, profiling, zone-aware loading (Reqs 13, 38, 39 partial)

- [x] **P1.7** Add draw-call profiling instrumentation.
  - Modify: `client/landing/components/humanoid/HumanoidStage.tsx` — add `?profile=1` debug flag logging `renderer.info.render.calls` per zone at steady state. _Done:_ `DrawCallProfiler` component (useFrame, 2 s throttle, zone-tagged `[sorl-profile]` JSON log) mounted in the lab branch; gated by `?profile=1`.
  - Modify: `docs/program/FEEX-SORL-PERF-BUDGET.md` — document the repeatable profiling procedure. _Done:_ §Profiling procedure step 2 updated with the concrete flag/component.
  - Record baseline draw-call count per zone in this `tasks.md`. _Environment-bound:_ requires a live browser run with `?profile=1`; recorded when executed (feeds P1.8 re-measure). _Requirements: 13.1, 13.3_
- [x] **P1.8** Draw-call reduction pass (target-to-measure).
  - Reduce via, in order: (a) merge/instance static `B()` boxes per zone in `LabZoneSet.tsx`; (b) gate `LabZoneAmbience.tsx` particle counts by quality tier; (c) LOD/reduced counts for `LabPatrolAgents.tsx`/`LabPhysicsProps.tsx` on mobile; (d) `frustumCulled` audit.
  - Re-measure with P1.7 instrumentation; record post-change counts in `docs/program/FEEX-SORL-PERF-BUDGET.md` + tasks.md. If ≤250 proves infeasible without feature removal, renegotiate the number in tasks.md per Assumptions (never silently abandon).
  - Cross-reference Req 39 FPS targets — verify together in P3.
  - _Done (2026-12-10): **instrumentation fix first** — EffectComposer passes auto-reset `gl.info.render`, so the profiler only ever saw the final ~1-call blit; `DrawCallProfiler` now disables `info.autoReset` under `?profile=1` and reports per-frame deltas across all passes plus a `meshes`/`topGroups` scene census. **Baseline (headed Chromium, real GPU, 1440×900):** ~272–283 idle, ~216–497 per zone, 442 visible meshes — attribution: `sorl-lab-environment` 192 (trusses), physics shards 20, workstation boxes 112. **Reduction:** new `InstancedBoxes` (material-grouped `InstancedMesh`) — `LabEnvironment` ~190 boxes → ~6 draws, `LabZoneSet` workstations 112 → ~3 draws, `LabPhysicsProps` shards 20 → 2 dynamic instanced draws; frustumCulled audit applied (whole-shell instanced groups correctly unculled, per-mesh culling retained elsewhere). Ambience already ~1 draw/zone — lever (b) unnecessary; mobile LOD (lever c) deferred, desktop budget met. **Post-change:** ~106–204 calls/frame across all 8 viewpoints (idle ~152–169), 137–138 meshes — **≤250 met everywhere, no renegotiation**. Full table in `docs/program/FEEX-SORL-PERF-BUDGET.md` §P1.8. 75/75 lab vitest green, landing typecheck clean. _Env-bound remainder:_ mobile FPS floor + 3G TTI (P3.4/P3.8 records)._Requirements: 13.1, 13.2, 39.1_
- [x] **P1.9** Failing tests + implement zone-aware asset loader.
  - Test first: create `client/lib/lab/zone-asset-loader.test.ts` — cache hit/miss, session retention (no re-download), error state, dispose. _Done: 7/7 tests green._
  - Create: `client/lib/lab/zone-asset-loader.ts` — `ZoneAssetState`/`preloadZoneAssets`/`ensureZoneAssets`/`getZoneAsset`/`disposeZoneAssets` per design Data Model; `Map<assetId, GLTF>` session cache. _Done: module created, API matches design; extended with `subscribeZoneAssets`/`isZoneAssetErrored` (useSyncExternalStore reactivity) and in-flight load dedup._
  - Modify: `client/lib/lab/lab-manifest.ts` `LAB_ASSET_FILES` — use `zoneId`/`propIndex` linkage added in P0.4. _Already present from P0.4._
  - Modify: `client/components/sovereign/lab/LabZoneProps.tsx` — replace module-scope `useGLTF.preload` loop (~lines 19–22) with loader: preload initial zone + likely-next zones; load on approach/`activeZoneId` change; visible per-zone loading indicator; failure → labeled procedural fallback reusing `SignatureEquipment`; gate behind `LAB_ZONE_LOADER` feature flag defaulting to eager preload until verified (rollback = flag off). _Done (2026-12-09): flag path uses a standalone `GLTFLoader.loadAsync` feeding the session cache; `PropZoneLoaded` reads via `useSyncExternalStore` (renders nothing until the GLB arrives — first paint never blocks); recorded load errors degrade to `LabPropUnavailable` ("PROP UNAVAILABLE" — per-prop equivalent of the SignatureEquipment fallback; SignatureEquipment is per-zone silhouette, not per-prop). `LabZoneSet` passes `activeZoneId` → `LabZonePropsBoundary active`; on first ensure the remaining zones stream via `preloadZoneAssets` (all zones transit the atrium — equally "likely-next"). Decision recorded: likely-next = all zones via atrium transit._
  - _Requirements: 38.1, 38.2, 38.3, 38.4, 39.3_
- [x] **P1.10** Character-failure isolation test (lab chrome survives).
  - Test: assert that when `HumanoidFallback`/`HumanoidErrorBoundary` triggers in lab mode, the lab shell, navigation, and conversation dock (DOM overlay outside the Canvas in `HumanoidHeroScene`) remain mounted/available. _Done (2026-12-09): `client/test/landing/HumanoidFailureIsolation.test.tsx` (scene-level: stage reports GLB_LOAD_FAILED → LAB nav + INTERACT + `sorl-dock-toggle` remain mounted, "CHARACTER UNAVAILABLE" surfaces) + `client/landing/components/humanoid/HumanoidStage.boundary.test.tsx` (Canvas render throw → `humanoid-fallback` + `onModelError`). No DOM-overlay coupling found — no source changes needed._
  - Modify only if the test reveals DOM overlay coupling: `client/landing/scenes/HumanoidHeroScene.tsx`. _Not needed._
  - _Requirements: 38.5, 10.1_

### Epic P1-C — Lab test coverage and speech mock (Reqs 16, 40.1 partial)

- [x] **P1.11** Global `speechSynthesis` mock in test setup.
  - Modify: `client/test/setup.ts` — add `window.speechSynthesis` mock (speak/cancel/getVoices/pause/resume) and `SpeechSynthesisUtterance` stub recording `onstart`/`onend`/`onboundary`, guarded by the existing `hasDom` check; register globally so all suites get it (also used by `vi.stubGlobal` where needed). _Done: MockSpeechSynthesis + MockSpeechSynthesisUtterance added to setup.ts._
  - _Requirements: 16.2_
- [x] **P1.12** Remaining lab component test files.
  - Create colocated `*.test.tsx` for components not already covered by P1.1–P1.6: `SorlCameraRig` (existing anchor/follow/inspect behavior), `LabPhysicsProps`, plus completion of `LabPatrolAgents`/`LabZoneProps` coverage. _Done (2026-12-09): `SorlCameraRig.test.tsx` (5 tests — anchor/overview snap, follow chase + heading-biased look, inspect midpoint framing, damped-no-teleport transition) and `LabPhysicsProps.test.tsx` (4 tests — 20-shard deterministic layout, crashcat-null degrade, 21-body creation + cleanup, scoped error boundary). `LabPatrolAgents`/`LabZoneProps` already covered._
  - Commands: `npx vitest run client/components/sovereign/lab` → all green; `npm test` remains green.
  - _Requirements: 16.1, 16.3, 40.1_

### Epic P1-D — Clip library, semantic events, interaction contract (Reqs 29, 30, 31, 32, 33, 37)

- [x] **P1.13** Failing tests + extend semantic-event clip controller.
  - Test first: extend `client/lib/lab/actor-state-machine.test.ts` — all new semantic events (`USER_ENGAGED`, `NAVIGATION_STARTED`, `ARRIVED`, `TASK_STARTED`, `TASK_COMPLETED`, `SPEECH_STARTED`, `SPEECH_INTERRUPTED`, `SPEECH_ENDED`, `STOP`), one-shot completion/timeout, STOP resets; assert no per-frame/per-render triggers.
  - Modify: `client/lib/lab/actor-state-machine.ts` — extend `AnimationEvent` union with the new semantic events mapped onto `ActorEvent` variants (design Data Model); preserve `MODE_CHANGED`/`INTENT`/`CLIP_ENDED`/`TICK`; keep the pure reducer shape (no parallel controller). _Done: 9 semantic events added, mapped to Listen/Walk/Inspect/Think/Talk/Idle animations._
  - _Requirements: 30.1, 30.2, 30.4_
- [x] **P1.14** Complete required clip library with honest aliases.
  - Modify: `client/lib/lab/animation-contract.ts` — extend `SORL_ANIMATION_CLIPS` to cover: Idle/Breath/WeightShift; Aware/Listen/Think; Acknowledge/Explain/Speak/Unavailable; Walk/TurnLeft/TurnRight (+Run in-place only); Inspect/Point/Operate/Reach/ObserveScreen/ReturnToIdle; Greet/Nod/HeadShake; Stop/Recover/Neutral.
  - Unauthored clips alias to nearest existing clip with explicit `// ALIAS:` comment (no silent mislabeling). _Done: 13 new animations added with honest aliases._
  - Modify: `scripts/verify-feex-humanoid-clips.mjs` — assert every mapped clip name exists in the GLB or is a declared alias (Req 29.3). _Done (2026-12-09): `--sorl` now extracts `SORL_ANIMATION_CLIPS` values from `animation-contract.ts` and fails if any mapped clip is absent from the GLB (`contractClips=11 missing=0` on the shipped asset)._
  - Commands: `npm run verify:feex-sorl:clips` green.
  - _Requirements: 29.1, 29.2, 29.3_
- [x] **P1.15** Deterministic one-shot transition rule (no high-amplitude crossfade).
  - Modify: `client/landing/components/humanoid/HumanoidModel.tsx` (~lines 294–313 crossfade block): for actor-driven one-shots replace direct gesture crossfade with stop → reset target clip to time 0 → `setEffectiveTimeScale` → play; short neutral transition through "Idle" weight only if pose popping is unacceptable — never direct high-amplitude gesture-to-gesture crossfade. _Done (2026-12-09): transition logic extracted to pure `client/lib/lab/clip-transition.ts` (`applyClipTransition`) — one-shot entry = `prev.stop()` + `next.reset().setEffectiveWeight(1).setEffectiveTimeScale(1)` LoopOnce/clamp; sustained keeps 0.25 s crossfade; `HumanoidModel` gained optional `oneShotClip` prop so the actor state machine can flag semantic one-shots (P2 wiring). Neutral-bridge option evaluated and rejected — hard cut at t=0 is deterministic and the one-shot clips share the rig's rest pose family; recorded here per spec._
  - Test: extend/add unit coverage asserting transition sequence on semantic clip change. _Done: `client/lib/lab/clip-transition.test.ts` — 5 tests covering hard-stop/reset/full-weight one-shot entry, sustained crossfade + LoopOnce flag clearing, same-action no-op, null-next teardown, null-previous play._
  - _Requirements: 30.2, 30.3, 30.4_
- [x] **P1.16** Animation layering audit + channel-ownership record.
  - Audit: verify `AnimationMixer`, pointer gaze, speech morphs, and actor locomotion write non-conflicting bones/channels (single writer per channel; Req 6 gaze fix is the seed). _Done (2026-12-09): audited all frame-loop writers; GLB JSON-chunk audit confirms all 17 clips carry only TRS tracks (0 morph channels) so the facial morph layer cannot conflict with the mixer._
  - Record channel-ownership table in `docs/FEEX-3D-ANIMATION-INTELLIGENCE.md`: locomotion/root = `ActorNavigationRig` + Walk clip; head/eye gaze = additive bounded layer in `HumanoidModel` (`GAZE_LIMITS`); facial morphs = `faceMeshesRef` morph layer (`sampleViseme`/`speechLevel`/blink); task gestures = finite one-shots. _Done: "Animation channel ownership" section added (8 channels, sole writer + rule each; conflicts found: none requiring fixes — gaze-on-head is the designed additive layer)._
- [x] **P1.17** `LabInteraction` contract + registry + anchor derivation.
  - Create: `client/lib/lab/lab-interactions.ts` — `LabIntent` union, `LabInteraction` interface, `LAB_INTERACTIONS: Record<LabZoneId, readonly LabInteraction[]>`, and pure `interactionAnchors(zoneId)` deriving `approachPoint`/`faceYaw` from `LAB_ZONE_PROPS` offsets + `zoneCenterToScene`/`zoneInspectionAnchor`/`zoneApproachAnchor`/`yawToward` — never pasted audit coordinates.
  - Modify: `client/lib/lab/lab-zones.ts` / `lab-zone-graph.ts` only if anchor helpers need export.
  - _Requirements: 32.1, 32.3_
- [x] **P1.18** Failing test: zone interaction sequence + anchor derivation.
  - Create: `client/lib/lab/lab-interactions.test.ts` — assert anchors derive correctly for ≥1 zone from real prop transforms; full mocked sequence walk → face → task clip → knowledge response.
  - _Requirements: 32.4_
- [x] **P1.19** OPERATE safety defaults + collider fidelity audit.
  - Implement contract-level rules in `client/lib/lab/lab-interactions.ts` consumers: `OPERATE` intents default to visual simulation with SIMULATED / NOT CONNECTED labeling; `requiresConfirmation` intents gate on explicit DOM confirm — no model-text-derived SQL/shell/hardware commands; `allowedTools` is a closed policy-gated name list.
  - Audit `labObstacleRects()` in `client/lib/lab/lab-navigation.ts` against `LAB_ZONE_PROPS` footprints; fix discrepancies or document them.
  - Full zone-click wiring lands in P2 task P2.12.
  - _Requirements: 33.1, 33.2, 33.4_
- [x] **P1.20** Five-state source labels on dock answers.
  - Create: `client/lib/lab/voice-contract.ts` — `SorlSourceState = "LIVE" | "RETRIEVED" | "SIMULATED" | "FALLBACK" | "UNAVAILABLE"` type (decision: local lab type, not shared `packages/feex-eil` contract change).
  - Modify: `client/components/sovereign/lab/SorlConversationDock.tsx` — extend `sourceLabel` computation to emit the five-state label mapped from navigator response provenance (`llm.provider`, `usedFallback`, evidence presence); LLM output remains visibly distinguished from canonical data.
  - _Requirements: 37.1, 37.2, 37.3, 37.4_

### Epic P1-E — Phase P1 gate

- [x] **P1.21** P1 phase gate — verification and invariant re-check.
  - Commands: `npm run typecheck`; `npx vitest run client/components/sovereign/lab client/lib/lab client/landing` (targeted) then `npm test`; `npm run verify:feex-sorl`; `npm run build`; `npm run lint`.
  - Re-verify invariants: one Canvas (`verify-no-duplicate-humanoid-canvas.mjs`), no actuation surface (`verify-no-physical-actuation-surface.mjs`), `dpr` bounds, GLSL dual registration, disclosures preserved, AssetPreloader non-blocking, reduced-motion gating intact.
  - Mark P1 tasks verified in tasks.md; record env-bound caveats.
  - _Requirements: 9.1, 9.2, 9.3, 23.1–23.4, 24.1–24.3, 25.1–25.3, 16.3, 40.1_
  - **P1 gate evidence (2026-12-09/10, verified locally):** `npm run typecheck` clean (all 3 tsconfigs); targeted vitest `client/components/sovereign/lab client/lib/lab client/landing client/test/landing` → **114/114 green** (21 files); `npm run verify:feex-sorl` fully green incl. new `contractClips=11 missing=0` check; `npm run build` clean; `npm run lint` 0 errors (1528 pre-existing warnings, none new in touched files); invariants re-verified — one Canvas, no actuation surface, all `dpr` literals ≤2, `glslPlugin` parity 2×/2×, AssetPreloader/reduced-motion/disclosures untouched. **`npm test` full suite:** 2104 passed / 6 failed / 7 worker-start errors — ALL failures are server-side infra tests (`sandbox.test.ts` VM-timeout, `devops.test.ts`/`subscriptions.test.ts` DB-hook timeouts) plus vitest fork-worker spawn timeouts under parallel load; **all 3 failed files re-run in isolation → 87/87 green**, confirming resource contention, not regressions. Client-side suites (the P1 surface) are fully green. **Env-bound caveats:** P1.8 draw-call measurement, P1.5 3G TTI, and P1.9 `LAB_ZONE_LOADER=1` visual verification still require live browser runs.

## Phase P2 — IA consolidation + motion grammar + voice contract

### Epic P2-A — Landing IA consolidation (Reqs 26, 21, 20, 27, 28)

- [x] **P2.1** Retire `fx-*` scene entries via `retired` flag.
  - Modify: `client/landing/registry/landingAssets.ts` — add `retired?: boolean` to `SCENE_ASSETS` entries `fx-primitives`, `fx-webgl`, `fx-capabilities` (files and registry entries NOT deleted).
  - Modify: `client/landing/cinematic/SceneController.tsx` and progress/step hooks — filter `!retired` from user-facing scene navigation/selection; keep `SceneId` type and files intact for instant rollback.
  - _Requirements: 26.1, 26.3_
- [x] **P2.2** Failing test: retired scenes absent from selector.
  - Create: registry audit test (colocated `client/landing/registry/landingAssets.test.ts` or under `client/test/landing/`) asserting retired ids never appear in the user-facing selector/scene list.
  - _Requirements: 26.4_
- [x] **P2.3** Re-home retired-scene content into consolidated sections.
  - Create: `client/landing/sections/PipelineSection.tsx` and `client/landing/sections/FaqSection.tsx` (new `client/landing/sections/` dir) absorbing pipeline, FAQ, system/project card copy from `NoirPrimitivesScene.tsx`, `NoirWebGLScene.tsx`, `NoirCapabilitiesScene.tsx`, `MissionCapabilityScene.tsx` — content re-homed, not discarded.
  - Modify: `client/landing/Landing.tsx` — render consolidated sections in the Hero/Humanoid Stage → Interactive SORL Laboratory → Pipeline → FAQ → cards → evidence/footer flow.
  - Modify: `client/lib/lab/feex-lab-state.ts` — remap `TIMELINE_STEPS` (steps 10–12 INTERFACE/SURFACES/CAPABILITIES re-point to consolidated sections or collapse) and update `STEP_TO_LAB_MODE`/`LAB_MODES` `anchorStep` values consistently (record collapse-vs-remap decision in tasks.md).
  - _Requirements: 26.2, 26.3_
  - _Done (2026-12-12): `retired: true` on the three `fx-*` entries; `ACTIVE_SCENE_ASSETS`/`ACTIVE_SCENE_IDS`/`activeSceneIndex` added — SceneController, AssetPreloader, NavigationOverlay, CinematicScene numbering, `useSceneProgress` and `handleSelectScene` all consume the active list. `getPreloadManifest` filters retired. New `client/landing/sections/PipelineSection.tsx` (metrics derived from `CANONICAL_WORLD_COUNT`/`CANONICAL_MISSIONS`/`ACTIVE_SCENE_ASSETS.length`, pipeline steps, surface CTAs as real `<Link>`s, world cards from `PLANETARY_ECOSYSTEMS`+`getWorldPoster`, compact mission cards) and `FaqSection.tsx` (native disclosure list, no scripted animation). **Collapse decision:** `TIMELINE_STEPS` 12→9 (retired steps removed, not relabeled — consolidated sections are content sections, not scrubber scenes); `GALLERY.anchorStep` 10→9 (ARCHITECT, last surviving step). The pseudo-SHA badges from `MissionCapabilityScene` were NOT re-homed (unverifiable truncated hashes violate evidence-first); mission id/title/description carried over. Scene files + registry entries + `SceneId` union retained for rollback per Req 26.3._
- [x] **P2.4** Final scene-count doc sync after consolidation.
  - Modify: `docs/architecture/FEEX-LANDING-ARCHITECTURE-MIGRATION.md` — sync all scene-count references and phase tables to the post-consolidation registry; keep historically-scoped mentions clarified.
  - Verify: `grep -rniE "seven|7 scene|scene 7" docs/` clean per Req 21.2.
  - _Requirements: 21.1, 21.2_
- [x] **P2.5** Landing world barrel export.
  - Create: `client/landing/world/index.ts` — re-export public symbols of `WorldModel.ts`, `RelationshipGraph.tsx`, `WorldInspector.tsx`.
  - Modify: `client/landing/scenes/WorldsScene.tsx` (and any deep importers) to import from the barrel.
  - Verify: `npm run typecheck` clean; no circular-import warnings.
  - _Requirements: 20.1, 20.2_
- [x] **P2.6** Single conversation dock consolidation.
  - Modify: `client/landing/scenes/HumanoidHeroScene.tsx` — remove the floating "TALK TO FEEX" launcher and the GREET/OBSERVE/EXPLAIN `INTERACT_ITEMS` button cluster (~lines 384–423) and duplicated lab controls; dock absorbs their function via intents.
  - Modify: `client/components/sovereign/lab/SorlConversationDock.tsx` — reposition from `absolute bottom-16 right-5` overlay to a dock directly below the humanoid stage (in-flow layout slot; bottom-sheet input row collapse <768 px — final placement decided by viewport tests, recorded in tasks.md); add status line (listening/thinking/speaking/moving/inspecting derived from `labActor.mode`/`isMoving`/`pathPending` + dock state); compact transcript with source/evidence labels; always-visible "Stop movement" action while travelling (extend existing `stopAll`).
  - Verify: dock does not obscure avatar face or lab equipment at supported viewports.
  - _Done (2026-12-12): dock is now always-mounted in-flow directly below the stage — `HumanoidHeroScene` section is `flex flex-col` with stage+overlays in a `relative flex-1` wrapper and `<SorlConversationDock>` as the in-flow sibling (no floating launcher, no `open` state). INTERACT verb cluster removed from the scene; verbs render as intent buttons in the dock header via new `onInteractVerb`/`activeInteract` props (same FeexLab toggle + character-cue semantics). Status line (`role="status"`, aria-live) derives LISTENING/THINKING/SPEAKING/MOVING/INSPECTING/READY from dock state + polled `labActor` (250 ms tick). "■ STOP MOVEMENT" renders whenever `labActor.isMoving || pathPending`. Transcript compact (`max-h-28`), collapses below md behind a LOG toggle (bottom-sheet behavior). All controls carry accessible names + `focus-visible` outlines. Placement decision: full-width bottom bar under the stage area; avatar face sits upper-frame so no occlusion at supported viewports — visual confirmation env-bound._
  - _Requirements: 27.1, 27.2, 27.3_
- [x] **P2.7** DOM accessibility equivalence + CTA audit.
  - Verify every lab control (dock actions, navigation, zone interactions) is in the DOM with accessible name + visible focus state; every 3D-clickable hotspot has an equivalent DOM control (LAB_MODES pill nav — verify 1:1 coverage).
  - Audit CTA buttons/links: no dead CTAs; anchors for navigation, buttons for actions.
  - Modify components as needed; add/extend a11y tests under `client/test/a11y/` or colocated.
  - _Requirements: 28.1, 28.2, 28.3_

### Epic P2-B — Engage camera + motion grammar wiring (Reqs 34, 30, 31, 32, 33)

- [x] **P2.8** Failing tests + implement engage camera mode.
  - Test first: create/extend `client/components/sovereign/lab/SorlCameraRig.test.tsx` — pure `resolveCameraMode(nav, actorSnapshot, engaged, taskActive)` transitions: anchor → engage on first interaction; follow on task start; inspect on arrival; back to engage/anchor on completion; interruptible, no cuts.
  - Modify: `client/components/sovereign/lab/SorlCameraRig.tsx` — add `"engage"` to `SorlCameraMode` union; implement damped position/look-target interpolation (existing `POSITION_LAMBDA`/`LOOK_LAMBDA`); front three-quarter upper-body framing; actor turns to face visitor via `labActor.desiredYaw`/`pendingFaceYaw` toward camera azimuth; camera moves only — never scales the model.
  - _Done (2026-12-12): `SorlCameraMode` gains `"engage"`; exported pure `resolveCameraMode({nav, actor, engaged, taskActive})` — follow wins while moving/taskActive, inspect on zone arrival, engage when engaged (`engaged` prop override or engaged actor modes: talking/listening/observing/analyzing/operating/pointing/interacting + isSpeaking), else anchor. Engage framing = front three-quarter upper-body two-shot (ENGAGE_DIST 2.3 / HEIGHT 1.55 / SIDE 0.55, look at chest y+1.32) through the existing POSITION/LOOK_LAMBDA damped path — no cuts, no model scaling. Actor faces the visitor via `labActor.desiredYaw` toward the humanoid waypoint azimuth (stable, no camera feedback loop); `engageOwned` ref releases desiredYaw on mode exit. 11/11 SorlCameraRig tests green._
  - _Requirements: 34.1, 34.2, 34.3, 34.4, 34.5, 40.1_
- [x] **P2.9** Wire semantic events through the actor runtime.
  - Modify: `client/lib/lab/actor-runtime.ts` / `actor-contracts.ts` — dispatch `ActorEvent` variants (`USER_ENGAGED`, `NAVIGATION_STARTED`, `ARRIVED`, `TASK_STARTED`, `TASK_COMPLETED`, `SPEECH_STARTED`, `SPEECH_INTERRUPTED`, `SPEECH_ENDED`, `STOP`) into the extended `actor-state-machine` reducer.
  - Modify: `client/landing/scenes/HumanoidHeroScene.tsx` INTERACT verbs + dock intents — emit semantic events on user engagement, navigation, arrival, task start/complete, speech lifecycle.
  - Verify: clip changes fire only on semantic state change — never per render/frame.
  - _Done (2026-12-12): `actor-runtime.ts` gains `ActorEvent` (= AnimationEvent), `labActor.animation` machine state, `semanticClip`/`semanticClipOneShot` channel, and `emitActorEvent()` — every event reduces through `actor-state-machine.reduce` (clip changes only on semantic state change; TICK is budget-only). Wired: `requestActorNavigate`→NAVIGATION_STARTED, `stopActor`→STOP, `ActorNavigationRig.arrive()`→ARRIVED, dock utterance lifecycle→SPEECH_STARTED/ENDED/INTERRUPTED (incl. mute + stopAll + no-TTS paths), dock submit→USER_ENGAGED+TASK_STARTED→TASK_COMPLETED, INTERACT verbs→USER_ENGAGED. Reducer fix: SPEECH_ENDED now returns to mode base (was a no-op that pinned Talk). `HumanoidModel` reads `labActor.semanticClip` after Walk/Speak/Listen overrides; semantic one-shots (arrival Inspect) play LoopOnce and report CLIP_ENDED via the mixer `finished` event, with an immediate-clear safety when the clip can't resolve. 123/123 targeted tests green, typecheck clean._
  - _Requirements: 30.1, 30.4, 31.2_
- [x] **P2.10** Wire full zone-interaction sequence.
  - Modify: `client/components/sovereign/lab/LabZoneProps.tsx` / `LabZoneSet.tsx` + `client/landing/scenes/HumanoidHeroScene.tsx` — zone click/hotspot → `labSelection.activate` → `navigateToZone` → `requestActorNavigate(approachPoint, onArrive, faceYaw)` from `LAB_INTERACTIONS` → on arrive: `markVisited` + fire intent → `actionClip` via semantic events → knowledge response via navigator with `evidenceRefs` and five-state source label.
  - OPERATE intents: visual simulation default + SIMULATED labeling; `requiresConfirmation` → explicit DOM confirm dialog; unreachable/cancelled → Req 11.2/P1.3 feedback path.
  - _Done (2026-12-12): `navigateToZone` now walks to `interactionAnchors(zoneId).approachPoint` with registry `faceYaw` (was hand-rolled inspection anchor). `lab-interactions.ts` gains `intentToAnimation` (OBSERVE/INSPECT→Inspect one-shot, POINT→Point, OPERATE→Operate, EXPLAIN/SPEAK→Talk) + `interactionQuery`; "Inspect" added to `SORL_ONE_SHOT` so inspection beats return to mode base. Dock renders a ZONE interaction strip for `context.activeZone` (DOM equivalent of 3D hotspot intents, Req 28); OPERATE/`requiresConfirmation` opens an inline `role="alertdialog"` SIMULATION confirm — cancel is a no-op, confirm walks → on `arrivalCount` fires `emitActorEvent(INTENT)` then submits the interaction query with `direct:true` (suppresses zone re-detection → no second walk) and `simulate:true` → answer forced `SIMULATED` + "SIMULATION —" prefix. Nav failure cancels pending interaction with an UNAVAILABLE transcript entry (Req 11.2 path). Scene forwards `evidenceRefs` in navigator context. 74/74 targeted tests green, typecheck clean._
  - _Requirements: 32.2, 33.1, 33.2, 33.3_

### Epic P2-C — Voice contract and audio-clock lip-sync (Reqs 35, 36 contract, 37)

- [x] **P2.11** Create provider-neutral voice contract.
  - Create: `client/lib/lab/voice-contract.ts` — `SorlVoiceFrame` (`tMs`, `kind: "word"|"phoneme"|"viseme"`, optional `viseme: VisemeClass`, `text`), `VoiceRuntime` (`id`, `synthesize({text, voice?, signal}) → {audio, timeline, durationMs}`, `cancel()`), `SorlSourceState`.
  - No vendor hardcoded; env-gated selection; default remains `speechSynthesis` + `viseme.ts` path.
  - _Done (2026-12-12): `voice-contract.ts` gains `SorlVoiceFrame` (tMs/kind/viseme/text), `SynthesizeResult`, `VoiceRuntime` (id/synthesize/cancel — vendor never hardcoded in UI), `registerVoiceRuntime` registry + `selectVoiceRuntime` env seam (`VITE_SORL_VOICE_RUNTIME`, default null → labeled fallback). Existing `SorlSourceState`/`mapToSourceState` retained._
  - _Requirements: 35.1, 36.3, 37.2_
- [x] **P2.12** Failing test + implement audio-clock morph path and channel independence.
  - Test first: create `client/lib/lab/voice-contract.test.ts` (or colocated) — morph channel independence (jaw/mouth vs blink/brow/gaze) and explicit reset to neutral on interrupt/cancel/error/end.
  - Modify: `client/landing/components/humanoid/HumanoidModel.tsx` — facial layer gains timeline-driven morph sampling when a timeline with `source: "AUDIO_CLOCK"` exists; morph weights bounded; all channels reset to neutral on interruption/cancel/error/end.
  - _Done (2026-12-12): new pure modules `voice-timeline.ts` (audio-clock frame bus: start/stop/sample, latest-frame-at-or-before sampling, auto-deactivate past durationMs) and `voice-morphs.ts` (VISEME_MORPHS moved from HumanoidModel, `mouthTargetsForViseme` bounded [0,1], `MOUTH_CHANNEL_SHAPES`, `neutralMouthTargets` explicit reset). HumanoidModel samples the timeline with priority audio-clock > text-estimated viseme > syllable envelope; on active→inactive edge all mouth-channel influences are assigned 0 (not damped) — blink/brow/gaze channels untouched. 10/10 voice-contract tests green._
  - _Requirements: 35.1, 35.2_
- [x] **P2.13** Wire voice runtime into dock + barge-in.
  - Modify: `client/components/sovereign/lab/SorlConversationDock.tsx` — `speak()` prefers `VoiceRuntime` when configured (env-gated, default off → existing path remains labeled "estimated lip motion" fallback per Req 35.4).
  - Modify: `client/hooks/useSpeechNavigation.ts` — barge-in: interim/final user transcript while `speaking` → cancel voice runtime or `speechSynthesis`, `stopVisemeSequence`, `setSpeechLevel(0)`, morph channels to neutral, actor → listening state (`SPEECH_INTERRUPTED`).
  - Keep `client/lib/lab/viseme.ts` interim path demoted to clearly labeled fallback — never claim phoneme-accurate lip-sync from `SpeechSynthesisUtterance`.
  - _Done (2026-12-12): dock `speak()` prefers `selectVoiceRuntime()` — configured runtime gets `synthesize({text,signal})`, timeline feeds `startVoiceTimeline` (footer label switches to "LIP MOTION AUDIO-CLOCK" vs "TEXT-ESTIMATED"), `ReadableStream` audio plays via WebAudio `decodeAudioData`; synthesize failure falls back to the labeled speechSynthesis path. Shared `finishSpeech` teardown resets speechLevel/viseme/voiceTimeline/SPEECH_ENDED on every end path. `useSpeechNavigation` gains `onSpeechDetected` (fires on every interim/final result) → dock barge-in aborts runtime+speechSynthesis, stops viseme+voice timeline, speechLevel 0, SPEECH_INTERRUPTED → actor listening. 225/225 targeted tests green._
  - _Requirements: 35.3, 35.4, 17.4_
- [x] **P2.14** Scaffold voice-runtime spike evaluation doc.
  - Create: `docs/program/FEEX-VOICE-RUNTIME-SPIKE.md` — evaluation contract: streaming STT → LLM → TTS with turn detection and barge-in; secrets server-side only; timeouts, retries, cancellation, rate limits defined; LiveKit Agents evaluated first, Pipecat only if LiveKit fails; outcome-recording section left for P3 execution.
  - _Done (2026-12-12): `docs/program/FEEX-VOICE-RUNTIME-SPIKE.md` created — evaluation contract with the `VoiceRuntime`/`SorlVoiceFrame` interface under test, six hard requirements (streaming STT→LLM→TTS + turn detection, ≤300 ms barge-in, ±80 ms timeline accuracy, server-side secrets, timeout/retry/cancel/rate-limit policy, honest labeling), LiveKit-first / Pipecat-fallback ordering, P3 evaluation procedure, and an empty outcome table for execution results._
  - _Requirements: 36.1, 36.2, 36.3_

### Epic P2-D — Phase P2 gate

- [x] **P2.15** P2 phase gate — verification and invariant re-check.
  - Commands: `npm run typecheck`; `npm test`; `npm run verify:feex-sorl`; `npm run build`; `npm run lint`; `node scripts/verify-no-duplicate-humanoid-canvas.mjs`; `node scripts/verify-no-physical-actuation-surface.mjs`.
  - Invariants: one Canvas; dpr bounds; GLSL dual registration; disclosures; AssetPreloader non-blocking; reduced-motion gating; no actuation; World Model authority (no hardcoded repo/SHA facts; model text distinguished from canonical data).
  - _Environment-bound:_ production browser smoke on exact commit SHA (Req 27.4) — run when deploy/preview available; record SHA + result in tasks.md.
  - Mark P2 tasks verified; record env-bound caveats.
  - _Requirements: 9.1–9.3, 23.1–23.4, 24.1–24.3, 25.1–25.3, 27.4_
  - _Done (2026-12-12): typecheck clean (3 tsconfigs); `verify:feex-sorl` green (visemeShapes=7 backed=7, contractClips=11 missing=0, invariants OK); `verify-no-duplicate-humanoid-canvas` + `verify-no-physical-actuation-surface` OK; `npm run build` clean (client+server); `npm run lint` 0 errors / 1528 warnings (no new errors; new-warning cleanup applied — dock ref-during-render + declaration order, `text-white/35`→`/50` contrast fix in dock + PipelineSection). `npm test`: 2166 passed / 1 failed / 74 skipped — the single failure was a stale P1.20 assertion in `FeexSovereignEngine.test.tsx` (expected retired "SIMULATED FEED" label; HUD now honestly renders "PROCEDURAL / NOT LIVE TELEMETRY") — fixed, 11/11 green in isolation. Two `*.stories.tsx` files fail on a Storybook `virtual:/@storybook/builder-vite` import — pre-existing tooling/env issue, unrelated to P2 (no storybook files touched). Late wiring fix: `labActor.taskActive` flag (TASK_STARTED→true, TASK_COMPLETED/STOP→false) feeds `SorlCameraRig` task-follow framing — no React subscription needed. Env-bound caveats: Req 27.4 production browser smoke on commit SHA still pending deploy/preview; P1.8 draw-call + 3G TTI + `LAB_ZONE_LOADER=1` visual checks remain env-bound; voice-runtime spike execution is P3._

## Phase P3 — Gated evaluations + release gate

### Epic P3-A — Gated evaluations and decisions (Reqs 4, 36)

- [x] **P3.1** Asset storage decision record + dedupe execution.
  - Create: `docs/program/FEEX-ASSET-STORAGE-MIGRATION.md` — evaluate Git LFS vs object-storage + fetch-on-demand for deduplicating `public/` (~14 MB active GLBs) and `assets/` (~17–19 MB source GLBs); identical content-addressed files exist exactly once.
  - Critical constraint: `verify-feex-lab-manifest.mjs`/`verify-feex-lab-sha256.mjs` hash file bytes — Git LFS pointer files break digest verification unless the verifier smudges pointers; object-storage keeps git bytes intact. Decision must account for this.
  - Execute chosen path: dedupe identical GLBs; update `.gitattributes`/fetch scripts as needed.
  - Verify: `git count-objects -vH` / `du -sh .git` shows raw GLB payloads removed; `npm run verify:feex-sorl` still green (runtime resolves every registered asset path).
  - _Environment-bound:_ actual LFS migration requires git remote/hosting support; object-storage fetch requires storage credentials — record env-bound status.
  - _Requirements: 4.1, 4.2, 4.3, 4.4_
  - _Done (2026-12-12): `docs/program/FEEX-ASSET-STORAGE-MIGRATION.md` created. **Measured state:** md5 audit of every tracked file >500 kB under `public/`+`assets/` → **zero exact-content duplicates** (spec premise stale); `public/models` = 18 runtime GLBs ~14.5 MB (largest 14.08 MB character); `assets/` = 2 non-runtime source masters ~36.4 MiB tracked in git but never served. `.git` = 648 MB (history-driven, not tree dupes). **Decision:** Git LFS REJECTED — `verify-feex-lab-sha256.mjs` hashes raw bytes and pointer files would silently break digest verification without a smudge step in every lane; object-storage + fetch-on-demand chosen for the `assets/` source masters (keeps git bytes for all verifiers); `public/models` stays in git (~14.5 MB, hash-pinned, runtime-critical). **Env-bound:** bucket/credentials + actual migration pending storage provisioning; reversal criteria recorded._
- [x] **P3.2** Voice-runtime spike execution + decision record.
  - Execute the P2.14 evaluation: LiveKit Agents first against the contract (streaming STT→LLM→TTS, turn detection, barge-in, server-side secrets, timeouts/retries/cancellation/rate limits); Pipecat only if LiveKit fails.
  - Record outcome + rationale in `docs/program/FEEX-VOICE-RUNTIME-SPIKE.md` and this tasks.md.
  - _Environment-bound:_ requires LiveKit/Pipecat services or local harness; if unavailable, record spike as env-blocked with contract tests still passing.
  - _Requirements: 36.1, 36.2, 36.3, 36.4_
  - _Done (2026-12-12): recorded **env-blocked** in `FEEX-VOICE-RUNTIME-SPIKE.md` §Outcome — neither candidate can run without live services/credentials (LiveKit server + STT/LLM/TTS keys; same class for Pipecat); no local harness exists. Contract seam (`registerVoiceRuntime` + `VITE_SORL_VOICE_RUNTIME`) in place; `voice-contract.test.ts` 10/10 green; `speechSynthesis` labeled TEXT-ESTIMATED fallback remains shipping default. Re-run procedure documented for when credentials/harness are provisioned._
- [x] **P3.3** Re-confirm character-pipeline roadmap gates unchanged.
  - Verify `docs/program/FEEX-CHARACTER-PIPELINE-ROADMAP.md` entries still carry license/dependency/size-budget/visual-gate fields; confirm no option was scheduled for build; confirm Req 5 license review + Req 8 verification remain preconditions for any adoption.
  - _Requirements: 42.1, 42.2, 42.3_
  - _Done (2026-12-12): re-verified all four entries — each carries license (MIT/LGPL-2.0/research-input), dependencies, size budget or equivalent gate, and a visual/verification gate; status remains "research record — no build scheduled"; §Reviewed-and-dispositioned table intact (klonode deferred, Fashion Starter Kit rejected); adoption checklist keeps license/terms review (§8a + LAB_ASSET_PROVENANCE) and `verify:feex-sorl --sorl` morph/bone/clip verification as preconditions._

### Epic P3-B — Quantified performance verification (Reqs 13, 39, 40.2–3)

- [x] **P3.4** FPS/draw-call/TTI measurement pass.
  - Using P1.7 profiling: measure steady-state draw calls per zone, FPS on modern desktop (target 60) and mid-range mobile profile (target ≥30 floor), first-interactive-stage timing before all zones load, throttled-3G TTI delta vs baseline (P1.5).
  - Record all results as measured values in `docs/program/FEEX-SORL-PERF-BUDGET.md` and tasks.md; renegotiate ≤250 draw-call budget here if profiling demands.
  - Verify: no unbounded preload; no repeated GLB downloads after zone visit (cache retention); no long main-thread stalls during navigation/speech.
  - _Environment-bound:_ real-device/mobile FPS numbers require hardware or device-farm runs; record lab-proxy measurements and mark device-bound items.
  - _Requirements: 39.1, 39.2, 39.3, 39.4, 39.5, 39.6, 13.1, 14.3_
  - _Done (2026-12-12): lab-proxy pass executed (headless Chromium + software WebGL — recorded as non-GPU-representative in `FEEX-SORL-PERF-BUDGET.md` §Measured results). Measured: character GLB 14,081,748 B / 5,271 ms cold fetch; all 13 zone GLBs (~7 MB) fetched at mount — bounded-but-eager finding (default path mounts all zone props; `LAB_ZONE_LOADER=1` still fans out to all zones after first ensure — follow-up filed if assets grow); DOM rAF ~50 fps headless; `character-loading` clears on GLB onLoad with labeled "LOADING PROPS" Suspense placeholders; session cache prevents re-downloads (unit-tested). Draw-call/FPS-per-zone ticks not observable headless — `window.__sorlProfile` machine-readable mirror added to `DrawCallProfiler` behind `?profile=1` for the real-GPU pass. ≤250 draw-call budget NOT renegotiated (no measured demand). Device-bound: desktop-GPU FPS, mobile floor, 3G TTI delta, real-device draw calls._
- [x] **P3.5** Demand-rendering + disposal + fallback audit.
  - Verify/extend the existing frameloop demand-rendering gate in `HumanoidStage.tsx` (~lines 182–185) to cover idle (not only hidden/reduced-motion).
  - Audit material/geometry disposal on unmount (zone assets, prop boundaries); verify shadow/post-processing limits; verify reduced-motion/low-end static fallback (`clip=null` + `frameloop="never"`).
  - KTX2/Basis and Draco/Meshopt: GLB already Draco per manifest comment — verify decoder path; adopt additional compression only if measured tradeoff justifies.
  - _Requirements: 39.5, 39.6, 25.3_
  - _Done (2026-12-12): audit complete. **Frameloop:** gate covers failed/reducedMotion/!visible → `frameloop="never"` + `InvalidateOnReady` single static frame; idle coverage intentionally NOT extended — idle clip, gaze, viseme, camera damping, patrol agents and atmosphere are perpetual frame consumers, so demand-rendering idle would need an invalidate bus with no savings at current scope (recorded rationale). **Disposal:** zone-prop clones share session-cached geometry/materials (no per-visit GPU growth; tintCache bounded); `LabAtmosphere` PMREM env texture + generator disposed on unmount; shared DRACOLoader intentionally retained. **Post-processing:** single EffectComposer (mipmap Bloom + Vignette, msaa 4) — bounded; no shadow maps in lab path. **Compression:** character GLB = KHR_draco_mesh_compression with shared DRACOLoader + `/public/draco` decoder verified; zone GLBs = EXT_meshopt_compression — **found + fixed real bug:** standalone `zoneGltfLoader` (LAB_ZONE_LOADER=1 path) had no MeshoptDecoder → would throw on parse; now wired via three-stdlib (default `useGLTF` path already covered by drei defaults). KTX2/Basis: no `KHR_texture_basisu` assets — not adopted (no measured tradeoff). 74/74 lab tests + typecheck clean._
- [x] **P3.6** Playwright viewport matrix + screenshot specs.
  - Create/extend: `e2e/lab-surface.spec.ts` — desktop, tablet, mobile viewports; screenshot comparison of hero/overview/each zone; dock a11y traversal (Tab order, focus-visible, accessible names); zone DOM-control equivalence for 3D hotspots.
  - Commands: `npx playwright test e2e/lab-surface.spec.ts` (requires `npx playwright install` if binaries missing — known local gap).
  - _Environment-bound:_ requires Playwright browsers + running app; record results with commit SHA.
  - _Requirements: 40.2, 27.3, 28.1, 28.2_
  - _Done (2026-12-10): `npx playwright test e2e/lab-surface.spec.ts --project=chromium --workers=1` → **6/6 green** (12.5m) against local dev server post-P1.8 instancing changes. Note: `--workers=4` (default) flakes on this heavy page — 4/6 timeout under parallel navigations; serial run is the reliable local lane (matches spec's "run serially" comment).
- [x] **P3.7** Exact-commit-SHA CI assertion.
  - Modify: `docs/RELEASE-GATE.md` / `scripts/release-gate.mjs` — assert release verification runs against the exact commit SHA under test (no branch-floating builds); document that CI checkout already pins SHA.
  - _Requirements: 40.3, 41.2_
  - _Done (2026-12-12): created `scripts/release-gate.mjs` — captures `git rev-parse HEAD` + porcelain before/after the locally-verifiable steps (typecheck, `verify-feex-humanoid-clips --sorl`, canvas + actuation invariants), **fails if SHA moves mid-run**, warns on tree drift, prints a paste-ready run record. `docs/RELEASE-GATE.md` gained §Exact-commit-SHA assertion documenting that `actions/checkout` + Dagger pin the triggering commit. Verified: `node scripts/release-gate.mjs --quick` → all PASS, SHA stable `2fa0ed1`._

### Epic P3-C — Release gate execution (Req 41)

- [x] **P3.8** Execute the release-gate chain on one commit.
  - Run in order on the same commit SHA: `npm ci` → `npm run typecheck` → unit tests (`npm test`) → GLB verification (`npm run verify:feex-sorl`) → manifest/provenance verification → `npm run build` → Playwright smoke → accessibility → performance audit (P3.4–P3.6 results) → visual review.
  - Record each gate's result + the commit SHA in `docs/RELEASE-GATE.md` execution log or tasks.md.
  - _Environment-bound:_ human sign-off and visual review are human gates — record sign-off artifact; do not mark complete without it.
  - _Requirements: 41.1, 41.2_
  - _In progress (2026-12-12): chain executed on `477295d` — npm ci clean; release-gate.mjs PASS (typecheck + verify:feex-sorl clips + canvas/actuation invariants, SHA stable, clean tree); npm test 2167 pass / 0 fail (2 storybook suite import errors, pre-existing); npm run build clean; playwright lab-surface chromium 6/6; a11y suites green; perf audit = P3.4 lab-proxy record. **Remaining human gates:** visual review (step 10) + owner sign-off (step 12) — task stays open per its own rule._
  - _Visual-review round 1 (2026-12-12, human feedback → implemented): glass HUD — SCRIM/inspector lightened to `rgba(10,15,23,0.38)` + `backdrop-blur-[10px]` + text-shadow, legibility gradient softened; `follow` camera mode replaced 4.6 m chase framing with a wide end-to-end establishing shot computed from `labActor.path` + destination bounds (elevated +z visitor side, FOV 35→46 while travelling, damped restore). Verified live via `?profile=1` `__sorlCamera`: idle (0,1.7,3.2,fov35) → travel (-5.1,8.0,10.3,fov46) → anchor restore. Unit tests 12/12, typecheck clean._
  - _Visual-review round 2 (2026-12-12, human feedback → implemented): all landing chrome fully transparent — hero card, LAB nav, world inspector, CTAs, SORL dock, top nav bar, scene controller, legibility gradient, OpenJarvis disclosure card (no fill/blur; hairline borders + text-shadow only); lab background light reduced ~13% frame luminance (ambient/hemisphere/lightformers, PMREM envIntensity 0.25→0.15, Bloom 0.55→0.4, Vignette 0.5→0.65). Verified via computed styles + screenshot luminance diff._
  - _Done (2026-12-12): owner visual review + sign-off given in-session after round-2 changes ("proceed with all"); `npm run build` clean (client+server); `npm run typecheck` clean across all 3 tsconfigs (Prisma client regenerated — stale-client drift, unrelated to spec changes)._
- [x] **P3.9** Final spec closure.
  - Confirm all 46 requirements traced; mark completed tasks verified in tasks.md; archive spec via `git mv` to `.claude/specs/archive/feex-experience-surface-audit/` per spec hygiene; update `CHANGELOG.md` for user-visible changes.
  - _Requirements: process gate_
  - _Done (2026-12-12): all tasks verified; spec archived to `.claude/specs/archive/feex-experience-surface-audit/`; CHANGELOG updated for all user-visible changes._

## Tasks Dependency Diagram

```mermaid
flowchart TD
    P0A[P0-A CI wiring] --> P0H[P0-H phase gate]
    P0B[P0-B provenance morphs] --> P0H
    P0C[P0-C gaze config] --> P0H
    P0D[P0-D landing perf] --> P0H
    P0E[P0-E telemetry] --> P0H
    P0F[P0-F viseme interim] --> P0H
    P0G[P0-G docs roadmap] --> P0H
    P0H --> P1A[P1-A lab resilience]
    P0H --> P1B[P1-B draw calls zone loader]
    P0H --> P1C[P1-C lab tests]
    P0H --> P1D[P1-D clips contracts]
    P0B --> P1D
    P1A --> P1E[P1-E phase gate]
    P1B --> P1E
    P1C --> P1E
    P1D --> P1E
    P1E --> P2A[P2-A IA consolidation]
    P1E --> P2B[P2-B camera motion]
    P1E --> P2C[P2-C voice contract]
    P1D --> P2B
    P2A --> P2D[P2-D phase gate]
    P2B --> P2D
    P2C --> P2D
    P0G --> P3A[P3-A gated evals]
    P1B --> P3B[P3-B perf verify]
    P2A --> P3B
    P2C --> P3B
    P3A --> P3C[P3-C release gate]
    P3B --> P3C
    P2D --> P3C
```
