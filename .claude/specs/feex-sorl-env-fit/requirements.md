# Requirements Document — FEEX-SORL Environment Fit & Normalization

**Status:** in-progress
**Updated:** 2026-12-15

## Introduction

The `feex-sorl-env-assets` spec promoted 16 donor-extracted environment GLBs (7 zone shells, 6 discrete props, 2 corridor modules, 1 door leaf) into `public/models/feex-sorl/env/` and registered them in `client/lib/lab/lab-manifest.ts` (`LAB_ENV_ASSETS`, `LAB_ENV_ZONE_PLACEMENTS`, `LAB_ENV_CORRIDOR_RUNS`). The per-GLB visual review approved each asset in isolation, but **no gate ever checked in-scene world bounds against declared zone footprints**, and `LabEnvAssetFile` carries no normalization field while the runtime applies no scale. Measured world bounds (via `@gltf-transform getBounds` on `assets/feex-sorl/env/staging/glb/env/*.glb`, placed at `zoneCenterToScene` centers) show the promoted assets violate the lab contract:

- `env-shell-humanoid-bay` measures 18.5×20.2 m against its 9×6 m zone footprint — extends to world z −24.3, past the −15 lab wall, swallowing the atrium.
- `env-shell-robotics-sim` measures 22.1×29.9 m against 9×8 — spans nearly the whole lab.
- `env-shell-engineering-workshop` (12.8×18.8) and `env-shell-command-centre` (11.1×14.3) pierce walls against 9×8 zones.
- `env-shell-ai-research` is a 4.3×12.1 m off-center slice; `env-shell-bio-research` a 1.3×9 m sliver; `env-shell-observation-gallery` 14.8×6 vs the 26×3.2 gallery band.
- `env-prop-syd-monitors` is a 35 m wide prop inside a 9 m zone.
- `env-corridor-module-sc1` is z-asymmetric (local z −4.09…0, not centered); segments placed at scene z −3.6/−1 reach z≈−7.7, intersecting actor staging at (0,0,−6.8) and blocking the anchor camera sightline (~4 m tall module vs 1.7 m camera).
- Zone shells are not vertically normalized (`env-shell-humanoid-bay` spans y −3.3…+3.4).

`scripts/verify-feex-sorl-env.mjs` enforces triangle/byte budgets, sha256, and provenance only — it has no world-bounds check, which is the gate gap this spec closes. The lab shell contract is fixed: 30×30 m footprint, 5.5 m ceiling, seven canonical `LabZoneId`s with declared footprints (`client/lib/lab/lab-zones.ts`), Blender (x,y) → scene (x,−y) mapping via `zoneCenterToScene`/`zoneSizeToScene`.

This spec is a defect fix on the archived `feex-sorl-env-assets` spec. It requires that every promoted env asset render within its declared zone footprint / corridor envelope in scene coordinates, that normalization be expressed as a machine-readable manifest applied deterministically by the authoring pipeline, and that verification gates enforce the invariants non-vacuously before promotion.

## Requirements

### Requirement 1: Zone Footprint Containment in Scene Coordinates

**User Story:** As a visitor to the `/world` Sovereign lab, I want every environment asset to render only inside its declared zone footprint or corridor envelope, so that zones read as distinct rooms and no donor geometry escapes into the atrium, neighboring zones, or outside the lab shell.

#### Acceptance Criteria

1. WHEN every promoted environment asset is placed in the lab scene THEN its world-space bounds SHALL be contained within the union of its declared zone footprint (for `zoneId`-scoped assets), its corridor envelope (for corridor modules), or an explicitly declared bounds region — with no geometry outside the 30×30×5.5 m lab shell unless explicitly declared in the normalization manifest.
2. IF an asset's measured world bounds exceed its declared region by more than the declared tolerance THEN the verification gate SHALL fail and the asset SHALL NOT be promoted.
3. WHEN a zone shell is registered for a zone THEN its world bounds SHALL not intersect any other zone's footprint or the central atrium region beyond the declared tolerance.
4. WHERE an asset legitimately requires bounds outside its zone (e.g., a corridor run spanning multiple zones) THEN the manifest SHALL declare an explicit envelope and the gate SHALL validate against that envelope instead of the zone footprint.

### Requirement 2: Zone Shell Fit and Vertical Normalization

**User Story:** As a visitor, I want each zone shell to fit its zone like a room — centered on the zone center, feet on the floor, below the ceiling — so that the lab reads as a coherent facility rather than oversized donor scenes.

#### Acceptance Criteria

1. WHEN a `zone-shell` asset is placed at its zone center THEN its world-space X/Z extents SHALL fit within the zone footprint plus a declared tolerance, and its center SHALL coincide with the zone center within a declared tolerance.
2. WHEN a `zone-shell` asset is rendered THEN its lowest geometry SHALL rest on the floor plane (scene y = 0) within a declared tolerance, and its highest geometry SHALL remain below the 5.5 m ceiling.
3. IF a donor shell cannot be scaled to fit its zone footprint without unacceptable visual distortion THEN the pipeline SHALL exclude or re-author the asset rather than promote an out-of-bounds shell.
4. WHEN zone shells are measured in world coordinates THEN each shell's bounds SHALL be re-measured after the Blender (x,y) → scene (x,−y) coordinate mapping so that verification operates in the same space the runtime renders.

### Requirement 3: Discrete Prop Normalization to Declared Real-World Sizes

**User Story:** As a visitor, I want discrete environment props to appear at believable real-world sizes inside their zones, so that a monitor array or cabinet reads as furniture-scale rather than donor-scene-scale.

#### Acceptance Criteria

1. WHEN a `prop`-kind env asset is promoted THEN its largest world-space dimension SHALL match a declared real-world target size recorded in the normalization manifest within a declared tolerance.
2. WHEN a prop is placed via `LAB_ENV_ZONE_PLACEMENTS` THEN its scaled world bounds SHALL remain inside its owning zone's footprint plus declared tolerance.
3. IF a prop's natural donor scale differs from its target size THEN the pipeline SHALL apply a deterministic uniform scale (or declared non-uniform scale) recorded in the manifest — the runtime SHALL NOT apply ad-hoc scaling.

### Requirement 4: Corridor Module Centering and Placement Safety

**User Story:** As a visitor and as the lab's actor/camera systems, I want corridor modules to frame zone atrium edges without blocking staging, navigation, or sightlines, so that circulation reads correctly and the scene stays usable.

#### Acceptance Criteria

1. WHEN corridor module geometry is authored THEN each module SHALL be centered on its own local origin (or carry a declared pivot offset) so that placement offsets in `LAB_ENV_CORRIDOR_RUNS` produce predictable world bounds.
2. WHEN corridor segments are placed THEN their world bounds SHALL remain inside their declared corridor envelope and SHALL NOT intersect the actor staging position (0,0,−6.8) or the navigation mesh paths beyond the declared tolerance.
3. WHEN corridor segments are placed THEN they SHALL NOT intersect the anchor camera sightline corridor (the sight volume between the anchor camera and its focal point) by more than the declared tolerance — no module geometry may block the camera's view of the atrium or staged actor.
4. IF a corridor run cannot satisfy the envelope and sightline constraints THEN the run SHALL be shortened, re-aimed, or the module re-authored — the constraints SHALL NOT be relaxed silently.

### Requirement 5: Machine-Readable Normalization Manifest

**User Story:** As the asset author and CI gate, I want a single machine-readable normalization manifest that declares per-asset target bounds and is applied deterministically by the pipeline, so that scale decisions are reviewable data rather than hidden in geometry.

#### Acceptance Criteria

1. WHEN the authoring pipeline runs THEN a machine-readable normalization manifest SHALL declare, per env asset: asset id, kind, owning zone or envelope, target world-space size/bounds, declared tolerance, pivot/centering convention, and scale/offset transform to apply.
2. WHEN the pipeline exports a GLB THEN it SHALL apply the manifest's declared transform deterministically so that identical inputs produce identical outputs (reproducible, no manual per-asset fiddling).
3. WHEN the verification gate runs THEN it SHALL cross-check every registered `LAB_ENV_ASSETS` entry against the manifest and fail if an asset lacks a manifest entry, a manifest entry lacks a registered asset, or declared bounds disagree with measured bounds beyond tolerance.
4. WHEN placements (`LAB_ENV_ZONE_PLACEMENTS` / `LAB_ENV_CORRIDOR_RUNS`) change THEN the manifest SHALL be updated in the same change so manifest and registry never drift.

### Requirement 6: World-Bounds Verification Gate (Non-Vacuous)

**User Story:** As the spec owner, I want the env verification gate to enforce world-bounds-vs-zone-footprint invariants and fail loudly on violation, so that the defect class that shipped the 16 oversized assets cannot recur.

#### Acceptance Criteria

1. WHEN `verify-feex-sorl-env.mjs` (or its successor) runs THEN it SHALL compute each registered env asset's world-space bounds — combining GLB bounds with manifest transforms and registry placements — and SHALL fail if any asset violates its zone footprint, corridor envelope, lab shell, vertical floor/ceiling, or sightline constraints beyond declared tolerance.
2. WHEN the bounds gate runs against a registered asset set THEN it SHALL be non-vacuous: every registered asset SHALL be measured, and the gate SHALL fail if it cannot compute bounds for any registered asset (missing GLB, missing manifest entry, or unparseable bounds).
3. WHEN the bounds gate detects a violation THEN it SHALL report the asset id, measured bounds, declared region, and tolerance exceeded — and the change SHALL NOT be committed or promoted.
4. WHERE the existing triangle/byte/provenance checks remain valid THEN they SHALL be preserved alongside the new bounds invariants.
5. WHEN the bounds gate is run against the known-bad pre-fix asset set (the 16 assets measured in this spec's Introduction) THEN it SHALL fail and name the violating assets — non-vacuity SHALL be demonstrated against the actual defect, not only against uncomputable bounds.

### Requirement 7: Provenance and Integrity Re-Generation

**User Story:** As the platform operator, I want sha256 pins and provenance records regenerated for every re-exported GLB with licenses unchanged, so that the evidence chain stays intact after normalization re-exports.

#### Acceptance Criteria

1. WHEN any env GLB is re-exported or re-scaled THEN `LAB_ASSET_SHA256` SHALL be regenerated for the new file bytes in the same commit as the manifest registration.
2. WHEN any env GLB is re-exported THEN its `LAB_ASSET_PROVENANCE` entry SHALL be updated to reflect the new export (extraction/normalization pipeline, review timestamp) while `license` and `terms` SHALL remain unchanged and non-null (donor licenses already attested).
3. IF a re-export changes asset content such that the prior visual review no longer applies THEN the provenance `visualReviewAt` SHALL be updated only after the new in-scene review gate passes.

### Requirement 8: In-Scene Visual Re-Review Gate Before Promotion

**User Story:** As the spec owner, I want an in-scene visual review of fitted assets — not just per-GLB review — before promotion, so that placement, scale, and sightline issues are caught by human review the way the bounds gate catches them mechanically.

#### Acceptance Criteria

1. WHEN all automated gates (including the world-bounds gate) pass THEN a visual review artifact SHALL be produced showing each affected zone and corridor run **in-scene** (rendered placements, not isolated GLB viewers) and SHALL be reviewed against the noir palette and the zone-fit intent before promotion.
2. WHEN the in-scene review finds a fit, occlusion, sightline, or palette defect THEN the asset or placement SHALL be corrected and re-verified before promotion — the promote-after-review pattern from `feex-sorl-env-assets` SHALL apply to the re-fit assets.
3. WHEN env assets are promoted THEN manifest registries (`LAB_ENV_ASSETS`, `LAB_ENV_ZONE_PLACEMENTS`, `LAB_ENV_CORRIDOR_RUNS`, sha256, provenance, normalization manifest) SHALL be updated atomically in the same commit.

### Requirement 9: Non-Goals and Constraints

**User Story:** As the maintainer, I want explicit boundaries, so that this defect fix stays scoped to fit and verification and does not drift into unrelated work.

#### Acceptance Criteria

1. The system SHALL NOT add new donor sources, new zones, or new zone IDs, and SHALL NOT alter the 30×30 m footprint, 5.5 m ceiling, central atrium, or canonical zone contract in `client/lib/lab/lab-zones.ts`.
2. The system SHALL NOT change runtime camera behavior beyond what asset fit requires (no camera repositioning to accommodate oversized geometry).
3. The existing v1 prop assets (the 13 Tripo props and their manifest entries) SHALL remain unchanged.
4. The client SHALL NOT depend on `.blend` files or the Blender runtime at runtime; normalization remains an offline authoring-pipeline concern.
5. WHERE a fit conflict cannot be resolved within the declared tolerances THEN the conflict SHALL be escalated to the spec owner rather than silently relaxing constraints.
