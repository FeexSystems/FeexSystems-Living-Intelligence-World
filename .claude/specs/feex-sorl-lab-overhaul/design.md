# FEEX-SORL Lab Visual Overhaul & Interactive Operation — Design

**Status:** done
**Updated:** 2026-12-31

## Phase L1 Architecture

### 1. Floor System (`FloorTileSystem.tsx` + `floor-textures.ts` + `HumanoidLighting.tsx`)

- **Grounding fix:** `HumanoidLighting.tsx` wraps the `y = -0.002` ring and `y = -0.003` circle meshes in `{!inLab && (...)}`. `FloorTileSystem.tsx` sets `PLATE_TOP = 0` (`y = -0.05`, height `0.10` → top strictly `y = 0.000`) and `TRAY_Y = -0.14` (4 cm clearance below plate bottom `-0.10`).
- **Textures (`client/lib/lab/floor-textures.ts`):**
  - Mulberry32 seeded PRNG (`createSeededRng`) eliminates `Math.random()`.
  - `SIZE = 512` heightfield drives Sobel `normalMap` (linear `NoColorSpace`), `roughnessMap` (linear: matte composite interior `0.62–0.74`, metallic perimeter rail `0.30–0.38`), `metalnessMap` (linear: `0.22` interior, `0.78` perimeter rail), `map` (`SRGBColorSpace` cool dark slate-graphite `#1b232e` with `#3d4c5e` titanium bevel rail and diamond tread), and `emissiveMap` (`SRGBColorSpace` seam-hugging cyan-teal traces & corner nodes).
  - `createLedMatrixTexture()` generates a deterministic 256×256 circular LED dot-matrix grid (`#38bdf8` dots on `#040a10`).
- **Zone Demarcation:** Each tile `(x, z)` in the 15×15 grid is classified against `LAB_ZONES` (`zoneCenterToScene` / `zoneSizeToScene`) into `zone-interior`, `zone-border`, `corridor`, or `atrium`. Subtle cool architectural `instanceColor` tints distinguish zone bays and walkway corridors in the same single instanced draw call.
- **Hexagonal SDF Dissolve Shader:** `plateGeometry` carries an `InstancedBufferAttribute` `aDissolve` (`Float32Array(225)`). `onBeforeCompile` (`customProgramCacheKey: () => "sorl-hex-floor-v1"`) injects a 4×4 staggered hexagonal SDF cell grid on `vTileUv`, keeps the outer 7% solid structural frame intact so the actor never floats, discards interior hex cells as `vDissolve` passes each cell's radial+hash threshold, and emits a crisp `#38bdf8` edge glow band into `totalEmissiveRadiance`.
- **Under-bed LED Tray:** `trayRef` renders `createLedMatrixTexture()` with `toneMapped={true}` and `instanceColor` transitioning `#103444` → `#38d8ff` when `a.dissolve > 0.25`.

### 2. Runtime PBR Material Remediation (`lab-material-remediation.ts` + `LabEnvAssets.tsx`)

- `remediateLabAssetMaterials(root: THREE.Object3D, assetKey: string): THREE.Material[]` traverses cloned GLB meshes and replaces/clones materials without mutating cached `useGLTF` assets, returning all created materials for cleanup inside `useEffect`.
- A shared lazy-cached 256×256 procedural tileable brushed-metal/slate-panel `normalMap` + `roughnessMap` pair gives otherwise flat donor geometry subtle specular breakup and surface grain (null-safe outside DOM).
- Rule order per mesh material:
  1. Strip leaked `Bandy_TeleRead` texture maps (or non-display slots on `env-prop-storage-cabinet`) → brushed dark slate-steel `#263342`.
  2. Detect broken donor prop slots (`kind === "prop"` / white `color >= 0.95 && metalness >= 0.95 && roughness >= 0.95 && !map` / named slots) and apply slot-keyed PBR tokens (`glass`, `display`/`screen`/`holo`/`monitor`, `yella`/`yellow`/`caution`/`hazard`, `whiteemssiin`/`emissive`/`lamp`/`light`/`bulb`, `green`/`led`, `blue`/`cyan`, `black`/`wire`/`dark`/`cable`/`rubber`, `shiny`/`metal`/`chrome`/`steel`/`titanium`/`table middle`, generic chassis fallback).
  3. Upgrade `M_SORL_Panel` and `zone-shell`/`corridor-module` materials to per-zone cool blue-teal-slate PBR (`#172230` command-centre, `#1c2735` humanoid-bay, `#15262e` robotics-sim, `#1f2730` engineering-workshop, `#151c2a` observation-gallery, `#1a2430` corridors) with mesh-name differentiation for ribs/trims/pillars (`#4b5d73` titanium), glass, and light strips (`#38bdf8`).

### 3. Lab IBL & Zone Architectural Lighting (`LabAtmosphere.tsx` + `LabZoneLighting.tsx` + `LabSceneHost.tsx`)

- `LabAtmosphere.tsx` sets `scene.environmentIntensity = 0.65` and tunes `<Bloom luminanceThreshold={0.82} intensity={0.35} />`.
- `LabZoneLighting.tsx` mounts finite-distance cool steel-white `pointLight`s (`color="#d8ebff"`, `distance={14}`, `decay={2}`, `intensity={12}`, `castShadow={false}`) at `y = 4.6` across the zone bays, atrium, and observation gallery, plus one `InstancedMesh` of overhead `y = 5.35` ceiling emissive light strips (1 draw call, disposed on unmount).
- `LabSceneHost.tsx` mounts `<LabZoneLighting />` inside `<LabSubsystemErrorBoundary label="zone-lighting">`.

## Phase L2 Architecture — Avatar-to-Equipment Interactive Operation & L2.5 Polish

- **`Operate` Clip & Clip-Clobbering Fix (`avatarsdk-v2-clips.ts`, `actor-runtime.ts`, `SorlConversationDock.tsx`, `HumanoidModel.tsx`):**
  - Maps `Operate: "helping_out"` (verified 7.467s two-handed interaction take in `clip-manifest.json`).
  - Extends `labActor.physicalAction` with optional `assetId` and `clip`.
  - Direct interaction `submit()` calls in `SorlConversationDock.tsx` preserve the active `physicalAction` clip instead of overwriting it with `TASK_STARTED`/`Think` or `mode = "listening"`.
  - `HumanoidModel.tsx` prioritizes active `physicalAction` body clips below locomotion (`Walk`) while facial lip-sync continues independently on morph targets.
- **Live `LAB_ENV_ASSETS` Equipment Registry (`client/lib/lab/lab-equipment.ts`, `lab-interactions.ts`):**
  - Derives control-point anchors directly from `LAB_ENV_ZONE_PLACEMENTS` + `LAB_ZONES` (`zoneCenterToScene`) for all 6 live discrete props (`hologram-table`, `equipment-rack`, `lamp-cluster`, `storage-cabinet`, `buffet-door`, `door-leaf`).
  - Replaces the 3 retired Tripo `assetId`s (`sorl-cmd-console`, `sorl-server-rack`, `sorl-fab-bench`) with live `env-prop-*` keys while preserving all existing interaction IDs, order, labels, and `simulation-only` allowlists, and adds `ai-operate-holo` (`env-prop-hologram-table`) and `bay-operate-lamp` (`env-prop-lamp-cluster`).
  - Tracks mounted prop `THREE.Object3D` refs and zero-rerender runtime state (`idle` / `scanning` / `operating` / `open`).
- **Post-Mixer 2-Bone Analytical Arm IK (`client/lib/lab/arm-ik.ts`, `HumanoidModel.tsx`):**
  - Resolves `upperarm_R` → `forearm_R` → `hand_R` (with `RightArm`/`RightForeArm`/`RightHand` fallback).
  - Solves law-of-cosines elbow bend and shoulder aim in world space with reach clamping (`[|L1-L2|+0.02, (L1+L2)*0.985]`, ray cap `(L1+L2)*0.96`), parent-local quaternion conversion, slerp weight damping, and zero per-frame heap allocations.
- **Stateful `LabEquipmentController` (`client/components/sovereign/lab/LabEquipmentController.tsx`):**
  - Registered via `LabEnvAssets.tsx` and mounted inside `LabSubsystemErrorBoundary` in `LabSceneHost.tsx` (local 3D visual simulation only — no physical actuation).
  - Renders a hovering holographic projection rig over `env-prop-hologram-table` and animates hologram, rack LEDs, lamp bulbs, door rotation, and cabinet diagnostic scan emissive in response to simulated equipment state.
- **L2.5 Visual Polish (`LabZoneSet.tsx`, `lab-material-remediation.ts`):**
  - Softens hotspot beacons to restrained translucent cyan (`emissiveIntensity` `0.65`–`0.75`) and elevates octahedra to `y = 2.05` above avatar head height.
  - Adds `polygonOffset` (`factor: 1`, `units: 1`) on non-trim shell/corridor panels to eliminate coplanar bulkhead z-fighting.
