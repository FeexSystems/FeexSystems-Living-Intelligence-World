# Implementation Plan — feex-sorl-env-assets

**Status:** done
**Updated:** 2026-12-15

Ordered, executable tasks for extracting the five owner-supplied donor `.blend` files into a v2 FEEX-SORL environment asset library: per-zone merged GLBs, discrete prop GLBs, and one instanced corridor-module GLB, wired into `lab-manifest.ts` v2 sections and a new `LabEnvAssets` runtime path. One phase = one commit; every phase ends with its DoD verification. No `LAB_ENV_ASSETS` population and no `public/models/feex-sorl/env/` promotion happens inside this plan — the final task is an explicit STOP gate, and promotion is a separate reviewed work order.

Ground rules applied throughout: whitelist-only extraction (beds, curtains, apartment shell, lights, cameras, armatures, UI/collection leftovers are excluded by construction, not blacklist); fail-closed on sha256/license/selector/budget mismatches; every excluded asset is recorded in `extraction-report.json` with a reason — no silent drops; `.blend` sources and intermediates live only under gitignored `assets/feex-sorl/env/{incoming,staging}/`; CI gates are node-side only (Blender runs are local, version-pinned to the 5.3.1 binary at `C:\Program Files\Blender Foundation\Blender 5.3\blender.exe`).

---

## Phase 1 — Donor staging, license compliance, and extraction-map schema

_Commit 1. Requirements: 1.1–1.3, 2.1–2.6, 8.1–8.4, 3.1–3.5 (map half). Files: `assets/feex-sorl/env/incoming/` (generated, gitignored), `.gitignore`, `scripts/authoring/env-extraction-map.json`, `scripts/authoring/env-extraction-map.test.mjs`, `scripts/authoring/extract_feex_sorl_env.py` (CLI contract stub only — see 1.4), `package.json` (author script scaffold)._

- [x] 1.1 Stage donors into `assets/feex-sorl/env/incoming/`
  - Copy the five donor `.blend` files from `C:\Users\Ramos\Downloads\` (`Space Corridor.blend`, `Space Corridor Volume 2.blend`, `SciRoom2.blend` from `Blender 2.63 Build Your Own Sci-Fi Room`, `Office Building_Lee Rosario.blend`, `sci fi room.blend` from `Sci-Fi Apartment GamerHacker Room`) plus every license document found in the source zips (`BLENDSWAP_LICENSE.txt`, `91432-LICENSE.html`, `87024-LICENSE.html`, or equivalents).
  - Write `incoming-manifest.json` with sha256 + byte size per file (mirror avatar-v2 `incoming/` manifest shape from `scripts/authoring/lib/sorl-v2-common.mjs` `loadIncomingManifest`/`assertListed` conventions); write `PROVENANCE.md` recording donor file name, license doc name, license terms summary, and extraction date per donor.
  - Verify each donor's audit ground truth exists under `.temp/sorl-assets/*-audit.json`; record audit file name per donor in `PROVENANCE.md`.
  - _Requirements: 1.1, 1.2_

- [x] 1.2 License gate decision
  - For each donor, confirm a license document is present and permits redistribution of derived GLBs; encode the verdict as a `licenseId` → `{ doc, terms, permitted: true }` record inside `env-extraction-map.json` (or a sibling `env-licenses.json` if the map stays pure-geometry — implementer's choice, must be machine-readable).
  - IF any donor lacks a license doc or terms do not permit redistribution → mark that donor `"permitted": false`, ensure no extraction-map entry references it, and record the exclusion in `PROVENANCE.md` + the phase commit message (Req 1.2 fail-closed).
  - _Requirements: 1.1, 1.2_

- [x] 1.3 `.gitignore` for env staging
  - Add ignore rules for `assets/feex-sorl/env/incoming/` and `assets/feex-sorl/env/staging/` mirroring avatar-v2 `.gitignore` lines ~167–178 (keep `incoming/` evidence untracked; GLBs under `public/models/` remain committed per repo convention).
  - _Requirements: 8.2_

- [x] 1.4 Author `scripts/authoring/env-extraction-map.json` — full whitelist schema
  - Schema (single source of truth for extraction): top-level `version`, `licenses` (from 1.2), `assets[]` where each asset = `{ id ("env-*"), kind: "zone-shell"|"prop"|"corridor-module", zoneId?, donor, selectors: { objects: [...], collections: [...] }, vertexBudget, maxTriangles, maxBytes, materialPolicy: "baked-palette"|"runtime-prop"|"palette-fit-only", texturePolicy: "none"|"palette-fit-only", targetSize?, output }`.
  - Populate ALL first-pass entries from design §Extraction lists: corridor module + portals (sc1 primary, sc2 secondary door leaf), command-centre/ai-research/humanoid-bay/engineering-workshop/bio-research/robotics-sim/observation-gallery zone-shell and prop candidates, global exclusions encoded as `exclude` selectors (beds `FlexformFeelGoodBed*`, curtains, apartment shell, LIGHT/CAMERA/EMPTY/armatures, `Bandy_TeleRead_*` quads) plus a `types` filter (`MESH` only).
  - Mark every "candidate — visual review" pick with `"reviewStatus": "pending"` so Phase 6 can gate promotion per-asset.
  - _Requirements: 2.1–2.6, 3.1_

- [x] 1.5 Schema + license-resolution tests `scripts/authoring/env-extraction-map.test.mjs`
  - Node test (mirrors `sorl-v2-common.test.mjs` conventions): every asset has donor, ≥1 selector, budgets, `materialPolicy`, `texturePolicy`, `licenseId`; every `licenseId` resolves to a `permitted: true` license record; every `zoneId` is a member of the seven canonical `LabZoneId`s (import from `client/lib/lab/lab-zones.ts` types via a duplicated constant or type-only check — no client runtime dep); `kind`/`materialPolicy` consistency rules (zone-shell/corridor-module ⇒ `baked-palette`, prop ⇒ `runtime-prop`); no selector string may match the global-exclusion patterns.
  - _Requirements: 1.1, 1.3, 2.5_

- [x] 1.6 Blender binary preflight contract
  - Add `author:feex-sorl-env` scaffold script in `package.json` that invokes the pinned binary `C:\Program Files\Blender Foundation\Blender 5.3\blender.exe -b --version` first and fails with a clear error naming the expected path when absent/wrong version (no system-Blender fallback — Req 8.2 reproducibility). Script body lands fully in Phase 2; this commit ships only the preflight helper (e.g., `scripts/authoring/blender-preflight.mjs`) + its test asserting version-string parsing.
  - _Requirements: 3.1, 8.2_

- [x] 1.7 Phase verification — commit 1
  - `node --test scripts/authoring/env-extraction-map.test.mjs` green; `npm run typecheck` clean; `npm run lint` no new errors; `git status` confirms `incoming/`/`staging/` untracked.
  - Commit: `feat(authoring): stage feex-sorl env donors and author extraction map`

---

## Phase 2 — Blender headless extraction pipeline

_Commit 2. Requirements: 3.1–3.5, 1.2 (enforcement), 2.1–2.5, 6.2. Files: `scripts/authoring/extract_feex_sorl_env.py`, `scripts/authoring/env-extraction-map.json` (tuning only), `assets/feex-sorl/env/staging/` (generated), `extraction-report.json` (generated)._

- [x] 2.1 Implement `scripts/authoring/extract_feex_sorl_env.py` — whitelist extraction
  - CLI: `blender -b <donor.blend> --python extract_feex_sorl_env.py -- --map env-extraction-map.json --out assets/feex-sorl/env/staging/<asset-id>/`.
  - For each map asset targeting the loaded donor: resolve `selectors.objects`/`selectors.collections` (recursive collection hierarchy walk for nested collections like gamer `Group.*`); hard-fail the asset with the named selector when a selector resolves 0 objects (design Error Handling); duplicate/link only resolved objects into a fresh extraction scene — never delete from source.
  - Enforce `types: ["MESH"]` + global exclusions as a second filter layer (belt-and-suspenders on top of whitelist).
  - _Requirements: 2.1–2.5, 3.1_

- [x] 2.2 Normalization stage (meters + origins)
  - Apply unit→meter normalization per donor audit (2.63/2.78/2.79/2.92 files may carry non-meter `unit_settings`); normalize each object's transform so placements are expressible in scene coordinates consistent with `zoneCenterToScene`/`zoneSizeToScene` (`(x,y) → (x,−y)`); write per-asset staged `.blend`.
  - _Requirements: 3.2_

- [x] 2.3 Decimation to declared budgets
  - Apply collapse-decimate (planar ratio for `denseFloorPanel*` ≈0.10 per design §Decimation; per-mesh ratios declared in the map) targeting ≤95% of `vertexBudget`; meshes still over budget → excluded from the staged file and recorded `{ mesh, reason: "over-budget", vertsBefore, vertsAfter }` in `extraction-report.json` (Req 6.2 — never ship over budget).
  - _Requirements: 3.3, 6.2_

- [x] 2.4 Material normalization (baked palette)
  - For `baked-palette` assets remap every source material to the five named slots `M_SORL_Panel`/`M_SORL_Titanium`/`M_SORL_Alu`/`M_SORL_Glass`/`M_SORL_Emit` with the design §Materials hex values; strip all source textures for `texturePolicy: "none"`; retain packed textures only for `palette-fit-only` props already inside the noir ramp.
  - For `runtime-prop` assets keep source materials untouched (runtime `M_SORL_Prop` injection handles tint).
  - Explicitly drop `PBR GOLD`/`_DarkGoldenrod_`/CAR-PAINT materials and any gold/brass/amber/neon-slot source (Req 3.4 + non-goal).
  - _Requirements: 3.4_

- [x] 2.5 `extraction-report.json` emission
  - Machine-readable report per run: `{ assetId, donor, donorSha256, objectsResolved, objectsExported, excluded[], meshes: [{ name, verts, tris, materials[], licenseId }], status }`; schema stable enough for Phase 3 export + Phase 5 verifier consumption.
  - _Requirements: 3.5, 1.1_

- [x] 2.6 Run extraction locally + verify report
  - Execute `author:feex-sorl-env` (Blender preflight → per-donor `blender -b` runs) against staged `incoming/`; diff `extraction-report.json` object counts/dimensions against `.temp/sorl-assets/*-audit.json` expectations; confirm every `reviewStatus: "pending"` and exclusion is honestly recorded. This is a code-authoring verification run (automated), not a user-testing task.
  - _Requirements: 3.1–3.5, 2.6_

- [x] 2.7 Phase verification — commit 2
  - `python -m py_compile`/Blender `--python-expr` syntax check of the script; extraction report green locally; `npm run typecheck` clean; staged outputs remain gitignored.
  - Commit: `feat(authoring): add blender headless feex-sorl env extraction pipeline`

---

## Phase 3 — GLB export, meshopt optimization, and GLB validation

_Commit 3. Requirements: 4.1–4.3, 3.4, 6.1–6.3. Files: `scripts/authoring/export_feex_sorl_env_glb.py`, `scripts/authoring/optimize_feex_assets.mjs` (meshopt flag), `public/models/feex-sorl/env/` (generated GLBs — staged here but manifest-unregistered), `assets/feex-sorl/env/staging/*.manifest.json` sidecars._

- [x] 3.1 Implement `scripts/authoring/export_feex_sorl_env_glb.py`
  - Read staged `.blend`s from Phase 2; merge per-zone meshes into one GLB per `zone-shell` asset (nodes named `zone/<part>` for inspector provenance); export each `prop` and the single `corridor-module` GLB separately; write `<asset>.manifest.json` sidecars carrying donor, licenseId, vertex/tri counts, material slots, and `extraction-report.json` linkage (provenance pattern from `export_feex_sorl_glb.py`).
  - _Requirements: 4.1, 3.5_

- [x] 3.2 Extend `optimize_feex_assets.mjs` with `--compress meshopt`
  - Add a meshopt compression option per manifest entry (zone-loader path decodes meshopt via `MeshoptDecoder`); v1 draco path unchanged; env entries pass `--compress meshopt --texture-compress webp`.
  - _Requirements: 4.2_

- [x] 3.3 Run export → optimize → validate loop locally
  - Execute export script, run `optimize_feex_assets.mjs` meshopt+webp pass, then `validate_feex_sorl_glbs.mjs` on every emitted GLB under `public/models/feex-sorl/env/` (parseability, mesh/material bounds, texture budget: ≤2048 px, KTX2/WebP only, GPU ≤32 MB).
  - Record per-asset byte/triangle totals against design budgets (zone-shell ≤2 MB/120k tris; corridor ≤350 KB/8k tris; prop ≤600 KB/20k tris; total env ≤10 MB) in a local `env-budget-report.json`; over-budget assets are NOT copied to `public/` — they stay in staging with the failure recorded (Req 6.1–6.2).
  - _Requirements: 4.1–4.3, 6.1–6.3_

- [x] 3.4 Phase verification — commit 3
  - `node scripts/authoring/optimize_feex_assets.mjs` meshopt path unit-testable/covered by existing gltf-transform conventions; `validate_feex_sorl_glbs.mjs` green on all env GLBs; `npm run typecheck`, `npm run lint` clean; no manifest edits yet.
  - Commit: `feat(authoring): export and optimize feex-sorl env GLBs (meshopt)`

---

## Phase 4 — Corridor layout helper, manifest v2 types, and LabEnvAssets runtime

_Commit 4. Requirements: 5.1–5.4, 2.1 (corridor placement data), 6.4, 8.1–8.4. Files: `scripts/authoring/layout_feex_sorl_corridors.mjs` (+ test), `client/lib/lab/lab-manifest.ts` (types + EMPTY v2 exports only — no asset registration), `client/components/sovereign/lab/LabEnvAssets.tsx` (+ colocated test), `zone-asset-loader` map extension if needed._

- [x] 4.1 Implement `scripts/authoring/layout_feex_sorl_corridors.mjs`
  - Deterministic helper emitting `LAB_ENV_CORRIDOR_RUNS`-shaped JSON: ~4–5 m corridor-module segments along each zone's atrium-facing edge + airlock/door portal placements, plus a short atrium-ring run linking adjacent portals; all offsets in absolute scene coordinates via `zoneCenterToScene`/`zoneSizeToScene` conventions; ≤40 total instances enforced.
  - Colocated test: output satisfies `LabEnvCorridorRun` shape, all `zoneId`s canonical, segment count ≤ budget, offsets within the 30×30 m shell bounds; golden-file or snapshot the generated runs for review.
  - Output is reviewable data written to a generated artifact (e.g., `assets/feex-sorl/env/staging/corridor-runs.json`) — manifest registration deferred to Phase 6 promotion.
  - _Requirements: 2.1, 5.1, 8.1_

- [x] 4.2 `lab-manifest.ts` v2 sections (types + empty registries)
  - Add `LabEnvAssetFile`, `LabEnvPlacement`, `LabEnvCorridorRun` interfaces and `LAB_ENV_ASSETS`/`LAB_ENV_ZONE_PLACEMENTS`/`LAB_ENV_CORRIDOR_RUNS` exports exactly per design §Registry — all EMPTY at this commit (population is post-review promotion); extend `LabAssetProvenance` usage notes only if needed (no v1 entry modified).
  - _Requirements: 5.1, 8.3_

- [x] 4.3 Implement `client/components/sovereign/lab/LabEnvAssets.tsx`
  - Renders `LAB_ENV_ZONE_PLACEMENTS` zone-shell GLBs (one instance per zone, anchored at zone centre via `zoneCenterToScene`) and `LAB_ENV_CORRIDOR_RUNS[].segments` corridor instances (instanced/shared geometry), through the same GLTFLoader + MeshoptDecoder path and `LabPropErrorBoundary`/`LabPropUnavailable` labeled-fallback convention as `LabZoneProps.tsx`; zone-streaming via `LAB_ZONE_LOADER=1` `zone-asset-loader` extended to env asset URLs.
  - Missing/404/corrupt GLB → labeled procedural fallback, no crash, no unrelated-geometry substitution (Req 5.3); canvas `dpr={[1, 2]}` clamp preserved; no `.blend` or Blender runtime referenced (Req 5.4, 8.2).
  - _Requirements: 5.2–5.4, 6.4_

- [x] 4.4 Colocated `LabEnvAssets.test.tsx`
  - Vitest + MSW/R3F test mirroring existing lab component tests: renders placements when GLBs resolve; missing GLB → `LabPropUnavailable` fallback rendered, no throw; corridor runs instance N segments; `dpr` prop clamp asserted.
  - _Requirements: 5.3, 5.4, 7.1_

- [x] 4.5 Non-goal regression assertions
  - Confirm via existing verifiers + a targeted grep/test that: zone IDs, 30×30 m footprint, 5.5 m ceiling, central atrium, and all 13 v1 `LAB_ASSET_FILES` entries are byte-identical/untouched; `LabEnvironment` procedural shell unmodified (additive corridors only).
  - _Requirements: 8.1–8.4_

- [x] 4.6 Phase verification — commit 4
  - `npx vitest run client/components/sovereign/lab/LabEnvAssets.test.tsx scripts/authoring/` green; `npm run typecheck`, `npm run build`, `npm run lint` clean; `npm run verify:feex-sorl` (v1 chain) still green with empty v2 exports.
  - Commit: `feat(lab): add feex-sorl env v2 registry types, corridor layout, and LabEnvAssets runtime`

---

## Phase 5 — `verify:feex-sorl:env` gate and release-gate wiring

_Commit 5. Requirements: 6.1–6.3, 7.1, 7.3, 1.3–1.4. Files: `scripts/verify-feex-sorl-env.mjs`, `package.json`, `scripts/release-gate.mjs`._

- [x] 5.1 Implement `scripts/verify-feex-sorl-env.mjs`
  - Node-side gate (CI-safe, no Blender): validates `env-extraction-map.json` schema/licenses; for every registered `LAB_ENV_ASSETS` entry asserts `maxTriangles`/`maxBytes` present and cross-checks against budgets from design §Performance budgets; asserts sha256 digest presence in `LAB_ASSET_SHA256`; asserts `LAB_ASSET_PROVENANCE["env-*"]` entries have ALL 7 fields with `license`/`terms` **non-null** (stricter than v1 nullable contract) and `retargetScript` naming the extraction pipeline + `blenderVersion: "5.3.1"`; re-runs `validate_feex_sorl_glbs.mjs` on env GLBs; enforces new invariants: total env payload ≤10 MB, v2 env-payload triangles ≤600,000 (amended — v1 props alone ~1.14M tris, see design.md budget table), per-zone added draw calls ≤30 (from GLB node/material counts), texture ≤32 MB GPU / 2048 px.
  - Consumes `extraction-report.json` + `corridor-runs.json` artifacts when present; fails with asset id + gate name on any violation (Req 7.3 reporting shape).
  - _Requirements: 6.1–6.3, 7.1, 1.3, 1.4_

- [x] 5.2 Wire into `package.json` and `release-gate.mjs`
  - Add `"verify:feex-sorl:env": "node scripts/verify-feex-sorl-env.mjs"` and insert it into the `verify:feex-sorl` chain (after provenance, before/with invariants step per existing chain order); add env budget/triangle invariants to `scripts/release-gate.mjs`.
  - _Requirements: 6.3, 7.1_

- [x] 5.3 Full verify chain sweep (pre-registration state)
  - Run `npm run verify:feex-sorl` end-to-end green with empty `LAB_ENV_*` exports (gate must pass vacuously pre-promotion and non-vacuously post-promotion — assert both modes in the verifier's own test or a `--self-test` flag).
  - _Requirements: 7.1, 7.3_

- [x] 5.4 Phase verification — commit 5
  - `npm run verify:feex-sorl` + `release-gate.mjs` green; `npx vitest run` targeted env tests green; `npm run typecheck`, `npm run build`, `npm run lint` clean.
  - Commit: `feat(verify): add feex-sorl env budget/provenance gate and release-gate invariants`

---

## Phase 6 — Review artifact, automated sweep, and STOP gate before promotion

_No commit for review/promotion; registration is a separate reviewed work order._

- [x] 6.1 Produce visual-review artifact
  - Render/capture per-zone review frames covering every zone-shell, prop candidate, and corridor run (dev-server or headless render tooling — automated capture only, no user-testing task); store screenshots + a noir-palette checklist (graphite `#3a3a38` / titanium `#6a6a68` / aluminium `#9a9a96` / smoked glass / neutral-white; NO gold, brass, amber, neon) under the spec dir (e.g., `.claude/specs/feex-sorl-env-assets/review/`).
  - Produce a per-asset verdict table mapping each `reviewStatus: "pending"` extraction-map entry to approve/reject/iterate; rejected assets stay out of the manifest and are recorded in `extraction-report.json`.
  - _Requirements: 7.2, 2.6, 3.4_

- [x] 6.2 Full DoD sweep
  - `npm run typecheck` clean; `npm test` (full Vitest) green; `npm run build` clean; `npm run lint` no new errors; `npm run verify:feex-sorl` (incl. `verify:feex-sorl:env`) green; `release-gate.mjs` green; CHANGELOG/docs updated for the user-visible pipeline additions.
  - _Requirements: 7.1, 7.3_

- [x] 6.3 Candidate GLBs + reports confirmed on disk
  - All `public/models/feex-sorl/env/**` GLBs present, meshopt-decodable, sha256-computable; `extraction-report.json`, `corridor-runs.json`, and `env-budget-report.json` artifacts complete and consistent with manifest budgets.
  - _Requirements: 4.1–4.3, 6.1_

- [x] 6.4 ⛔ STOP GATE — no promotion inside this spec
  - **STOP.** Do NOT populate `LAB_ENV_ASSETS`/`LAB_ENV_ZONE_PLACEMENTS`/`LAB_ENV_CORRIDOR_RUNS`, do NOT add `LAB_ASSET_SHA256`/`LAB_ASSET_PROVENANCE` entries, do NOT commit anything under `public/models/feex-sorl/env/` as registered assets. Promotion (manifest registration in ONE atomic commit + `verify:feex-sorl:env` non-vacuous pass + owner sign-off recorded as `visualReviewAt` in provenance) is a **separate reviewed work order** per Req 5.1, 7.2–7.3, and design Business Process step P. Rollback at that stage = revert the registration commit only; v1 props and procedural shell are untouched throughout.
  - Record gate outcome (pass/fail + per-asset visual-review verdicts) in this tasks.md.
  - **Gate outcome (2026-12-15): PASS — promotion withheld.** All three `LAB_ENV_*` registries remain EMPTY; no `LAB_ASSET_SHA256`/`LAB_ASSET_PROVENANCE` env entries exist; `public/models/feex-sorl/env/**` is gitignored and untracked. `verify:feex-sorl:env` passes vacuously (self-test proves the non-vacuous path). Per-asset visual verdicts are pending owner review of `review/env-assets-grid.png` + `review/REVIEW.md` — every extraction-map entry remains `reviewStatus: "pending"`. Promotion is task 6.5, a separate reviewed work order.
  - _Requirements: 5.1, 7.2, 7.3, 8.1–8.4_

- [x] 6.5 Promotion task (post-approval — leave unchecked until owner approves review artifact)
  - **Done 2026-12-15** — owner approved the review artifact; all 16 assets registered atomically (`71631c6`+ promotion commit), `verify:feex-sorl:env` non-vacuous green, sha256 30/30.
  - On owner approval: register only `reviewStatus: "approved"` assets in `LAB_ENV_ASSETS` + placements/corridor runs in `lab-manifest.ts`, add `LAB_ASSET_SHA256` digests + complete `LAB_ASSET_PROVENANCE` entries (`license`/`terms` non-null, `retargetScript`, `blenderVersion: "5.3.1"`, `visualReviewAt` = approval date) in the SAME commit; re-run `npm run verify:feex-sorl` non-vacuously green before commit.
  - _Requirements: 1.3, 1.4, 5.1, 7.2_

---

## Tasks Dependency Diagram

```mermaid
flowchart TD
    T11["1.1 stage donors + licenses"]
    T12["1.2 license gate decision"]
    T13["1.3 gitignore staging"]
    T14["1.4 env-extraction-map.json"]
    T15["1.5 map schema/license tests"]
    T16["1.6 blender preflight + author script scaffold"]
    T21["2.1 whitelist extraction"]
    T22["2.2 meters/origin normalize"]
    T23["2.3 decimation to budgets"]
    T24["2.4 palette material normalization"]
    T25["2.5 extraction-report.json"]
    T26["2.6 local extraction run"]
    T31["3.1 export_feex_sorl_env_glb.py"]
    T32["3.2 optimize --compress meshopt"]
    T33["3.3 export→optimize→validate + budget report"]
    T41["4.1 layout_feex_sorl_corridors.mjs + test"]
    T42["4.2 lab-manifest v2 types + empty exports"]
    T43["4.3 LabEnvAssets.tsx runtime"]
    T44["4.4 LabEnvAssets.test.tsx"]
    T45["4.5 non-goal regression assertions"]
    T51["5.1 verify-feex-sorl-env.mjs"]
    T52["5.2 package.json + release-gate wiring"]
    T53["5.3 verify chain sweep (vacuous+non-vacuous)"]
    T61["6.1 visual-review artifact + verdicts"]
    T62["6.2 full DoD sweep"]
    T63["6.3 candidate GLBs + reports confirmed"]
    T64["6.4 STOP GATE — no promotion"]
    T65["6.5 promotion task (post-approval, unchecked)"]

    T11 --> T12
    T11 --> T14
    T12 --> T14
    T13 --> T14
    T14 --> T15
    T16 --> T21
    T15 --> T21
    T21 --> T22
    T22 --> T23
    T23 --> T24
    T24 --> T25
    T25 --> T26
    T26 --> T31
    T31 --> T33
    T32 --> T33
    T33 --> T41
    T33 --> T43
    T42 --> T43
    T41 --> T43
    T43 --> T44
    T44 --> T45
    T45 --> T51
    T33 --> T51
    T51 --> T52
    T52 --> T53
    T53 --> T61
    T61 --> T62
    T62 --> T63
    T63 --> T64
    T64 --> T65

    style T64 fill:#ffcdd2
    style T65 fill:#fff9c4
```
