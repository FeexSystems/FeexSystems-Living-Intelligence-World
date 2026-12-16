# Implementation Plan — feex-sorl-env-fit

**Status:** done
**Updated:** 2026-12-16

Ordered, executable tasks for the FEEX-SORL environment fit defect fix: every promoted env GLB (7 zone shells, 6 props, 2 corridor modules, 1 door leaf) must render inside its declared zone footprint / corridor envelope in scene coordinates, normalization is baked into GLBs by the offline authoring pipeline via a machine-readable `env-normalization-manifest.json`, and `verify-feex-sorl-env.mjs` gains a non-vacuous world-bounds gate proven against a committed known-bad fixture. One phase = one commit; every committed phase ends with its DoD verification and must stay green. **Environment-bound tasks are explicitly flagged `[ENV]`** — they require the local Blender 5.3.1 binary (`C:\Program Files\Blender Foundation\Blender 5.3\blender.exe`), donor staging under gitignored `assets/feex-sorl/env/{incoming,staging}/`, Playwright browser binaries, and/or a running dev server; CI verifies manifest/gate logic and committed GLB bounds only.

Ground rules applied throughout: the lab contract is read-only (30×30 m footprint, 5.5 m ceiling, seven canonical `LabZoneId`s, actor staging `(0,0,-6.8)`, Blender `(x,y,z)` → glTF `(x,z,-y)`); no runtime scale field is added to `LabEnvAssetFile` — normalization is baked into GLB bytes; no silent constraint relaxation — unresolved fit conflicts escalate to the spec owner (Req 9.5); every excluded asset is recorded in the normalization manifest with `reason` + `evidence` and removed atomically (registry + public GLB + `LAB_ASSET_SHA256` + `LAB_ASSET_PROVENANCE` in one commit); while any manifest entry is `status:"pending"` the bounds gate emits `note: normalization dispositions pending — bounds gate dormant` and skips only pending assets so every intermediate commit stays green.

Commit map (mirrors design §Commit sequencing):

- **Commit 1 (Phase 1):** tooling — manifest with all-`pending` dispositions, `lab-keepouts.mjs`, pipeline normalization/crop stage, corridor solver v2, dormant bounds gate + known-bad self-test, review-capture script. Green with the still-bad promoted GLBs.
- **Phases 2–4: no commit** — environment-bound re-exports/re-author attempts, staging-only normalization, automated verification against candidate manifest, in-scene review capture, owner sign-off.
- **Commit 2 (Phase 5):** atomic promotion — final dispositions, candidate GLBs, `LAB_ENV_*` registries, sha256/provenance regeneration, exclusions, bounds report + rejected-candidate audit, CHANGELOG.
- **Commit 3 (Phase 6, optional):** spec/doc status sync if not folded into Commit 2.

---

## Phase 1 — Normalization contract, shared keep-out module, dormant bounds gate (tooling commit)

_Commit 1. Requirements: 5.1–5.4, 6.1–6.5, 1.1–1.4, 2.1–2.4, 3.1–3.3, 4.1–4.4, 8.3, 9.1–9.4. Files: `scripts/authoring/env-normalization-manifest.json` (+ test), `scripts/authoring/lib/lab-keepouts.mjs` (+ parity test), `scripts/authoring/extract_feex_sorl_env.py`, `scripts/authoring/export_feex_sorl_env_glb.py`, `scripts/authoring/optimize_feex_assets.mjs`, `scripts/authoring/layout_feex_sorl_corridors.mjs` (+ test), `scripts/verify-feex-sorl-env.mjs`, `scripts/verify-feex-sorl-env.knownbad.json` (new), `scripts/capture-env-fit-review.mjs` (new), `package.json`, `client/lib/lab/*` (read-only references)._

- [x] 1.1 Author `scripts/authoring/env-normalization-manifest.json` — schema + all-`pending` dispositions
  - Implement the full schema from design §New machine-readable normalization manifest: `version`, `spec`, `coordinateSpace`, `defaults.tolerances` (all values from design §Tolerance values), `defaults.pivot`, `protected` (labShell AABB, actorStaging, the two protected `sightlines` — `humanoid-anchor` `(0,1.7,3.2)→(0,1.2,-6.8)` and `overview-anchor` `(-13.5,7.2,10.5)→(0,1.2,-0.5)` — plus `walkableRectsRef`/`inspectionPadRef`), `zoneContractRef`, `corridorPolicy` (moduleAsset `env-corridor-module-sc1`, `moduleLocalBounds` `[-2.25,0,-1.2]→[2.25,3.2,1.2]`, `edgeStandoffM` 0.60, `centralGapM` 1.60, `maxSegments` 40, envelope kinds), and `assets[]`.
  - Populate one entry per of the 16 promoted assets (`env-shell-*` ×7, `env-prop-*` ×6, `env-corridor-module-sc1`/`sc2`) with `id`, `kind`, `output` (matching `env-extraction-map.json` outputs), and `status:"pending"` — pending entries require only id/kind/output per design; do NOT pre-fill final `zoneId`/`worldRegion`/`fit`/`pivot` beyond what pending schema allows.
  - Record the known measured bounds/evidence for each asset in a sibling staging note or as `evidence` on entries where the schema permits, so Phase 2 dispositions cite design §Asset disposition.
  - _Requirements: 5.1, 5.4_

- [x] 1.2 `env-normalization-manifest.test.mjs` — schema tests
  - Colocated `node --test`/vitest file mirroring `env-extraction-map.test.mjs` conventions: pending entries need only `id`/`kind`/`output`; final-status entries (`reexport`/`manifest-only`) require `status`, `output`, `worldRegion`, `pivot`, `fit`, `tolerance`-compatible fields; `exclude` entries require `reason` + `evidence.measuredLocalBounds`; every `zoneId` is a canonical `LabZoneId` (duplicate constant, no client runtime dep); manifest `output` paths agree 1:1 with `env-extraction-map.json` asset outputs.
  - _Requirements: 5.1, 5.3_

- [x] 1.3 Implement `scripts/authoring/lib/lab-keepouts.mjs` — shared scene contract + geometry predicates
  - Single module consumed by BOTH `layout_feex_sorl_corridors.mjs` and `verify-feex-sorl-env.mjs`: `zoneFootprintAABB(zoneId)`, `walkableRects()`/`inspectionPads()` (parsing `LAB_WALKABLE_RECTS`, `INSPECTION_PAD_DEPTH=2.6`, `INSPECTION_PAD_HALF_W=1.7`, `INSPECTION_PAD_ATRIUM=2.2` from `client/lib/lab/lab-navigation.ts`), `STAGING_SPHERE` `(0,0,-6.8,r=0.8)`, `SIGHTLINE_SEGMENTS` derived from `LAB_WAYPOINTS` (`lab-zone-graph.ts`: `CAM_HEIGHT=3.4`, `ZONE_CAM_DISTANCE=7.0`), `LAB_SHELL` AABB `[-15,0,-15]→[15,5.5,15]`, plus predicates `pointInAABB`, `aabbIntersectsSphere`, `aabbIntersectsSegment` (3D segment↔AABB clearance), `aabbInsideAABB`.
  - _Requirements: 1.1–1.4, 4.2–4.3_

- [x] 1.4 `lab-keepouts` parity test
  - Vitest parity test asserting the duplicated constants match the TS sources: parse `lab-zones.ts` zone footprints/centers, `lab-navigation.ts` rects/pads, `lab-zone-graph.ts` waypoints/camera constants, `SorlCameraRig.ts` anchor/inspect/follow constants; assert `zoneCenterToScene`/`zoneSizeToScene` `(x,y)→(x,−y)` mapping is reproduced.
  - _Requirements: 5.3, 6.1_

- [x] 1.5 Extend `extract_feex_sorl_env.py` — optional `cropLocal` + normalization stage
  - Add a normalization stage that reads `env-normalization-manifest.json`: optional Blender bisect `cropLocal` (before decimation) for `corridor-module-fit` entries; deterministic transform application per `fit` policy (`inscribe-uniform-xz`, `target-largest-dim`, `corridor-module-fit`) and `pivot` (`floor-center` default); write the resolved transform record (`scale`, `translate`, `crop`, `localBoundsAfter`, `manifestHash`) into `extraction-report.json` and the GLB sidecar per design §Resolved transform record.
  - Deterministic: identical inputs → identical outputs; no manual per-asset fiddling (Req 5.2).
  - _Requirements: 2.1–2.4, 3.1–3.3, 4.1, 5.2_

- [x] 1.6 Extend `export_feex_sorl_env_glb.py` — emit normalized GLBs + sidecars
  - Export staged normalized `.blend`s so GLB local bounds already equal the manifest `targetBounds`/fit policy; sidecars carry the resolved transform record + manifest hash. No code path may apply scale at runtime.
  - _Requirements: 5.2, 7.1_

- [x] 1.7 `optimize_feex_assets.mjs` — `--instance false` for env GLBs
  - Ensure env GLB optimization passes `--instance false` so `EXT_mesh_gpu_instancing` is never emitted for env assets (public `sorl-env-syd-monitors.glb`/`sorl-corridor-module-sc2.glb` currently do; `getBounds(scene)` ignores instance transforms). Add a guard/test asserting no env GLB under `public/models/feex-sorl/env/` declares `EXT_mesh_gpu_instancing`.
  - _Requirements: 6.1, 6.2_

- [x] 1.8 Rewrite `layout_feex_sorl_corridors.mjs` as constraint-solved layout v2
  - Consume `scripts/authoring/lib/lab-keepouts.mjs`; generate candidate segment placements on declared edge polylines (`zone-edge`, `atrium-ring`, `zone-return`, `portal-flank`) using the canonical module local bounds from `corridorPolicy.moduleLocalBounds`.
  - Accept a candidate only when its world AABB: stays inside lab shell + `maxEnvHeightM`; stays inside its declared corridor envelope; does not intersect other zone footprints beyond `fitEpsilonM`; does not intersect `LAB_WALKABLE_RECTS`/inspection pads inflated by `navClearanceM=0.60`; does not intersect staging sphere `(0,0,-6.8,r=0.8)`; does not intersect protected sightline segments inflated by `sightlineClearanceM=0.50`; respects `centralGapM=1.60` around each zone's atrium portal axis.
  - Emit deterministically (edge order → along-edge parameter → rotY) to `assets/feex-sorl/env/staging/corridor-runs.json` (`runs` + `rejected[]` with `{ runId, zoneId, candidate, reason }` — never silently dropped); enforce `maxSegments` 40; concrete consequence per design: 9 m zones use two flank modules with protected central gap; center zones use `zone-return`/`portal-flank` runs; gallery uses side flanks leaving `|x| < centralGap` clear.
  - Extend `layout_feex_sorl_corridors.test.mjs`: runs satisfy `LabEnvCorridorRun`, ≤40 segments, inside envelopes, clear staging/walkable/sightlines, `rejected[]` audit present with reasons, golden snapshot.
  - _Requirements: 4.1–4.4, 9.5_

- [x] 1.9 Extend `verify-feex-sorl-env.mjs` — world-bounds gate (dormant under `pending`)
  - GLB resolution: `src` → `public/models/feex-sorl/env/**.glb`; parse with `@gltf-transform/core` `NodeIO` + `ALL_EXTENSIONS` + `MeshoptDecoder`; fail on `EXT_mesh_gpu_instancing`.
  - Bounds pipeline per design §World-bounds computation: local bounds via `getBounds(scene)` vs manifest `targetBounds`/fit policy within `localBoundsToleranceM`; upgrade the placement parsers to a shared manifest parser that reads `LAB_ENV_ZONE_PLACEMENTS`/`LAB_ENV_CORRIDOR_RUNS` **with offsets and rotY** (current regex parsers only count segments); world AABB = local bounds × placement transform (zone placements via `zoneCenterToScene(zone.center)+offset`; corridor segments absolute `offset`; yaw transforms the 8 AABB corners).
  - Region checks via `lab-keepouts.mjs`: zone-footprint containment + no intersection with other zones/atrium band beyond `fitEpsilonM`; corridor envelope + nav/staging/sightline clearance; all assets `minY ≥ -floorEpsilonM`, `maxY ≤ maxEnvHeightM` and ≤5.5 shell, inside lab shell unless manifest declares an explicit outside region.
  - Non-vacuity: fail if any registered asset lacks a manifest entry, a manifest entry lacks a registered asset (except `status:"exclude"` tombstones), GLB missing/unparseable, or bounds uncomputable. Preserve all existing triangle/byte/provenance/sha256 checks unchanged.
  - Dormant window: while any entry is `status:"pending"`, emit `note: normalization dispositions pending — bounds gate dormant` and skip only pending assets; schema/sha256/provenance/budget checks still run.
  - `--candidate <manifest-path>` flag: run the bounds layer against an alternate normalization manifest (and candidate placements) so Phase 3 can verify candidate `reexport`/`exclude` dispositions non-vacuously before the atomic commit flips the committed manifest; the flag never writes to the committed manifest.
  - Violation report shape per design §Report format: `FAIL <assetId> <constraint>: measured world bounds min(...) max(...) exceed region min(...) max(...) by <tolerance> (constraint=..., assetId=...)`; write tracked `assets/feex-sorl/env/env-bounds-report.json`.
  - _Requirements: 1.1–1.4, 2.1–2.4, 3.1–3.3, 4.2–4.3, 5.3, 6.1–6.4, 6.5_

- [x] 1.10 `scripts/verify-feex-sorl-env.knownbad.json` fixture + `--self-test` extension
  - Commit a static fixture containing the 16 measured pre-fix records (bounds from design §Measured defect evidence) plus the pre-fix placements/runs — bounds injected, bad GLBs not required on disk; optional `--known-bad-dir <path>` mode for a real-parse proof against preserved pre-fix GLBs.
  - Extend `--self-test`: bounds layer must FAIL and name **all 16** violating assets: `env-shell-command-centre`, `env-shell-ai-research`, `env-shell-engineering-workshop`, `env-shell-humanoid-bay`, `env-shell-robotics-sim`, `env-shell-bio-research`, `env-shell-observation-gallery`, `env-prop-door-leaf`, `env-prop-syd-monitors`, `env-prop-hologram-table`, `env-prop-lamp-cluster`, `env-prop-equipment-rack`, `env-prop-storage-cabinet`, `env-prop-buffet-door`, `env-corridor-module-sc1`, `env-corridor-module-sc2`.
  - Also assert dormant mode: with all-pending manifest the gate passes (with note) against the current bad GLBs, and non-vacuously fails on missing GLB/manifest drift.
  - _Requirements: 6.2, 6.5_

- [x] 1.11 Implement `scripts/capture-env-fit-review.mjs` — Playwright in-scene review capture
  - New script using existing `playwright`/`@playwright/test` dev deps: open `/` (landing Scene 01 — `data-testid="humanoid-hero"` / `id="humanoid-hero"` on `client/landing/scenes/HumanoidHeroScene.tsx`, NOT `/world`), ensure the humanoid-hero scene is active (`scene-controller-item-humanoid-hero` if needed), wait for LAB dock + model-ready state.
  - Drive the real DOM LAB pills (`button` accessible names beginning `LAB <mode.label>`, mode→node via `LAB_MODE_TO_NODE`) so captures reflect the real `SorlCameraRig`/actor path — no synthetic camera.
  - Shot list: one anchor shot per `LAB_WAYPOINTS` node (`overview`, `humanoid`, seven zone ids) plus atrium-aperture shots per accepted corridor run framed from the facing zone waypoint or `LAB_ATRIUM_TRANSIT` (`position [0,4.5,6.5]`, `target [0,1.0,0]`) covering portal flanks, staging sphere, and the humanoid anchor sightline.
  - Output `artifacts/env-fit-review/<UTC-date>/` with `zone-<nodeId>.png`, `anchor-<nodeId>.png`, `atrium-<runId>-<n>.png`, and committed `REVIEW.md` checklist (per-zone footprint/floor/ceiling/atrium-bleed; per-run envelope/staging/sightline; noir palette — normalization is rigid transform only).
  - _Requirements: 8.1_

- [x] 1.12 Wire `package.json` scripts + docs touch-ups
  - Add/adjust npm scripts for the new tooling (e.g., `verify:feex-sorl:env` unchanged entry point, `author:feex-sorl-env` covering normalize stage, `review:env-fit` for the capture script); update `scripts/authoring/` README or spec docs only if conventions require — no CHANGELOG yet (no user-visible change lands until promotion).
  - _Requirements: 5.1, 6.1_

- [x] 1.13 Phase 1 verification — commit 1
  - `node --test scripts/authoring/env-normalization-manifest.test.mjs` + `node --test scripts/authoring/layout_feex_sorl_corridors.test.mjs` green; `npx vitest run` on parity/LabEnvAssets tests green; `node scripts/verify-feex-sorl-env.mjs --self-test` green (known-bad fixture fails naming all 16); `npm run verify:feex-sorl` green with dormant note; `npm run typecheck`, `npm run build`, `npm run lint` clean; `git status` confirms no `public/models/feex-sorl/env/` or `lab-manifest.ts` registry changes.
  - This commit MUST stay green: bounds gate dormant, all existing GLBs untouched.
  - Commit: `feat(authoring): add env normalization manifest, keep-out contract, and dormant world-bounds gate`

---

## Phase 2 — Environment-bound re-exports and re-author attempts (staging only, NO commit)

_Requirements: 2.1–2.4, 3.1–3.3, 4.1–4.4, 7.1–7.3, 9.5. All tasks `[ENV]` — require pinned Blender 5.3.1 + staged donors + gltf-transform toolchain. Output stays in `assets/feex-sorl/env/staging/` and the working tree; nothing is registered or committed._

Note on `pending` dispositions: `pending` manifest entries may carry **provisional** `fit`/`targetBounds`/`worldRegion` fields consumed by the extraction/normalization pipeline during re-export — the committed manifest stays `status:"pending"` until Commit 2, but the candidate manifest copy (authored at Phase-2 start, checkpointed in task 2.8) carries the full provisional fields so the pipeline and `--candidate` gate verification have concrete targets. Final `status` flips only in the promotion commit.

- [x] 2.1 `[ENV]` Re-export retained zone shells via `inscribe-uniform-xz`
  - Run `extract_feex_sorl_env.py` → `export_feex_sorl_env_glb.py` → `optimize_feex_assets.mjs --instance false` for `env-shell-command-centre`, `env-shell-engineering-workshop`, `env-shell-humanoid-bay` (review-risk: coverage ≈0.59 near the 0.55 floor), `env-shell-robotics-sim` per manifest fit policies; confirm local bounds match `targetBounds` within `localBoundsToleranceM` and record resolved transforms in `extraction-report.json`.
  - _Requirements: 2.1–2.4, 5.2_

- [x] 2.2 `[ENV]` Re-author attempt — `env-shell-ai-research` (else exclude)
  - One bounded donor-region carve per design §Asset disposition; promote only if inscribe coverage ≥ `zoneShellCoverageMin` 0.55 without unacceptable anisotropy (prior: slice, coverage ≈0.32, anisotropy ≈3.15); otherwise record `status:"exclude"` + `reason`/`evidence` in the candidate manifest copy — no constraint relaxation.
  - _Requirements: 2.3, 9.5_

- [x] 2.3 `[ENV]` Re-author attempt — `env-shell-observation-gallery` (else exclude)
  - One bounded wider-band carve; promote only if the 25.5×2.7 gallery target is reachable without ≈3.9× anisotropy; otherwise `exclude` (v1 `sorl-observation-deck` remains). `env-shell-bio-research` is excluded outright (sliver, coverage ≈0.10) — record tombstone evidence only.
  - _Requirements: 2.3, 9.5_

- [x] 2.4 `[ENV]` Re-export props via `target-largest-dim` + floor pivot
  - `env-prop-hologram-table` (2.4 m), `env-prop-lamp-cluster` (1.6 m), `env-prop-equipment-rack` (2.2 m), `env-prop-storage-cabinet` (2.0 m), `env-prop-buffet-door` (2.2 m), `env-prop-door-leaf` (floor pivot; destined for `LAB_ENV_ZONE_PLACEMENTS` portal offsets, NOT corridor runs); verify largest world dimension within `propLargestDimToleranceM` 0.02 and bounds inside owning zone + `fitEpsilonM`.
  - _Requirements: 3.1–3.3, 4.1_

- [x] 2.5 `[ENV]` Re-author-or-exclude — `env-prop-syd-monitors`
  - Attempt re-author from the `SYD Mon2` donor selection; promote only if the result yields height ≥1.2 m and depth ≥0.15 m at target size (current asset is a 35 m flat cladding slice, 0.06 m thick); otherwise `exclude` with measured evidence — manifest must allow exclusion without failing the spec.
  - _Requirements: 3.1–3.3, 9.5_

- [x] 2.6 `[ENV]` Corridor module re-author feasibility + sc1 crop/re-export
  - Test whether the sc1 donor produces a clean ≈4.5 m end-cap bay crop for canonical `4.5 × 3.2 × 2.4 m` floor-center-pivot module (`moduleLocalBounds`); if crop fails, attempt sc2 re-author or exclude the module — never relax constraints (design open risk: dimensions asserted, not proven). `env-corridor-module-sc2` is excluded outright as unused alternate (cannot fit corridor envelope without equivalent re-author).
  - _Requirements: 4.1–4.4, 9.5_

- [x] 2.7 `[ENV]` Run corridor layout solver v2 → staging `corridor-runs.json`
  - Execute `layout_feex_sorl_corridors.mjs` against final candidate module bounds; confirm `runs` accepted and every rejected candidate carries a reason; if no layout satisfies constraints, shorten/re-aim runs or re-author the module — escalate to spec owner if unresolved.
  - _Requirements: 4.1–4.4, 9.5_

- [x] 2.8 Phase 2 checkpoint (no commit)
  - Author the **candidate** manifest copy at Phase-2 start (per the Phase 2 note: `pending` entries may carry provisional `fit`/`targetBounds`/`worldRegion` fields the pipeline consumes during re-export). At checkpoint, confirm every disposition is decided (`reexport`/`exclude`/`manifest-only`) in that candidate copy used for local verification only; the committed manifest stays all-`pending` until Commit 2. Record per-asset disposition + measured evidence for the promotion commit message.
  - _Requirements: 5.4, 7.2, 8.3_

---

## Phase 3 — Candidate normalization, staging, and automated verification (no commit)

_Requirements: 5.2–5.4, 6.1–6.5, 7.1–7.3, 8.1–8.3. Working-tree only: candidate GLBs staged/optimized, candidate manifest + candidate placements used to prove the gate non-vacuously BEFORE the atomic commit. `assets/feex-sorl/env/env-bounds-report.json` produced here is **tracked evidence** — it is generated during candidate verification and lands in the promotion commit (Commit 2), not before._

- [x] 3.1 `[ENV]` Full candidate pipeline run (P3a)
  - For every `reexport`/`manifest-only` disposition: `extract_feex_sorl_env.py` (with `cropLocal` where declared) → `export_feex_sorl_env_glb.py` → `optimize_feex_assets.mjs --compress meshopt --texture-compress webp --instance false` → `env-glb-budget.mjs` promote-within-budget; over-budget assets stay in staging with failure recorded. Produce `extraction-report.json` with resolved transform records + `manifestHash` per asset.
  - _Requirements: 5.2, 6.1–6.2, 7.1_

- [x] 3.2 Verify candidate set non-vacuously against the candidate manifest
  - Run `node scripts/verify-feex-sorl-env.mjs --candidate <candidate-manifest>` (flag added in task 1.9) against the candidate manifest + candidate `LAB_ENV_*` placements: every registered candidate asset measured, local bounds vs manifest, world bounds vs zone/corridor/shell/vertical/sightline/nav constraints, sha256/provenance/budget checks; confirm zero violations or iterate manifest/pipeline/placement — no commit while failing.
  - _Requirements: 1.2, 5.3, 6.1–6.4_

- [x] 3.3 Stage promotion payload inventory
  - Inventory exact file set for Commit 2: candidate GLB bytes under `public/models/feex-sorl/env/`, registry diffs for `LAB_ENV_ASSETS`/`LAB_ENV_ZONE_PLACEMENTS`/`LAB_ENV_CORRIDOR_RUNS`, regenerated `LAB_ASSET_SHA256` + `LAB_ASSET_PROVENANCE` entries, deletions for excluded assets' public GLBs, final `env-normalization-manifest.json` dispositions, `env-bounds-report.json`, corridor `rejected` audit copy.
  - _Requirements: 7.1–7.3, 8.3_

---

## Phase 4 — In-scene visual review gate (no commit)

_Requirements: 8.1–8.3, 7.3. Environment-bound `[ENV]` (Playwright browsers + dev server); owner sign-off required before Commit 2._

- [x] 4.1 `[ENV]` Run `scripts/capture-env-fit-review.mjs` → `artifacts/env-fit-review/<UTC-date>/`
  - Only after Phase 3 automated gates are green; capture all waypoint anchors + atrium-aperture corridor shots + `REVIEW.md` checklist; if browser binaries/dev server unavailable, record an explicit environment-bound caveat in the promotion commit.
  - _Requirements: 8.1_

- [x] 4.2 Owner in-scene review + iterate loop
  - Review artifact against zone-fit intent + noir palette; any fit/occlusion/sightline/palette defect → correct asset/placement in Phase 2/3, re-run automated gates, re-capture (Req 8.2). Humanoid-bay borderline coverage (≈0.59) may honestly resolve to exclusion — do not relax tolerances.
  - _Requirements: 8.2, 2.3, 9.5_

- [x] 4.3 ⛔ STOP GATE — owner review verdict required before any promotion work
  - **STOP.** Do NOT begin Phase 5 promotion work (no manifest disposition flips, no `lab-manifest.ts` registry edits, no `public/models/feex-sorl/env/` byte changes, no sha256/provenance regeneration) until the owner review verdict on the `artifacts/env-fit-review/<UTC-date>/` artifact is recorded in this tasks.md (pass/fail + per-zone/per-run verdicts + any iterate decisions). Promotion commit (Commit 2) is forbidden until approval is recorded — mirrors the archive spec's promote-after-review STOP gate.
  - Record gate outcome here: `Gate outcome (YYYY-MM-DD): PASS|FAIL — ...` including environment-bound caveats if captures were unavailable.
  - Gate outcome (2026-12-16): PASS — owner approved the `artifacts/env-fit-review/2026-12-16/` in-scene review captures and authorized promotion (Commit 2).
  - _Requirements: 8.1–8.3, 7.3_

- [x] 4.4 Record `visualReviewAt` eligibility
  - Only after owner pass: provenance `visualReviewAt` may be set to approval date in Commit 2 (Req 7.3); `license`/`terms` remain unchanged and non-null; `retargetScript` gains normalization manifest/pipeline names.
  - _Requirements: 7.2–7.3_

---

## Phase 5 — Atomic promotion commit (Commit 2 — MUST stay green)

_Requirements: 1.1–1.4, 5.3–5.4, 6.1–6.5, 7.1–7.3, 8.3, 9.1–9.5. ONE commit containing every registry/GLB/manifest/provenance change; the bounds gate becomes fully active in this commit._

- [x] 5.1 Flip `env-normalization-manifest.json` dispositions to final
  - `reexport` entries gain `zoneId`/`worldRegion`/`pivot`/`fit`/`targetBounds`/tolerances; `exclude` entries carry `reason` + `evidence` (`env-shell-bio-research`, `env-corridor-module-sc2`, plus any failed re-author attempts: `env-shell-ai-research`, `env-shell-observation-gallery`, `env-prop-syd-monitors` if excluded); manifest and registry updated in the same change so they never drift (Req 5.4).
  - _Requirements: 5.1, 5.4, 9.5_

- [x] 5.2 Promote candidate GLBs + update `lab-manifest.ts` atomically
  - Copy approved GLB bytes to `public/models/feex-sorl/env/`; delete excluded assets' public GLBs; update `LAB_ENV_ASSETS`, `LAB_ENV_ZONE_PLACEMENTS` (incl. `env-prop-door-leaf` portal placements), `LAB_ENV_CORRIDOR_RUNS` (only corridor-module segments from constraint-solved `corridor-runs.json`); `LabEnvAssetFile` unchanged — no scale field (Req 9.4).
  - _Requirements: 1.1–1.4, 3.2, 4.1–4.4, 8.3, 9.1–9.4_

- [x] 5.3 Regenerate `LAB_ASSET_SHA256` + `LAB_ASSET_PROVENANCE`
  - New sha256 digests for every re-exported GLB in the same commit; provenance entries updated for new export pipeline + `visualReviewAt` = approval date; excluded assets' sha256/provenance entries removed; `license`/`terms` non-null and unchanged.
  - _Requirements: 7.1–7.3_

- [x] 5.4 Conditional: regenerate mined inventory / world-model asset docs
  - IF the promoted env GLB set changes (any GLB bytes replaced, added, or excluded vs the pre-fix set — which it does by construction), regenerate `docs/assets/feex-sorl/mined-inventory.json` (and any sibling world-model asset inventory docs) in the same commit so the evidence inventory reflects the normalized asset set, matching the archive spec's regeneration convention.
  - _Requirements: 7.1–7.3, 8.3_

- [x] 5.5 Land verification evidence + CHANGELOG
  - Commit `assets/feex-sorl/env/env-bounds-report.json` (now fully active, zero violations — tracked evidence produced in Phase 3) and the corridor `rejected`-candidate audit; update `CHANGELOG.md` for the user-visible fix; sync spec `tasks.md`/docs.
  - _Requirements: 6.3, 6.5, 8.3_

- [x] 5.6 Phase 5 verification — commit 2
  - `node scripts/verify-feex-sorl-env.mjs` green NON-vacuously (no pending entries; every registered asset measured); `--self-test` still fails correctly on known-bad fixture; `npm run verify:feex-sorl` + `release-gate.mjs` green; `npx vitest run` targeted env tests green; `npm run typecheck`, `npm run build`, `npm run lint` clean. Rollback = revert this single commit; v1 props and procedural shell untouched.
  - _Requirements: 6.1–6.5, 7.1, 8.3, 9.1–9.4_

---

## Phase 6 — Post-promotion DoD sweep and spec close-out

_Requirements: all. Optional Commit 3 (docs-only) if spec status sync was not folded into Commit 2._

- [x] 6.1 Full Definition-of-Done sweep
  - `npm run typecheck` clean; `npm test` (full Vitest) green; `npm run build` clean; `npm run lint` no new errors; `npm run verify:feex-sorl` (incl. env bounds gate) green; `release-gate.mjs` green; separate verified vs environment-bound outcomes in the final report.
  - _Requirements: 6.1–6.5, 9.5_

- [x] 6.2 Non-goal regression assertions
  - Confirm via grep/tests: zone IDs, 30×30 m footprint, 5.5 m ceiling, central atrium, all 13 v1 `LAB_ASSET_FILES` entries byte-identical; `LabEnvironment` procedural shell unmodified; `LabEnvAssetFile` has no scale field; no `.blend`/Blender runtime dependency in client; corridor runs contain only `corridor-module` assets.
  - _Requirements: 9.1–9.4_

- [x] 6.3 Spec status sync
  - Update `requirements.md`/`design.md`/`tasks.md` Status/Updated fields and per-task outcomes; record gate outcomes and environment-bound caveats (Blender re-exports, corridor crop feasibility, in-scene captures) honestly in this file.
  - _Requirements: 8.2, 9.5_

---

## Tasks Dependency Diagram

```mermaid
flowchart TD
    T11["1.1 normalization manifest (all pending)"]
    T12["1.2 manifest schema tests"]
    T13["1.3 lab-keepouts.mjs"]
    T14["1.4 keepout parity test"]
    T15["1.5 extract crop+normalize stage"]
    T16["1.6 export normalized GLBs"]
    T17["1.7 optimize --instance false"]
    T18["1.8 corridor solver v2 + rejected audit"]
    T19["1.9 bounds gate (dormant)"]
    T110["1.10 knownbad fixture + self-test"]
    T111["1.11 capture-env-fit-review.mjs"]
    T112["1.12 package.json wiring"]
    T113["1.13 Phase 1 verification → Commit 1"]

    T21["2.1 [ENV] re-export zone shells"]
    T22["2.2 [ENV] ai-research re-author attempt"]
    T23["2.3 [ENV] observation-gallery re-author; bio exclude"]
    T24["2.4 [ENV] re-export props + door leaf"]
    T25["2.5 [ENV] syd-monitors re-author-or-exclude"]
    T26["2.6 [ENV] corridor sc1 crop feasibility; sc2 exclude"]
    T27["2.7 [ENV] corridor solver run → staging runs"]
    T28["2.8 disposition checkpoint (candidate manifest)"]

    T31["3.1 [ENV] full candidate pipeline (P3a)"]
    T32["3.2 non-vacuous verify vs candidate manifest"]
    T33["3.3 promotion payload inventory"]

    T41["4.1 [ENV] capture in-scene review artifact"]
    T42["4.2 owner review + iterate loop"]
    T43["4.3 STOP GATE — owner verdict before promotion"]
    T44["4.4 visualReviewAt eligibility"]

    T51["5.1 final manifest dispositions"]
    T52["5.2 GLBs + LAB_ENV_* atomic update"]
    T53["5.3 sha256 + provenance regen"]
    T54["5.4 conditional mined-inventory regen"]
    T55["5.5 bounds report + CHANGELOG"]
    T56["5.6 Phase 5 verification → Commit 2 (green)"]

    T61["6.1 full DoD sweep"]
    T62["6.2 non-goal regression assertions"]
    T63["6.3 spec status sync"]

    T11 --> T12
    T11 --> T15
    T11 --> T18
    T12 --> T113
    T13 --> T14
    T13 --> T18
    T13 --> T19
    T14 --> T113
    T15 --> T16
    T17 --> T31
    T18 --> T27
    T19 --> T32
    T19 --> T110
    T110 --> T113
    T111 --> T41
    T112 --> T113
    T15 --> T113
    T16 --> T113
    T18 --> T113
    T113 --> T21
    T113 --> T22
    T113 --> T23
    T113 --> T24
    T113 --> T25
    T113 --> T26
    T26 --> T27
    T21 --> T31
    T22 --> T28
    T23 --> T28
    T24 --> T31
    T25 --> T28
    T26 --> T28
    T27 --> T28
    T28 --> T31
    T31 --> T32
    T32 --> T33
    T33 --> T41
    T41 --> T42
    T42 --> T43
    T43 --> T44
    T44 --> T51
    T33 --> T51
    T51 --> T52
    T52 --> T53
    T53 --> T54
    T54 --> T55
    T55 --> T56
    T56 --> T61
    T61 --> T62
    T62 --> T63

    style T21 fill:#fff9c4
    style T22 fill:#fff9c4
    style T23 fill:#fff9c4
    style T24 fill:#fff9c4
    style T25 fill:#fff9c4
    style T26 fill:#fff9c4
    style T27 fill:#fff9c4
    style T31 fill:#fff9c4
    style T41 fill:#fff9c4
    style T43 fill:#ffcdd2
    style T56 fill:#ffcdd2
```
