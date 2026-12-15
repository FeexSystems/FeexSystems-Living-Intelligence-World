# Design Document — feex-sorl-env-assets

**Status:** in-progress
**Updated:** 2026-12-15

## Overview

This design turns the five owner-supplied donor `.blend` files (audited 2026-12-15 under `.temp/sorl-assets/*-audit.json`) into a v2 environment asset library for the FEEX-SORL lab: per-zone merged architectural GLBs, discrete prop GLBs, and a modular corridor segment GLB instanced around the atrium. All extraction is selective — beds, curtains, apartment shell, lights, cameras, armatures, and UI/collection leftovers are excluded by whitelist, never by blacklist alone.

Key design decisions (rationale inline):

1. **Hybrid materials** — per-zone merged environment GLBs ship **baked normalized palette materials** (a fixed slot set mapped to the noir ramp); discrete prop GLBs keep the existing **runtime `M_SORL_Prop` injection + tint** convention. Rationale in §Materials.
2. **Three-tier granularity** — one merged GLB per zone for architecture/panels, per-prop GLBs for discrete furniture, and **one corridor-module GLB instanced N times** (not one 38 m corridor mesh, not per-segment files). Rationale in §Granularity.
3. **Versioned v2 registry inside `lab-manifest.ts`** — new `LAB_ENV_ASSETS` / `LAB_ENV_ZONE_PLACEMENTS` / `LAB_ENV_CORRIDOR_RUNS` exports coexist with the 13 v1 entries; `LAB_ASSET_SHA256` and `LAB_ASSET_PROVENANCE` stay the single provenance tables so existing verifiers apply unchanged. Rationale in §Registry.
4. **Corridors are additive cladding + portals** — modular corridor segments line the atrium-facing edges of zones and frame each zone entrance; the procedural outer shell (`LabEnvironment`) and zone partitions are unchanged. Rationale in §Corridor architecture.
5. **Single-LOD decimation, no LOD chain** — every donor mesh carries a declared vertex budget enforced in the Blender stage; meshes that cannot meet budget after decimation are excluded (Req 6.2). Rationale in §Decimation.
6. **Donor staging mirrors the avatar-v2 pattern** — `.blend` sources + license docs are copied to gitignored `assets/feex-sorl/env/incoming/` with a sha256 `incoming-manifest.json` and `PROVENANCE.md`; only derived GLBs enter `public/models/`.

Verified ground truth consumed by this design:

- Zone contract: `client/lib/lab/lab-zones.ts` — 30×30 m shell, 5.5 m ceiling, seven `LabZoneId`s, `zoneCenterToScene`/`zoneSizeToScene` Blender→R3F mapping (`(x,y) → (x,−y)`).
- v1 registry: `client/lib/lab/lab-manifest.ts` — `LAB_ASSET_FILES` (13 props, unit-normalized `targetSize`), `LAB_ZONE_PROPS`, `LAB_ASSET_SHA256`, `LAB_ASSET_PROVENANCE` (7 fields, `license`/`terms` nullable today), `FEEX_NOIR_TINT` ramp.
- Runtime: `client/components/sovereign/lab/LabZoneProps.tsx` — GLTFLoader + MeshoptDecoder, `tintedClone` material injection, `LabPropErrorBoundary`/`LabPropUnavailable` fallback, `LAB_ZONE_LOADER=1` zone-streaming path via `zone-asset-loader`.
- Current prop payloads (`public/models/feex-sorl/`): 13 props ≈ **5.6 MB total**, largest `sorl-evidence-wall.glb` 657 KB; character GLB 17.2 MB (out of scope).
- Verify chain: `npm run verify:feex-sorl` = manifest → inventory → sha256 → provenance → v2 → invariants (`package.json`); provenance gate `scripts/verify-feex-lab-provenance.mjs --lab-manifest` enforces all 7 fields present, `morphVerification ∈ {verified,partial,failed}`, no placeholders.
- Optimize convention: `scripts/authoring/optimize_feex_assets.mjs` wraps `gltf-transform optimize`; v1 uses `--compress draco --texture-compress webp`, but the zone-loader path decodes **meshopt** — v2 GLBs SHALL use `--compress meshopt` (new flag in the manifest-driven call).
- Audit ground truth (`.temp/sorl-assets/`): per-donor object/collection/material/image inventories; notable entries cited in §Extraction lists.
- Avatar-v2 precedent: `.claude/specs/archive/feex-sorl-avatar-v2/` — staged `incoming/` evidence (gitignored), sha256 manifest, visual-review promotion gate.

## Architecture Design

### System architecture diagram

```mermaid
graph TB
    subgraph SOURCES["Donor sources (outside repo)"]
        D1["Space Corridor.blend<br/>547 obj, ~38x8x4 m"]
        D2["Space Corridor Volume 2.blend<br/>75 obj, ~4x15x2 m"]
        D3["SciRoom2.blend (2.63)<br/>123 obj, denseFloorPanel* 88k v"]
        D4["Office Building_Lee Rosario.blend<br/>190 obj, arch shell"]
        D5["sci fi room.blend (GamerHacker)<br/>550 obj, 82 collections"]
        LIC["License docs:<br/>BLENDSWAP_LICENSE.txt,<br/>91432/87024 - LICENSE.html"]
    end

    subgraph STAGE["Staging (gitignored evidence)"]
        INC["assets/feex-sorl/env/incoming/<br/>5 .blend + licenses + incoming-manifest.json (sha256) + PROVENANCE.md"]
    end

    subgraph PIPE["Authoring pipeline (offline)"]
        MAP["env-extraction-map.json<br/>whitelist: donor, objects, vertexBudget,<br/>materialPolicy, licenseId"]
        EXT["extract_feex_sorl_env.py<br/>blender -b 5.3.1 headless<br/>whitelist duplicate → normalize → decimate<br/>→ palette materials → stage .blend"]
        EXP["export_feex_sorl_env_glb.py<br/>per-zone merge / per-prop / corridor module GLB"]
        REP["extraction-report.json<br/>mesh, donor, verts, materials, licenseId"]
    end

    subgraph OPT["Optimization + validation"]
        GTF["optimize_feex_assets.mjs<br/>--compress meshopt --texture-compress webp"]
        GLBV["validate_feex_sorl_glbs.mjs<br/>parse, bounds, texture budget"]
        ENVV["verify-feex-sorl-env.mjs (new)<br/>budgets, manifest, provenance, license"]
    end

    subgraph RUNTIME["Client runtime"]
        MAN["lab-manifest.ts v2 sections<br/>LAB_ENV_ASSETS / LAB_ENV_ZONE_PLACEMENTS<br/>LAB_ENV_CORRIDOR_RUNS + SHA256 + PROVENANCE"]
        ENV["LabEnvAssets.tsx (new)<br/>zone env GLB + corridor instances<br/>LabPropErrorBoundary fallback"]
        ZL["zone-asset-loader<br/>LAB_ZONE_LOADER=1 streaming (extended map)"]
    end

    subgraph VERIFY["Gates"]
        VSO["verify:feex-sorl chain<br/>(+ env step)"]
        RG["release-gate.mjs"]
        VR["Visual review artifact<br/>zone screenshots vs noir palette<br/>(avatar-v2 pattern)"]
    end

    D1 & D2 & D3 & D4 & D5 --> INC
    LIC --> INC
    INC --> EXT
    MAP --> EXT --> EXP --> REP
    EXP --> GTF --> GLBV --> ENVV
    REP --> ENVV
    GLBV --> MAN --> ENV
    ENV --> ZL
    ENVV --> VSO --> RG
    ENV -.-> VR
```

### Data flow

```mermaid
flowchart LR
    A["Donor .blend + license doc"] -->|"copy + sha256"| B["incoming/ staging"]
    B -->|"blender -b extract_feex_sorl_env.py<br/>whitelist ∩ audit inventory"| C["staged .blend per asset<br/>(meters, normalized origins,<br/>decimated, palette materials)"]
    C -->|"export GLB"| D["raw GLB in assets/feex-sorl/env/staging/"]
    D -->|"gltf-transform meshopt+webp"| E["public/models/feex-sorl/env/<br/>&lt;zone&gt;/&lt;asset&gt;.glb"]
    E -->|"validate + verify-feex-sorl-env"| F{"All gates pass?"}
    F -->|no| X["exclude asset, report failure"]
    F -->|yes| G["register in lab-manifest.ts<br/>SHA256 + PROVENANCE same commit"]
    G --> H["LabEnvAssets renders via<br/>GLTFLoader+MeshoptDecoder;<br/>missing/failed → labeled fallback"]
```

## Components and Interfaces

### New files

| File | Purpose |
| --- | --- |
| `scripts/authoring/env-extraction-map.json` | Machine-readable whitelist: per asset — donor file, object/collection selectors, target zone, vertex budget, material policy, `licenseId`, output name. Single source of truth for extraction; audit JSONs are consulted to resolve selectors. |
| `scripts/authoring/extract_feex_sorl_env.py` | Blender 5.3.1 headless (`blender -b <donor> --python extract_feex_sorl_env.py -- --map env-extraction-map.json --out <stage-dir>`). Whitelist-only duplication, unit→meter normalization, origin normalization, decimation to budget, palette material assignment, stage `.blend` write, `extraction-report.json` emission. |
| `scripts/authoring/export_feex_sorl_env_glb.py` | Reads staged `.blend`s, joins per-zone meshes into merged env GLBs, exports per-prop and corridor-module GLBs, writes `<asset>.manifest.json` sidecars (provenance pattern from `export_feex_sorl_glb.py`). |
| `scripts/verify-feex-sorl-env.mjs` | New gate: env manifest completeness, per-asset/per-zone triangle + byte budgets, sha256 presence, provenance license non-null, GLB re-validation. Wired into `verify:feex-sorl` and `release-gate.mjs`. |
| `client/components/sovereign/lab/LabEnvAssets.tsx` | Renders `LAB_ENV_ZONE_PLACEMENTS` env GLBs and `LAB_ENV_CORRIDOR_RUNS` corridor instances through the same GLTFLoader+MeshoptDecoder + error-boundary fallback path as `LabZoneProps`. |
| `assets/feex-sorl/env/incoming/` | Gitignored donor staging: 5 `.blend`, license docs, `incoming-manifest.json`, `PROVENANCE.md`. |
| `assets/feex-sorl/env/staging/` | Gitignored intermediate `.blend`/GLB outputs. |

### Modified files

| File | Change |
| --- | --- |
| `client/lib/lab/lab-manifest.ts` | Add `LAB_ENV_ASSETS`, `LAB_ENV_ZONE_PLACEMENTS`, `LAB_ENV_CORRIDOR_RUNS`, `LabEnvAssetFile`, `LabEnvPlacement` types; extend `LAB_ASSET_SHA256` + `LAB_ASSET_PROVENANCE`. No v1 entry modified. |
| `scripts/verify-feex-lab-provenance.mjs` | No logic change required (env ids join `LAB_ASSET_PROVENANCE`); env gate additionally asserts `license`/`terms` non-null for `env-*` ids. |
| `scripts/authoring/optimize_feex_assets.mjs` | Accept `--compress meshopt` per manifest entry (v1 draco path unchanged). |
| `package.json` | Add `verify:feex-sorl:env` into the `verify:feex-sorl` chain; add `author:feex-sorl-env` script wrapping the Blender invocation. |
| `scripts/release-gate.mjs` | Include env budget/triangle invariants. |
| `.gitignore` | Ignore `assets/feex-sorl/env/incoming/*` and `assets/feex-sorl/env/staging/*` (mirror avatar-v2 lines 167–178). |

### TypeScript interfaces (in `lab-manifest.ts`)

```ts
/** v2 environment asset — merged zone shell or discrete prop GLB. */
export interface LabEnvAssetFile {
  /** e.g. "/models/feex-sorl/env/ai-research/sorl-env-ai-research.glb" */
  src: string;
  /** "zone-shell" | "prop" | "corridor-module" — selects loader path. */
  kind: "zone-shell" | "prop" | "corridor-module";
  zoneId?: LabZoneId;
  /** Declared triangle budget enforced by verify-feex-sorl-env. */
  maxTriangles: number;
  /** Declared byte budget (compressed GLB on disk). */
  maxBytes: number;
}

export const LAB_ENV_ASSETS: Record<string, LabEnvAssetFile> = {
  // populated at promotion; empty until gates pass
};

/** Placement of a merged zone-shell GLB: single instance per zone,
 *  anchored at zone centre, feet on floor (y=0 → scene y=0). */
export interface LabEnvPlacement {
  asset: keyof typeof LAB_ENV_ASSETS;
  zoneId: LabZoneId;
  /** Scene-coord offset from zone centre [dx, y, dz]. */
  offset: readonly [number, number, number];
  rotY?: number;
}

export const LAB_ENV_ZONE_PLACEMENTS: readonly LabEnvPlacement[] = [];

/** Corridor module instance — positions derived from zone atrium edges.
 *  `run` groups segments so a corridor reads as one authored run. */
export interface LabEnvCorridorRun {
  asset: keyof typeof LAB_ENV_ASSETS; // the corridor-module GLB
  zoneId: LabZoneId;                  // owning zone (for zone streaming)
  segments: readonly {
    offset: readonly [number, number, number]; // scene coords, absolute
    rotY: number;                            // yaw radians
  }[];
}

export const LAB_ENV_CORRIDOR_RUNS: readonly LabEnvCorridorRun[] = [];
```

`LAB_ASSET_SHA256` and `LAB_ASSET_PROVENANCE` gain one entry per env asset id, in the same commit as registration (Req 5.1). Env provenance reuses `LabAssetProvenance`; for env assets `retargetScript` records the extraction pipeline (`scripts/authoring/extract_feex_sorl_env.py + export_feex_sorl_env_glb.py`), `blenderVersion` = `"5.3.1"`, `license`/`terms` are **required non-null** (enforced by the env gate, stricter than the v1 nullable contract).

### Materials decision — hybrid (primary: baked normalized for zone shells)

| Asset kind | Material strategy | Why |
| --- | --- | --- |
| `zone-shell` (merged per-zone GLB) | **Baked normalized palette materials.** The Blender stage remaps every source material to one of five named slots: `M_SORL_Panel` (graphite `#3a3a38`), `M_SORL_Titanium` (dark titanium `#6a6a68`), `M_SORL_Alu` (brushed aluminium `#9a9a96`), `M_SORL_Glass` (smoked, alpha ~0.35), `M_SORL_Emit` (neutral white emissive for strip lights/screens). No source textures ship in zone shells. | A merged zone GLB contains dozens of submeshes; runtime per-instance material cloning (`tintedClone`) would multiply material count and break batching. Baking guarantees the "no clashing textures" constraint (Req 3.4) at author time, not render time. Palette-fit packed textures are *not* retained in v2 zone shells — consistency beats texture fidelity for architecture. |
| `prop` (discrete furniture: holo table, lamps, workstations) | **Runtime `M_SORL_Prop` injection + `FEEX_NOIR_TINT`** — identical to v1. | Consistency with the 13 existing props; small mesh counts make per-instance tint cheap; preserves the existing fallback/tint UX. |
| `corridor-module` | **Baked normalized palette materials** (same five slots). | Instanced N times per zone run — same batching argument as zone shells. |

Palette-fit texture exception (Req 3.4 "retained only where they fit"): source textures MAY be retained **only** on `prop`-kind assets whose packed texture already sits inside the noir ramp (e.g., brushed-metal albedo); the extraction map marks such assets `"texturePolicy": "palette-fit-only"` and `validate_feex_sorl_glbs.mjs` enforces max texture size/count. Default for all kinds is `"none"`.

### Granularity decision — three tiers

- **Zone-shell GLBs** (`kind: "zone-shell"`): one merged GLB per zone containing that zone's architectural dressing + interior panels (office structure, room63 panels, floor plates). Merged by material slot to minimize draw calls; nodes named `zone/<part>` for inspector provenance. Per-zone, not per-room — the lab has exactly one room per zone.
- **Prop GLBs** (`kind: "prop"`): discrete set-piece items placed via `LAB_ENV_ZONE_PLACEMENTS`-style entries (holo table, lamp clusters, monitor arrays). Same loading path as v1 props.
- **Corridor-module GLB** (`kind: "corridor-module"`): ONE modular segment (~4–5 m long, full corridor cross-section) extracted from `Space Corridor.blend`'s repeated hall modules, instanced along runs. Not one 38 m mesh (wastes triangles in occluded stretches, can't conform to the 30×30 shell), not per-segment files (manifest bloat, no dedup benefit — GLTFLoader caches by URL so one file instanced N times is optimal).

### Registry decision — v2 sections in `lab-manifest.ts`

Extend, don't fork: `LAB_ENV_*` exports live in the same file so `LAB_ASSET_SHA256`, `LAB_ASSET_PROVENANCE`, `LAB_ASSET_BASE`, and the `LabZoneId` contract stay atomic (Req 5.1 "same change"). A separate `lab-env-manifest.ts` was rejected because it would split the provenance table the verifier parses and invite partial-registration drift. v1 `LAB_ASSET_FILES`/`LAB_ZONE_PROPS` are untouched; env assets are a parallel namespace (`env-*` ids) so `verify-feex-lab-manifest.mjs` and `verify-feex-sorl-v2-assets.mjs` keep passing unmodified.

### Corridor architecture — additive, shell stays procedural

- The 30×30 m shell, atrium, ceiling, and zone partitions remain `LabEnvironment` procedural geometry. **Nothing procedural is removed in v2.**
- Corridor modules are placed as **cladding rings + portals**: each of the seven zones gets corridor segments along its atrium-facing edge forming a circulation spine that visually connects zone → atrium, plus an airlock/door portal at the zone entrance (from sc1 `Door`/`INSERTS` and sc2 `Door` collections). A short atrium-ring run of segments links adjacent portals.
- Segment length ~4–5 m matches the corridor donors' modular bays (sc1 hall modules measure ~9.1×4.1×4.1 m and are split at bay joints; sc2 is ~4×15×2 m). Runs are expressed in `LAB_ENV_CORRIDOR_RUNS` as absolute scene-coordinate segment placements generated by a small deterministic layout helper (`scripts/authoring/layout_feex_sorl_corridors.mjs`, design-phase deliverable in tasks) so positions are reviewable data, not hand-placed magic numbers.
- Zone IDs, footprint, ceiling, and atrium are untouched (Req 8.1).

### Decimation / LOD strategy — single LOD, hard budgets

- No runtime LOD chain in v2 (deferred; `dpr={[1,2]}` + zone streaming already bound the cost). Every asset carries `maxTriangles`/`maxBytes` declared in `env-extraction-map.json` AND mirrored in `LAB_ENV_ASSETS`; the Blender stage decimates to ≤95% of budget and the verifier fails above 100%.
- Method per donor (from audit data):
  - `denseFloorPanel` / `denseFloorPanel.002` (88,716 verts each, room63 `Collection 2`): planar decimate ratio ≈ 0.10 → ≤ 9,000 verts; these are flat floor plates so planar decimation preserves silhouette.
  - sc1 corridor hall `Cube*` modules (32,890 verts, 9.1×4.1×4.1 m): decimate ratio ≈ 0.12 → ≤ 4,000 verts each.
  - sc1 `F Switch` flipswitches (5,184 verts for a 5 cm part): exclude from corridor module; too dense for size — candidate for prop-tier only if visually needed.
  - sc2 `Door` collection main `Cube` (16,513 verts): decimate → ≤ 5,000 verts.
  - GamerHacker `Hologram table` (20,876 verts): decimate → ≤ 8,000 verts, then uniform-scale to ~2.4 m target.
- Meshes that cannot meet budget after decimation (e.g., irreducible hero detail) are **excluded** and recorded in `extraction-report.json` with reason `over-budget` (Req 6.2) — never shipped over budget.

### Performance budgets (declared, derived from current assets)

Baseline: 13 v1 props ≈ 5.6 MB total, largest 657 KB; character 17.2 MB (unchanged, out of scope).

| Budget | Value | Derivation |
| --- | --- | --- |
| Total v2 env payload (all `env/**` GLBs, meshopt+webp) | **≤ 10.0 MB** | ~1.75× current prop payload; keeps `/world` first-load growth bounded |
| Per zone-shell GLB | **≤ 2.0 MB**, ≤ 120,000 triangles | 7 zones → worst case 14 MB shell budget, realistically ~6–8 MB |
| Corridor-module GLB | **≤ 350 KB**, ≤ 8,000 triangles, instanced ≤ 40 segments total | One file, N instances |
| Per prop GLB | **≤ 600 KB**, ≤ 20,000 triangles | Matches largest v1 prop (657 KB) |
| Per-zone added draw calls (env + props) | **≤ 30** | Zone shell ≤ 6 material slots + ≤ 8 prop draw calls + corridor instances share cached geometry/materials |
| Total v2 env-payload triangles | **≤ 600,000** | Encoded as invariant in `verify-feex-sorl-env.mjs` + `release-gate.mjs`. *Amended 2026-12-15:* originally "props+env ≤600k", but the v1 prop set alone measures ~1.14M tris (13 props ~95k each) — a combined cap is unreachable without reworking v1 assets (out of scope). Invariant scoped to the v2 env payload. |
| Texture memory | **≤ 32 MB GPU**, max texture 2048 px, KTX2/WebP only | `texturePolicy: "none"` default makes this near-zero for shells |
| First-paint impact | Env GLBs stream via existing `LAB_ZONE_LOADER=1` path; eager path preloads only zone-shells ≤ 500 KB | Fallback: `LabPropUnavailable` labeled placeholder per asset (Req 5.3) |

## Extraction lists (first pass — "candidate — visual review" marks picks needing the review gate)

Selectors resolve against `.temp/sorl-assets/*-audit.json` inventories; the Blender stage treats every name as a whitelist entry and fails loudly on misses.

| Zone / element | Donor | Objects / collections | Budget | Notes |
| --- | --- | --- | --- | --- |
| Corridor module + portals | `Space Corridor.blend` (sc1) | `Collection` hall modules `Cube`, `Cube.011/.020/.027/.034/.055` (32.9k-vert bays → decimate); `Door`, `INSERTS`, `INSERTS.001` collections for airlock frames; `SYD Mon2` (72 objs, 17.9k verts) for monitor cladding strips | module ≤ 8k tris / 350 KB | Primary corridor donor per Req 2.1 |
| Corridor alt / trim | `Space Corridor Volume 2.blend` (sc2) | `Door` collection main `Cube` (16.5k → ≤5k) as portal door leaf; `INSERTS`, `SYD Mon2` | prop ≤ 20k tris | Secondary donor; decals (21 packed) excluded — palette risk |
| command-centre | gamer + sc2 | gamer `Group.*` workstation cluster (**candidate — visual review**; audit exposes leaf `Collection 1`, selection by collection hierarchy walk); sc2 `SYD Mon2` monitor array as wall display (**candidate**) | zone-shell ≤ 120k tris | Keeps v1 `sorl-cmd-console`/`evidence-wall`/`workstation` props |
| ai-research | gamer | `Hologram table` (20.9k → ≤8k, scaled ~2.4 m); `Group.*` desks/monitor stations (**candidate — visual review**); gamer `Corridor.floor.grid*` tiles as floor trim | prop ≤ 20k tris | v1 `sorl-server-rack` ×3 unchanged |
| engineering-workshop | office | `Collection 3` (PBR TITANIUM structure, 912 verts), `Collection 5`/`10`/`11` floor plates + glass, `Collection 12`/`13` selective glass/trim — **exclude** `Collection 14` (JBL speakers, `PBR GOLD`, `_DarkGoldenrod_`), `Collection 15` (CAR PAINT furniture), `Collection 20` (cameras/lights) | zone-shell ≤ 120k tris | Titanium/glass materials map cleanly to palette slots |
| bio-research | room63 | `Collection 2` `denseFloorPanel*` decimated → floor/deck panels; `Collection 1` interior panels (**candidate — visual review**) | zone-shell ≤ 120k tris | 88k-vert heroes drive the decimation requirement (Req 3.3) |
| humanoid-bay | gamer + room63 | gamer `Lamp` cluster (`Lamp Base`, `Lamp Arm 1_1/1_2`, `Lamp arm 2/2_2`, `Lamp Connection`, `Lamp Socket`, `Lampshade`, `Lampshade rotator_1/2` ≈ 5.7k verts total) as task lighting props; room63 `Collection 1` wall panels (**candidate**) | prop ≤ 20k tris | Lamp materials `Black glossy`/`Metal shiny` → noir slots |
| robotics-sim | room63 | `Collection 1` modular wall/floor panels (**candidate — visual review**), `Collection 3` small plane trim | zone-shell ≤ 120k tris | SIMULATED badge convention unchanged |
| observation-gallery | room63 + office | room63 `denseFloorPanel` decimates as gallery deck surfacing; office `Collection 12` `Cube.004`/`Cube.015` glass railings (**candidate**) | zone-shell ≤ 120k tris | v1 `sorl-observation-deck` (real-scale, own materials) unchanged |
| Global exclusions | all | beds (`FlexformFeelGoodBed*` 25–50k verts), curtains, apartment shell, all LIGHT/CAMERA/EMPTY/armature objects, `Bandy_TeleRead_*.jpg.*` screen quads (clashing texture decals), Blender UI leftovers | — | Req 2.5; enforced by whitelist + type filter |

Uncertain picks are marked **candidate — visual review** and SHALL NOT be promoted to `LAB_ENV_ASSETS` until the Req 7.2 visual-review artifact approves them; until then the zone keeps its procedural/v1 fallback (Req 2.6).

## Business Process

### Extraction → promotion flow

```mermaid
flowchart TD
    A["Stage donors into assets/feex-sorl/env/incoming/<br/>copy .blend + license docs, write incoming-manifest.json sha256 + PROVENANCE.md"] --> B{"License doc present<br/>and permits redistribution?<br/>(Req 1.2)"}
    B -->|no| X["Exclude donor entirely;<br/>flag in authoring report; no assets derived"]
    B -->|yes| C["env-extraction-map.json entry per asset:<br/>donor, selectors, vertexBudget, materialPolicy, licenseId"]
    C --> D["blender -b extract_feex_sorl_env.py<br/>whitelist duplicate → meters/origin normalize<br/>→ decimate ≤95% budget → palette materials → stage .blend"]
    D --> E{"Every mesh ≤ budget?<br/>extraction-report.json"}
    E -->|over-budget| F["Exclude mesh, record reason over-budget<br/>(Req 6.2); continue"]
    E -->|ok| G["export_feex_sorl_env_glb.py → raw GLBs<br/>+ manifest sidecars"]
    F --> G
    G --> H["optimize_feex_assets.mjs --compress meshopt --texture-compress webp"]
    H --> I["validate_feex_sorl_glbs.mjs<br/>parse/bounds/texture budget"]
    I --> J["verify-feex-sorl-env.mjs:<br/>budgets, sha256, provenance license non-null"]
    J --> K{"All automated gates pass?"}
    K -->|no| L["Do not commit; report asset + failing gate (Req 7.3)"]
    K -->|yes| M["Visual review artifact:<br/>zone screenshots vs noir palette<br/>(avatar-v2 gate pattern)"]
    M --> N{"Owner approves?"}
    N -->|no| O["Iterate extraction-map / materials;<br/>re-run pipeline"]
    N -->|yes| P["Register LAB_ENV_* + SHA256 + PROVENANCE<br/>in one commit; wire verify:feex-sorl:env + release-gate"]
    P --> Q["Runtime: LabEnvAssets via GLTFLoader+MeshoptDecoder;<br/>missing/failed → labeled procedural fallback"]
```

### Interface usage

- `LabEnvAssets` consumes `LAB_ENV_ASSETS[src]` for URLs, `LAB_ENV_ZONE_PLACEMENTS` for zone-shell anchors, `LAB_ENV_CORRIDOR_RUNS[].segments` for corridor instances; all placements resolve through `zoneCenterToScene`/`zoneSizeToScene` exactly like `LAB_ZONE_PROPS`.
- `verify-feex-sorl-env.mjs` consumes `env-extraction-map.json` budgets and cross-checks `LAB_ENV_ASSETS.maxTriangles/maxBytes`, `LAB_ASSET_SHA256` presence, and `LAB_ASSET_PROVENANCE["env-*"]` license/terms non-null.

## Error Handling

| Failure | Detection | Behavior |
| --- | --- | --- |
| Donor `.blend` or license doc missing/unlicensed | Staging step + `licenseId` resolution in extraction map | Exclude all assets from that donor; record exclusion in authoring report (Req 1.2). Pipeline refuses to run an extraction-map entry whose `licenseId` has no verified license record. |
| Whitelist selector matches nothing | Blender stage asserts each selector resolves ≥1 object | Hard fail for that asset with named selector in report — no silent partial extraction. |
| Mesh over vertex budget after decimation | `extraction-report.json` per-mesh vert count vs `vertexBudget` | Exclude mesh (`over-budget`), or exclude whole asset if it is the asset's core; never ship over budget (Req 6.2). |
| GLB fails parse/bounds/texture validation | `validate_feex_sorl_glbs.mjs` | Asset not registered; gate fails with asset path (Req 7.3). |
| Runtime GLB 404/corrupt/load error | `LabPropErrorBoundary` + `isZoneAssetErrored` | Renders `LabPropUnavailable` labeled placeholder; no crash, no unrelated-geometry substitution (Req 5.3). Zone loader streams env assets through the same session cache as props. |
| Manifest/provenance incomplete | `verify:feex-sorl` chain (sha256, provenance, env gates) | Commit blocked; failure names the asset id and gate. |
| Visual review rejection | Review artifact vs noir palette | Asset stays unregistered; extraction-map/materials iterated. |
| Blender binary absent | `author:feex-sorl-env` preflight checks pinned 5.3.1 path | Clear error pointing at `C:\Program Files\Blender Foundation\Blender 5.3\blender.exe`; no fallback to system Blender (version-pinned reproducibility). |

## Testing Strategy

| Layer | Test | Tooling |
| --- | --- | --- |
| Extraction map | Schema validation: every entry has donor, selectors, budgets, `licenseId`; every `licenseId` resolves to a staged license doc | `node --test` style unit test colocated `scripts/authoring/env-extraction-map.test.mjs` (mirrors `sorl-v2-common.test.mjs`) |
| Blender stage | Dry-run extraction against staged donors produces expected object counts, meter-scale dims, and `extraction-report.json` schema | `blender -b` headless in CI-manual step; report diffed against audit-derived expectations |
| GLB validation | Every emitted GLB parses, within triangle/byte budgets, meshopt-decodable | `validate_feex_sorl_glbs.mjs` + `verify-feex-sorl-env.mjs` (new vitest-free node gate in `verify:feex-sorl`) |
| Manifest/runtime | `LAB_ENV_*` entries have sha256 + complete provenance; env ids require non-null license/terms | `verify-feex-lab-provenance.mjs --lab-manifest` + env gate extension |
| Runtime component | `LabEnvAssets` renders placements, falls back on missing GLB, preserves `dpr={[1,2]}` | Vitest + MSW/R3F test colocated `LabEnvAssets.test.tsx` (mirrors existing lab component tests) |
| Visual review | Per-zone screenshot renders vs noir palette checklist (graphite/titanium/aluminium/smoked-glass/white; no gold/amber/neon) | Playwright/manual capture artifact stored under spec dir, owner sign-off recorded as `visualReviewAt` in provenance (avatar-v2 pattern) |
| Regression | Full `npm run verify:feex-sorl`, `npm run typecheck`, `npm run build`, targeted `npx vitest run`, `npm run lint` | DoD per `docs/DEFINITION-OF-DONE.md` |

Environment-bound caveats (declared up front): Blender headless runs, GLB optimization, and visual review require the local toolchain (pinned Blender 5.3.1, `npx gltf-transform`, donor files in Downloads → staged `incoming/`); CI verification covers manifest/gate logic only.
