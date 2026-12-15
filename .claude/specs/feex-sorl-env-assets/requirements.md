# Requirements Document: FEEX-SORL Environment Asset Library v2

**Status:** in-progress
**Updated:** 2026-12-15

## Introduction

The `/world` Sovereign lab surface and landing humanoid scene currently render the FEEX-SORL laboratory as a procedural greybox shell populated by 13 noir-tinted Tripo prop GLBs. Five owner-supplied Blender source files (audited in Blender 4.5.3 LTS, all textures packed, zero missing) have been approved as an **asset library**: architectural elements, props, and environmental details will be selectively extracted and integrated into the existing seven-zone facility — not imported wholesale. The facility keeps its 30×30 m footprint, 5.5 m ceiling, central atrium, and seven canonical zone IDs (a machine contract per FEEX-SORL-MEGA-PLAN §2.2).

Visual direction is the Noir/FEEX Sovereign palette: graphite/matte-black structure, dark titanium floors, brushed aluminium equipment, smoked glass, neutral-white lighting, and white interface illumination. Gold, brass, amber, and neon accents are prohibited. The owner has decided that source geometry may be extracted with material normalization toward this palette; packed source textures may be retained only where they fit the palette (a design-phase decision, but the "consistent sovereign look, no clashing textures" constraint is binding here).

This feature extends — not replaces — the existing authoring pipeline (`scripts/authoring/build_feex_sorl_*.py`, `export_feex_sorl_glb.py`, `assign_noir_materials.mjs`, `validate_feex_sorl_glbs.mjs`, `validate_feex_sorl_scene.py`) and verification gates (`npm run verify:feex-sorl`, `release-gate.mjs`). The donor audit ground truth:

- `Space Corridor.blend` (2.92, ~547 objects, ~38×8×4 m): corridor hall — primary donor for circulation corridors / airlock entrances.
- `Space Corridor Volume 2.blend` (2.92, 75 objects, ~4×15×2 m, 21 packed decals): alternative/secondary corridor donor.
- `Blender 2.63 Sci-Fi Room/SciRoom2.blend` (2.63, 123 objects, ~31×42×16 m): modular sci-fi room kit; hero meshes `denseFloorPanel*` at 88k verts each — selective extraction only, decimation required.
- `Office Building_Lee Rosario.blend` (2.78, 190 objects, ~32×36×106 m): architectural shell donor — floor plates, structure, industrial architecture elements only.
- `Sci-Fi Apartment GamerHacker Room/sci fi room.blend` (2.79, 550 objects, 82 collections, ~53×188×29 m): workstation/hacker-room props donor — surgical extraction of Group.001–021 collections, desks, holo table, multi-monitor stations; explicitly NOT beds, curtains, or apartment shell.

## Requirements

### Requirement 1: Donor License Compliance and Provenance

**User Story:** As the FEEX-SORL maintainer, I want every extracted donor asset to have a verified, documented license, so that the published platform does not ship unlicensed third-party assets.

#### Acceptance Criteria

1. WHEN any mesh, texture, or decal is extracted from a donor `.blend` file THEN the authoring pipeline SHALL record the donor file name, source license document (`BLENDSWAP_LICENSE.txt`, `91432-LICENSE.html`, `87024-LICENSE.html`, or equivalent located in the source zips), and the license terms permitting redistribution in the derived GLB form.
2. IF a donor file or its license document cannot be located or does not permit use THEN the pipeline SHALL exclude all assets derived from that donor and SHALL flag the exclusion in the authoring report.
3. WHEN a new asset is added to `client/lib/lab/lab-manifest.ts` THEN `LAB_ASSET_PROVENANCE` SHALL contain a complete entry for it including license, terms, source donor file, `visualReviewAt`, and extraction date.
4. WHEN the `verify:feex-sorl` provenance gate runs THEN it SHALL fail if any entry in `LAB_ASSET_FILES` lacks a corresponding complete `LAB_ASSET_PROVENANCE` record or if any license field is empty.

### Requirement 2: Per-Zone Asset Extraction Mapping

**User Story:** As a visitor to the `/world` lab, I want each zone to be populated with fitting architectural and prop assets, so that the facility reads as a cohesive research facility rather than a greybox.

#### Acceptance Criteria

1. WHEN zone assets are selected from the donor library THEN corridor segments and airlock/door entrances SHALL be sourced from `Space Corridor.blend` (primary) or `Space Corridor Volume 2.blend` (secondary), placed to connect the seven zones and central atrium without altering zone IDs or the 30×30 m footprint.
2. WHEN workstation, desk, and multi-monitor station props are selected THEN they SHALL be surgically extracted from `Sci-Fi Apartment GamerHacker Room/sci fi room.blend` (Group.001–021, desks, holo table, monitor stations) and assigned to `ai-research`, `command-centre`, and `engineering-workshop` zones per the extraction map.
3. WHEN industrial architectural elements are selected THEN floor plates, structural members, and shell details SHALL be extracted from `Office Building_Lee Rosario.blend` for architectural dressing of zones, excluding residential/interior-finish content.
4. WHEN modular wall, floor, and interior panel details are selected THEN they SHALL be extracted from `Blender 2.63 Build Your Own Sci-Fi Room/SciRoom2.blend` for interior finishes and panel detailing.
5. WHEN assets are extracted THEN beds, curtains, apartment shell geometry, lights, cameras, armatures, and Blender UI/collection leftovers SHALL be excluded.
6. WHERE a zone has no suitable donor extraction THEN the existing procedural shell or noir prop fallback SHALL remain and SHALL be clearly labeled as procedural per the existing honesty convention.

### Requirement 3: Blender Headless Authoring and Normalization Pipeline

**User Story:** As the asset author, I want a reproducible Blender headless pipeline that extracts and normalizes donor geometry, so that extracted assets match the lab's scale, origins, and palette conventions.

#### Acceptance Criteria

1. WHEN the extraction script runs in Blender headless mode (`blender -b` using the portable 4.5.3 LTS binary) THEN it SHALL append or duplicate only the explicitly whitelisted collections/objects from each donor file and SHALL write intermediate `.blend` stage files under a gitignored staging directory.
2. WHEN extracted geometry is normalized THEN object units SHALL be converted to real-world meters and object origins/transforms SHALL be normalized so that placements in `LAB_ZONE_PROPS` are expressed in scene coordinates consistent with existing entries.
3. WHEN a mesh exceeds its declared vertex budget THEN the pipeline SHALL apply decimation or LOD generation so that hero meshes such as the 88k-vert `denseFloorPanel*` meshes meet the declared budget.
4. WHEN materials are processed THEN all exported materials SHALL be normalized toward the noir palette (graphite/matte-black, dark titanium, brushed aluminium, smoked glass, neutral-white), and packed source textures SHALL be retained only where they fit the palette — no clashing textures SHALL ship.
5. WHEN the pipeline completes THEN it SHALL emit a machine-readable extraction report listing every exported mesh, its donor source, vertex count, material set, and license provenance.

### Requirement 4: GLB Export and Optimization

**User Story:** As the runtime, I want optimized GLB assets staged under the existing models directory, so that zone loading stays fast and mesh-compressed.

#### Acceptance Criteria

1. WHEN extraction and normalization complete THEN assets SHALL be exported as GLB files (per zone or per prop group as determined in design) into `public/models/feex-sorl/<zone>/` or the agreed v2 subdirectory convention.
2. WHEN GLBs are produced THEN they SHALL pass through the existing `optimize_feex_assets.mjs` / glTF Transform conventions (meshopt compression compatible with the existing MeshoptDecoder path).
3. WHEN `validate_feex_sorl_glbs.mjs` runs THEN it SHALL validate every new GLB for parseability, mesh/material bounds, and texture budget compliance before manifest registration.

### Requirement 5: Manifest and Runtime Integration

**User Story:** As a visitor, I want new lab assets to load through the existing zone-aware pipeline with honest fallbacks, so that the lab enriches without breaking or misrepresenting missing assets.

#### Acceptance Criteria

1. WHEN new assets are registered THEN `LAB_ASSET_FILES`, `LAB_ZONE_PROPS` (or a versioned v2 registry if design elects one), and `LAB_ASSET_SHA256` digest pins SHALL be updated atomically in the same change.
2. WHEN `LabZoneProps.tsx` loads assets THEN new entries SHALL load through the existing GLTFLoader + MeshoptDecoder path and the `M_SORL_Prop` noir material injection convention (or the normalized material equivalent).
3. IF a referenced GLB is missing or fails to load THEN the runtime SHALL render the existing labeled procedural fallback and SHALL NOT crash or silently substitute unrelated geometry.
4. WHEN the lab scene renders THEN WebGL safeguards SHALL be preserved: `dpr={[1, 2]}` canvas clamp, texture budgets honored, and no `.blend` files or Blender runtime SHALL be referenced by the client bundle.

### Requirement 6: Performance Budgets

**User Story:** As a platform operator, I want the enriched lab to stay within the existing WebGL performance envelope, so that `/world` remains responsive on high-DPI displays.

#### Acceptance Criteria

1. WHEN all v2 assets are integrated THEN total lab asset payload and per-zone draw calls SHALL stay within budgets declared in the design document, derived from current `verify:feex-sorl` and release-gate measurements.
2. WHEN a donor mesh cannot meet its vertex budget even after decimation THEN it SHALL be excluded or replaced by a lower-detail extraction rather than shipped over budget.
3. WHEN `release-gate.mjs` and `verify:feex-sorl` run THEN they SHALL pass with the new assets included, and any new invariant (e.g., max scene triangle count, max texture memory) SHALL be encoded in the verification chain.

### Requirement 7: Verification and Visual Review Gate

**User Story:** As the spec owner, I want automated verification plus a human visual review before promotion, so that extracted assets meet quality and provenance bars before shipping.

#### Acceptance Criteria

1. WHEN `npm run verify:feex-sorl` runs THEN it SHALL include new gates covering manifest completeness, inventory, sha256 digests, provenance, GLB validation, and scene invariants for all v2 assets.
2. WHEN all automated gates pass THEN a visual review artifact (screenshots/renders of each affected zone) SHALL be produced and reviewed against the noir palette before the assets are promoted, following the same review-gate pattern used by the avatar v2 spec.
3. WHEN any gate fails THEN the change SHALL NOT be committed or promoted, and the failure SHALL be reported with the specific asset and gate that failed.

### Requirement 8: Non-Goals and Constraints

**User Story:** As the maintainer, I want explicit boundaries, so that this feature does not drift into unrelated redesigns.

#### Acceptance Criteria

1. The system SHALL NOT replace the lab wholesale, add new zones, change zone IDs, alter World Model relationships, or modify the 30×30 m footprint / 5.5 m ceiling / central atrium.
2. The client SHALL NOT depend on `.blend` files at runtime and SHALL NOT bundle Blender or any Blender runtime.
3. The existing 13 Tripo prop GLBs and their manifest entries SHALL remain functional unless explicitly superseded per-zone in the design document.
4. WHERE extraction conflicts with canonical World Model or zone contracts THEN the canonical contract SHALL win and the conflict SHALL be escalated rather than silently resolved.
