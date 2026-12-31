# FEEX-SORL Lab Visual Overhaul & Interactive Operation — Requirements

**Status:** in-progress
**Updated:** 2026-12-31

## Context

An evidence-first audit of the FEEX-SORL laboratory scene (`sorl-master-v2`) identified three compounding visual defects and one interaction gap:

1. **Flat, uncolored, broken PBR materials on donor GLBs** — `zone-shell` and `corridor-module` exports collapsed to a single washed-out grey `M_SORL_Panel`; `runtime-prop` exports (`hologram-table`, `buffet-door`, `equipment-rack`, `lamp-cluster`, `door-leaf`) carry empty `pbrMetallicRoughness: {}` defaults; `storage-cabinet` leaks an unintended `Bandy_TeleRead` texture; `LabEnvAssets.tsx` never injected runtime PBR materials.
2. **Dark IBL & unlit outer zones** — `LabAtmosphere.tsx` clamped `scene.environmentIntensity = 0.15` with no per-zone architectural lights or ceiling light strips, leaving metallic surfaces dark and outer bays (`x = ±10`, `z = ±7..±13.4`) flat.
3. **Floor defects** — `PLATE_TOP = 0.02` clipped avatar feet and prop bases by 2 cm; `HumanoidLighting.tsx` rendered a stray studio ring/disc at `y = -0.002/-0.003` even in lab mode; procedural textures were 256px, unseeded, and missing `normalMap`/`metalnessMap`; tiles dropped rigidly downward rather than dissolving via a hexagonal shader over an LED dot-matrix bed with zone floor demarcation.
4. **Avatar-to-equipment interactive operation (Phase L2)** — avatar does not yet walk to live `LAB_ENV_ASSETS` equipment anchors and operate props with arm IK and stateful prop feedback.

## Phase L1 Requirements (This PR)

- **REQ-L1-01 (Flush Floor & Studio Disc Guard):** Lab floor plate top surface sits strictly flush at `y = 0.000` with no clipping of avatar feet or prop bases. Static studio ring/circle meshes in `HumanoidLighting` do not render when `inLab === true`.
- **REQ-L1-02 (Deterministic 512px PBR Floor Textures):** `floor-textures.ts` generates repeatable 512×512 PBR textures (`map`, linear Sobel `normalMap`, linear `roughnessMap`, linear `metalnessMap`, seam-hugging `emissiveMap`) plus a deterministic `createLedMatrixTexture()` under-bed texture using a seeded PRNG. Returns `null` safely outside DOM/canvas environments.
- **REQ-L1-03 (Hexagonal Dissolve & Zone Demarcation Floor):** `FloorTileSystem` renders all 15×15 deck plates with per-zone architectural tinting derived from `LAB_ZONES`, an instanced `aDissolve` attribute, and a custom hexagonal SDF dissolve `onBeforeCompile` shader revealing the LED dot-matrix under-bed while keeping a solid perimeter rim frame. All GPU resources are disposed on unmount.
- **REQ-L1-04 (Runtime PBR Material Remediation):** `remediateLabAssetMaterials(root, assetKey)` upgrades cloned GLB scenes without mutating cached `useGLTF` materials, strips the leaked `Bandy_TeleRead` texture on `storage-cabinet`, remediates empty donor prop slots (glass, displays, safety amber, emitters, LEDs, dark graphite, brushed titanium, chassis fallback), upgrades washed-out `M_SORL_Panel` shells/corridors to cool blue-teal-slate PBR matching `SORL_MATERIAL_LIGHTING_SPEC.md` §4a, and returns created materials for disposal.
- **REQ-L1-05 (IBL & Zone Architectural Lighting):** `LabAtmosphere` sets `environmentIntensity = 0.65` with calibrated bloom (`luminanceThreshold={0.82}`, `intensity={0.35}`). `LabZoneLighting` lights all 7 zones + corridors with finite-distance cool-white architectural key lights and a single instanced ceiling strip draw call, mounted behind `LabSubsystemErrorBoundary`.
- **REQ-L1-06 (Honesty & Safety Invariants):** Preserve `SIMULATED` / simulation-only disclosures (`verify:feex-sorl:invariants`), avoid `text-white/10..40`, keep `dpr={[1, 2]}`, and avoid per-frame allocations in `useFrame`.

## Phase L2 Requirements (Follow-Up PR)

- **REQ-L2-01:** Map `Operate` clip in `avatarsdk-v2-clips.ts` and resolve clip-clobbering between `SorlConversationDock` and `HumanoidModel`.
- **REQ-L2-02:** Replace retired Tripo anchor refs with live `LAB_ENV_ASSETS` prop anchors across the lab.
- **REQ-L2-03:** Add post-mixer 2-bone arm IK targeting equipment control surfaces on the 80-joint v2 skeleton.
- **REQ-L2-04:** Add stateful `LabEquipmentController` animating hologram, rack LED, door, and lamp props in response to simulated operator actions.
