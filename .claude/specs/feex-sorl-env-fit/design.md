# Design Document — feex-sorl-env-fit

**Status:** in-progress
**Updated:** 2026-12-15

## Overview

This design fixes the promoted `feex-sorl-env-assets` defect class: donor GLBs were approved per-asset but never checked as placed scene geometry, so seven zone shells, six props, two corridor modules, and one door leaf shipped at donor scale with no normalization contract. The lab contract is fixed and non-negotiable: 30×30 m footprint, 5.5 m ceiling, seven canonical `LabZoneId`s, Blender `(x,y,z)` → glTF/scene `(x,z,-y)` (`zoneCenterToScene(center) = [center.x, -center.y]`), floor plane `y=0`, actor staging `(0,0,-6.8)`.

Primary design decision: **normalization is baked into GLBs by the offline authoring pipeline, not applied at runtime.** `LabEnvAssetFile` deliberately does **not** gain a `scale`/`targetSize` field. Runtime placement remains only `{ position, rotY }` from `LAB_ENV_ZONE_PLACEMENTS` / `LAB_ENV_CORRIDOR_RUNS`, exactly as `LabEnvAssets.tsx` already renders. This keeps the browser a read model, makes world bounds reproducible from file bytes + registry, and avoids duplicating fit math in React.

Per-kind primary mechanism:

| Kind | Primary mechanism | Why |
| --- | --- | --- |
| `zone-shell` | **Re-export with baked fit transform** from `env-normalization-manifest.json` | Fit is per-axis/inscribe + vertical floor/ceiling normalization + pivot centering; a single runtime `targetSize` cannot express it and would hide the contract in TSX. |
| `corridor-module` | **Re-author + re-export with baked crop/fit/pivot** | The defect is geometric (z-asymmetric local bounds, oversized bay, floor/ceiling wrong). Only author-time crop/normalize produces predictable local bounds for instancing. |
| `prop` | **Re-export with baked uniform target-size + floor/wall pivot** | Requirement 3.1 wants largest-dimension real-world size; baking makes the GLB itself reviewable and lets the same bounds gate verify local and world bounds without runtime scale state. |

Measured defect evidence consumed by this design (`@gltf-transform/core` `NodeIO` + `getBounds`, scene = `listScenes()[0]`):

| Asset | Raw GLB bounds min → max (x,y,z) | Size (x,y,z) | Verdict |
| --- | --- | --- | --- |
| `env-shell-humanoid-bay` | (-9.27,-3.32,-15.71) → (9.27,3.39,4.48) | 18.53 × 6.71 × 20.19 | Re-export; uniform-inscribe XZ, vertical fit |
| `env-shell-robotics-sim` | (-11.98,-4.23,-29.94) → (10.12,2.92,0) | 22.10 × 7.15 × 29.94 | Re-export; uniform-inscribe XZ, vertical fit |
| `env-shell-engineering-workshop` | (-6.41,-4.10,-18.85) → (6.41,4.10,0) | 12.82 × 8.20 × 18.85 | Re-export; uniform-inscribe XZ, vertical fit |
| `env-shell-command-centre` | (-5.53,-2.58,-14.33) → (5.53,2.58,0) | 11.05 × 5.17 × 14.33 | Re-export; uniform-inscribe XZ, vertical fit |
| `env-shell-ai-research` | (-2.17,-0.40,-12.07) → (2.17,0.40,0) | 4.35 × 0.79 × 12.07 | **Re-author attempt, else exclude** — lopsided slice, inscribe coverage ≈32%, anisotropy ≈3.15 |
| `env-shell-bio-research` | (-0.67,-0.57,-9.00) → (0.67,0.57,0) | 1.33 × 1.14 × 9.00 | **Exclude** — sliver, coverage ≈10%, anisotropy ≈10.5 |
| `env-shell-observation-gallery` | (-7.41,-1.92,-5.96) → (7.41,1.92,0) | 14.83 × 3.85 × 5.96 | **Re-author attempt, else exclude** — target band aspect 25.5×2.7 cannot be reached without ≈3.9× anisotropy; v1 `sorl-observation-deck` remains |
| `env-prop-syd-monitors` | (-17.52,-0.03,-7.94) → (17.52,0.03,0) | 35.04 × 0.06 × 7.94 | **Re-author or exclude** — flat cladding slice; must prove height/depth viability or drop |
| `env-prop-equipment-rack` | (-11.05,-0.86,-11.72) → (11.05,0.86,0) | 22.09 × 1.73 × 11.72 | Re-export to 2.2 m largest dim |
| `env-prop-storage-cabinet` | (-8.50,-0.50,-15.89) → (8.50,0.50,0) | 16.99 × 1.00 × 15.89 | Re-export to 2.0 m largest dim |
| `env-prop-buffet-door` | (-0.54,-2.26,-8.89) → (0.54,2.26,0) | 1.07 × 4.51 × 8.89 | Re-export to 2.2 m largest dim + floor pivot |
| `env-prop-hologram-table` | (-1.20,-0.34,-1.89) → (1.20,0.34,0) | 2.40 × 0.69 × 1.89 | Re-export; same size, fix floor pivot |
| `env-prop-lamp-cluster` | (-0.83,-1.03,-1.23) → (0.87,0.95,-0.12) | 1.71 × 1.98 × 1.11 | Re-export; same size, fix floor pivot |
| `env-prop-door-leaf` | (-0.64,-0.92,-2.40) → (0.64,0.92,0) | 1.28 × 1.84 × 2.40 | Re-export; floor pivot; move out of corridor runs into portal placements |
| `env-corridor-module-sc1` | (-4.56,-2.04,-4.09) → (4.56,2.04,0) | 9.12 × 4.08 × 4.09 | **Re-author + re-export** canonical 4.5 × 3.2 × 2.4 m module, floor-center pivot |
| `env-corridor-module-sc2` | (-2.01,-1.03,-14.74) → (1.98,1.05,1.00 public) | ≈4.0 × 2.1 × 15.7 | **Exclude** — unused alternate; cannot fit corridor envelope without equivalent re-author; sc1 is canonical |

Important verifier finding: optimized public GLBs currently use `EXT_mesh_gpu_instancing` (`sorl-env-syd-monitors.glb`, `sorl-corridor-module-sc2.glb`). `getBounds(scene)` ignores instance transforms, so naive bounds are wrong (public syd-monitors measured as a 2×2×2 prototype). The pipeline must optimize env GLBs with `--instance false`; the bounds gate will fail any env GLB that still declares `EXT_mesh_gpu_instancing`.

## Architecture Design

### System architecture diagram

```mermaid
graph TB
    subgraph CONTRACT["Canonical lab contract (read-only)"]
        ZONES["client/lib/lab/lab-zones.ts<br/>7 zones, 30x30x5.5, staging (0,0,-6.8)"]
        NAV["client/lib/lab/lab-navigation.ts<br/>LAB_WALKABLE_RECTS + inspection pads"]
        CAM["client/lib/lab/lab-zone-graph.ts + SorlCameraRig.ts<br/>waypoints, anchor/inspect/follow constants"]
    end

    subgraph AUTHOR["Offline authoring pipeline"]
        MAP["env-extraction-map.json<br/>whitelist selectors + budgets"]
        NORM["env-normalization-manifest.json<br/>NEW: per-asset pivot/fit/target/envelope/tolerances"]
        EXTRACT["extract_feex_sorl_env.py<br/>+ crop + normalization stage"]
        EXPORT["export_feex_sorl_env_glb.py<br/>baked normalized GLB + sidecar"]
        LAYOUT["layout_feex_sorl_corridors.mjs<br/>constraint-solved runs + envelopes + rejected audit"]
        KEEP["scripts/authoring/lib/lab-keepouts.mjs<br/>shared zones/nav/sightlines/staging contract"]
        OPT["optimize_feex_assets.mjs<br/>meshopt+webp, --instance false"]
    end

    subgraph GATE["Verification"]
        ENVV["verify-feex-sorl-env.mjs<br/>+ world-bounds gate, self-test, report"]
        BUDGET["env-glb-budget.mjs<br/>bytes/tris + promote within budget"]
        REVIEW["scripts/capture-env-fit-review.mjs<br/>Playwright anchors + atrium apertures + REVIEW.md"]
    end

    subgraph RUNTIME["Runtime (unchanged transform model)"]
        MAN["lab-manifest.ts<br/>LAB_ENV_ASSETS / ZONE_PLACEMENTS / CORRIDOR_RUNS / SHA256 / PROVENANCE"]
        ENV["LabEnvAssets.tsx<br/>primitive position+rotY only"]
    end

    ZONES & NAV & CAM --> NORM
    ZONES & NAV & CAM --> KEEP
    MAP --> EXTRACT
    NORM --> EXTRACT --> EXPORT --> OPT --> BUDGET --> ENVV
    NORM --> LAYOUT --> MAN
    KEEP --> LAYOUT
    KEEP --> ENVV
    ENVV --> REVIEW --> MAN
    MAN --> ENV
```

### Data flow

```mermaid
flowchart LR
    A["Donor .blend + licenses<br/>(gitignored incoming/)"] --> B["extract_feex_sorl_env.py<br/>whitelist → crop → meters → decimate → palette<br/>→ NORMALIZE per env-normalization-manifest.json"]
    B --> C["staged .blend + extraction-report.json<br/>resolved transform recorded"]
    C --> D["export_feex_sorl_env_glb.py<br/>GLB already in scene-fit local bounds"]
    D --> E["optimize --compress meshopt --texture-compress webp --instance false"]
    E --> F["env-glb-budget.mjs promote within byte/tri budget"]
    F --> G["verify-feex-sorl-env.mjs<br/>local bounds vs manifest + world bounds vs regions"]
    G --> H{"bounds + budgets + provenance green?"}
    H -->|no| I["fix manifest/pipeline/placement; no promotion"]
    H -->|yes| J["in-scene review artifact<br/>anchor/inspect/follow + corridor frames"]
    J --> K{"owner review pass?"}
    K -->|no| I
    K -->|yes| L["atomic commit:<br/>GLBs + LAB_ENV_* + SHA256 + PROVENANCE + manifests"]
    L --> M["LabEnvAssets renders baked GLBs at registry transforms only"]
```

## Component Design

### New machine-readable normalization manifest

**File:** `scripts/authoring/env-normalization-manifest.json` (tracked, canonical fit contract). It is deliberately separate from `env-extraction-map.json`: the extraction map answers "what donor geometry may be used"; the normalization manifest answers "what scene-space bounds/pivot/envelope the result must have". The verifier cross-checks both.

```jsonc
{
  "version": 1,
  "spec": ".claude/specs/feex-sorl-env-fit",
  "coordinateSpace": {
    "runtime": "glTF/R3F Y-up; floor y=0; zoneCenterToScene(center)=[center.x,-center.y]",
    "blenderToGlb": "Blender (x,y,z) -> glTF (x,z,-y)"
  },
  "defaults": {
    "tolerances": {
      "fitEpsilonM": 0.10,
      "centerToleranceM": 0.05,
      "floorEpsilonM": 0.05,
      "localBoundsToleranceM": 0.03,
      "propLargestDimToleranceM": 0.02,
      "maxEnvHeightM": 4.4,
      "ceilingHeightM": 5.5,
      "zoneInsetM": 0.25,
      "zoneShellCoverageMin": 0.55,
      "navClearanceM": 0.60,
      "stagingRadiusM": 0.80,
      "sightlineClearanceM": 0.50
    },
    "pivot": { "type": "floor-center" }
  },
  "protected": {
    "labShell": { "min": [-15, 0, -15], "max": [15, 5.5, 15] },
    "actorStaging": { "position": [0, 0, -6.8], "radiusM": 0.8 },
    "sightlines": [
      { "id": "humanoid-anchor", "camera": [0, 1.7, 3.2], "target": [0, 1.2, -6.8] },
      { "id": "overview-anchor", "camera": [-13.5, 7.2, 10.5], "target": [0, 1.2, -0.5] }
    ],
    "walkableRectsRef": "client/lib/lab/lab-navigation.ts",
    "inspectionPadRef": "client/lib/lab/lab-navigation.ts"
  },
  "zoneContractRef": "client/lib/lab/lab-zones.ts",
  "corridorPolicy": {
    "moduleAsset": "env-corridor-module-sc1",
    "moduleLocalBounds": { "min": [-2.25, 0, -1.2], "max": [2.25, 3.2, 1.2] },
    "edgeStandoffM": 0.60,
    "centralGapM": 1.60,
    "maxSegments": 40,
    "envelopeKinds": ["zone-edge", "atrium-ring", "zone-return", "portal-flank"]
  },
  "assets": [
    {
      "id": "env-shell-command-centre",
      "kind": "zone-shell",
      "zoneId": "command-centre",
      "status": "reexport",
      "output": "env/command-centre/sorl-env-command-centre.glb",
      "pivot": { "type": "floor-center" },
      "fit": {
        "policy": "inscribe-uniform-xz",
        "zoneInsetM": 0.25,
        "vertical": "floor-align-and-cap",
        "maxY": 4.4
      },
      "worldRegion": { "type": "zone-footprint", "zoneId": "command-centre" }
    }
  ]
}
```

Per-asset required fields (Req 5.1): `id`, `kind`, `output` matching the extraction-map output, plus — once the disposition is final — owning `zoneId` or explicit `worldRegion`/`corridorEnvelopeId`, `pivot`, `fit`/`transform` policy, `targetBounds` or `targetLargestDimM`, and `tolerance` overrides. `status` is `pending | reexport | exclude | manifest-only`; `pending` entries are schema-only placeholders used by the tooling commit and require just `id`/`kind`/`output` until the promotion commit flips them final. `exclude` entries must carry `reason` and `evidence` (measured bounds/coverage/anisotropy) so removals are reviewable data, not silent drops.

### Fit policies

- **`inscribe-uniform-xz` (zone shells):** compute the zone target AABB = zone footprint inset by `zoneInsetM` per side (0.25 m), then choose the largest uniform XZ scale `s = min(targetW/currentW, targetD/currentD)` that keeps the shell inside the target AABB. XZ center is translated to the zone center; Y is floor-aligned (`minY → 0`) and capped so `maxY ≤ maxEnvHeightM`. This deliberately avoids anisotropic horizontal stretching: donor aspect mismatch reduces coverage, it does not distort geometry. `zoneShellCoverageMin = 0.55` is the promote/re-author threshold; below it the asset gets one bounded re-author attempt where a plausible donor region exists, and is excluded only when that attempt cannot meet coverage/anisotropy (Req 2.3).
- **`target-largest-dim` (props):** uniform scale so the largest world dimension equals `targetLargestDimM`; then apply declared pivot (`floor-center` default, `wall-mount` only with explicit `mount` data). Placement offsets remain in `LAB_ENV_ZONE_PLACEMENTS`.
- **`corridor-module-fit` (corridor modules):** optional `cropLocal` in the extraction/normalization stage (Blender bisect before decimation), then uniform-or-bounded non-uniform fit to `corridorPolicy.moduleLocalBounds`, floor-center pivot (`minY=0`, XZ centered). For sc1 the crop keeps one end-cap bay of ≈4.5 m length; if the donor cannot produce a clean bay, the module is re-authored from sc2 or excluded — constraints are not relaxed.
- **`exclude`:** no GLB promotion; registry/sha256/provenance/public file removal happens in the same atomic commit; normalization manifest records the measured reason.

### Corridor envelope definition and repositioning

Corridor safety is a **constraint-solved layout**, not hand-placed offsets:

1. `layout_feex_sorl_corridors.mjs` consumes `scripts/authoring/lib/lab-keepouts.mjs` — the single shared implementation of zone footprints, walkable rects/inspection pads, staging sphere, sightline segments, and shell AABB — and generates candidate segment placements on declared edge polylines (`zone-edge`, `atrium-ring`, `zone-return`, `portal-flank`).
2. Each candidate transforms the module's local bounds by `{ offset, rotY }` and is accepted only if its world AABB:
   - stays inside the 30×30×5.5 shell and `maxEnvHeightM`;
   - does not intersect any zone footprint reserved for shells/props beyond `fitEpsilonM` unless the run's declared envelope explicitly allows it;
   - does not intersect `LAB_WALKABLE_RECTS` or inspection pads inflated by `navClearanceM = 0.60` (walkable radius 0.35 + 0.25 margin);
   - does not intersect the actor staging sphere `(0,0,-6.8,r=0.8)`;
   - does not intersect any protected sightline segment inflated by `sightlineClearanceM = 0.50`;
   - respects `centralGapM = 1.60` around each zone's atrium portal/sightline axis so portal flanks never seal the entrance.
3. Accepted candidates are emitted deterministically (edge order → along-edge parameter → rotY) to `assets/feex-sorl/env/staging/corridor-runs.json` and then copied into `LAB_ENV_CORRIDOR_RUNS` only in the atomic promotion commit. Every rejected candidate is written to the same file as `rejected: [{ runId, zoneId, candidate: { offset, rotY }, reason }]` — never silently dropped (Req 4.4/9.5). The normalization manifest records the concrete per-run `envelope` AABB union for the verifier.

Concrete consequence for the known defect: the canonical module becomes 4.5 m long, so standard 9 m zones use two flank modules with a protected central gap instead of one 9.12 m module covering `x≈0`; humanoid-bay/bio-research center zones use `zone-return`/`portal-flank` runs inside non-walkable zone margins rather than atrium-edge modules that cross the `(0,1.7,3.2)→(0,1.2,-6.8)` sightline or the N/S spine; observation-gallery uses side flanks leaving `|x| < centralGap` clear for the gallery sightline and spine.

`env-prop-door-leaf` leaves `LAB_ENV_CORRIDOR_RUNS`: it is a `prop`, placed through `LAB_ENV_ZONE_PLACEMENTS` at declared portal offsets (initially command-centre atrium edge) after normalization. Corridor runs contain only `corridor-module` assets.

### `scripts/authoring/lib/lab-keepouts.mjs` (shared keep-out/contract module)

One implementation consumed by **both** `layout_feex_sorl_corridors.mjs` and `verify-feex-sorl-env.mjs` (no drift between solver acceptance and gate enforcement). It exports the duplicated scene contract plus geometry predicates: `zoneFootprintAABB(zoneId)`, `walkableRects()`/`inspectionPads()` from `lab-navigation.ts` constants (`LAB_WALKABLE_RECTS`, `INSPECTION_PAD_DEPTH=2.6`, `INSPECTION_PAD_HALF_W=1.7`, `INSPECTION_PAD_ATRIUM=2.2`), `STAGING_SPHERE` `(0,0,-6.8,r=0.8)`, `SIGHTLINE_SEGMENTS` from `LAB_WAYPOINTS` (`lab-zone-graph.ts`: `CAM_HEIGHT=3.4`, `ZONE_CAM_DISTANCE=7.0`), `LAB_SHELL` AABB, `pointInAABB`, `aabbIntersectsSphere`, and `aabbIntersectsSegment` (3D segment↔AABB clearance). Parity tests assert these duplicates match the TS sources.

## Data Model

### `env-normalization-manifest.json` asset entry

```ts
interface EnvNormalizationAsset {
  id: string;                         // == LAB_ENV_ASSETS key == extraction-map id
  kind: "zone-shell" | "prop" | "corridor-module";
  status: "pending" | "reexport" | "exclude" | "manifest-only"; // pending = schema placeholder until promotion commit
  zoneId?: LabZoneId;
  output: string;                     // extraction-map output, e.g. env/<zone>/<file>.glb
  worldRegion?:
    | { type: "zone-footprint"; zoneId: LabZoneId }
    | { type: "corridor-envelope"; envelopeId: string }
    | { type: "explicit-aabb"; min: [number,number,number]; max: [number,number,number] };
  pivot?: { type: "floor-center" } | { type: "wall-mount"; mount: { min: [number,number,number]; max: [number,number,number] } }; // required for final statuses
  fit?:
    | { policy: "inscribe-uniform-xz"; zoneInsetM: number; maxY: number }
    | { policy: "target-largest-dim"; largestDimM: number; maxY: number }
    | { policy: "corridor-module-fit"; cropLocal?: { min:[number,number,number]; max:[number,number,number] }; maxY: number };
  targetBounds?: { min:[number,number,number]; max:[number,number,number] }; // local normalized GLB bounds
  tolerance?: Partial<Tolerances>;
  reason?: string;                    // required when status=exclude
  evidence?: { measuredLocalBounds: {min:[number,number,number];max:[number,number,number]}; coverage?: number; anisotropy?: number };
}
```

### Resolved transform record (written to extraction report + GLB sidecar)

```jsonc
{
  "assetId": "env-shell-command-centre",
  "normalization": {
    "policy": "inscribe-uniform-xz",
    "scale": [0.517, 0.517, 0.517],       // uniform XZ; Y uses same uniform scale then floor-align
    "translate": [-0.012, 2.583, 7.162], // Blender-side resolved values recorded for audit
    "crop": null,
    "localBoundsAfter": { "min": [-2.86, 0, -3.70], "max": [2.86, 2.67, 3.70] },
    "manifestHash": "sha256:…"
  }
}
```

The resolved record is evidence, not a second contract: the manifest remains canonical, and the verifier recomputes bounds from GLB + registry rather than trusting the sidecar.

### `corridor-runs.json` (staging artifact)

```jsonc
{
  "version": 1,
  "moduleAsset": "env-corridor-module-sc1",
  "runs": [{ "asset": "env-corridor-module-sc1", "zoneId": "command-centre", "segments": [{ "offset": [-14.2, 0, -0.9], "rotY": 0 }] }],
  "rejected": [{ "runId": "command-centre-atrium-north", "zoneId": "command-centre", "candidate": { "offset": [-10, 0, -1.0], "rotY": 0 }, "reason": "intersects navlane capsule / sightline clearance" }]
}
```

`runs` is copied into `LAB_ENV_CORRIDOR_RUNS` only in the promotion commit; `rejected` stays in staging/report evidence so Req 4.4/9.5 escalations are traceable.

### Registry impact

`LabEnvAssetFile` stays unchanged (`src`, `kind`, `zoneId?`, `maxTriangles`, `maxBytes`). No runtime scale field is added. `LAB_ENV_ZONE_PLACEMENTS` / `LAB_ENV_CORRIDOR_RUNS` are updated to the constraint-solved placements; `LAB_ASSET_SHA256` and `LAB_ASSET_PROVENANCE` are regenerated for every re-exported GLB and removed for excluded assets in the same commit (Req 7, 8.3). Provenance keeps `license`/`terms` unchanged and non-null; `retargetScript` gains the normalization manifest/pipeline names; `visualReviewAt` is updated only after the in-scene review gate passes (Req 7.3).

## Tolerance values (derived)

| Tolerance | Value | Derivation |
| --- | ---: | --- |
| `fitEpsilonM` | 0.10 m | AABB-vs-silhouette + meshopt quantization slack; <1.2% of a 9 m zone. |
| `centerToleranceM` | 0.05 m | Baked normalization should be exact; allows quantization residue only. |
| `floorEpsilonM` | 0.05 m | LabEnvironment floor top is `y=0` (slab center −0.15, thickness 0.3); 5 cm hides donor floor unevenness without visible floating. |
| `localBoundsToleranceM` | 0.03 m | `KHR_mesh_quantization`/meshopt residue on normalized local bounds. |
| `propLargestDimToleranceM` | 0.02 m | Req 3.1 real-world size check. |
| `zoneInsetM` | 0.25 m per side | Keeps shell AABB off conceptual zone boundary; standard 9×8 zone target = 8.5×7.5 m, 9×6 = 8.5×5.5 m, gallery = 25.5×2.7 m. |
| `zoneShellCoverageMin` | 0.55 | Below this the inscribed shell is a stray slice, not room dressing (ai≈0.32, bio≈0.10, gallery≈0.25 fail; command≈0.68, engineering≈0.60, humanoid≈0.59, robotics≈0.65 pass pending review). |
| `maxEnvHeightM` | 4.4 m | Ceiling is 5.5 m; procedural truss bottom chord/hangers occupy roughly y 4.56–5.39, so env assets cap at 4.4 m to clear overhead steel by ≈0.16 m and stay far below the 5.5 m shell. |
| `navClearanceM` | 0.60 m | Recast `walkableRadius = 0.35` (`lab-navigation.ts`) + 0.25 m visual margin. |
| `stagingRadiusM` | 0.80 m | Actor footprint plus inspection/desired-yaw margin around `LAB_HUMANOID_STAGING`. |
| `sightlineClearanceM` | 0.50 m | Half the smallest inspect distance (`INSPECT_DIST = 3.4`) is too large; 0.5 m preserves a readable corridor without forbidding edge cladding. Applied as 3D segment↔AABB clearance. |
| `centralGapM` | 1.60 m | Wider than N/S spine ` | x | <0.8` plus nav clearance and the humanoid sightline ` | x | <0.5`; guarantees a clear portal axis. |

## Verification gate extension (`verify-feex-sorl-env.mjs`)

### World-bounds computation

For every `LAB_ENV_ASSETS` entry the gate now:

1. Resolves `src` → `public/models/feex-sorl/env/**.glb`; parses with `@gltf-transform/core` `NodeIO` + `ALL_EXTENSIONS` + `MeshoptDecoder` (meshopt) and fails on `EXT_mesh_gpu_instancing` (bounds would be prototype-only).
2. Computes local bounds via `getBounds(scene)`; compares to manifest `targetBounds`/fit policy within `localBoundsToleranceM`.
3. Parses `LAB_ENV_ZONE_PLACEMENTS` and `LAB_ENV_CORRIDOR_RUNS` **including offsets and rotY** (current regex parsers only count segments — they are upgraded or replaced by a shared manifest parser).
4. Computes world AABB = local bounds transformed by placement. Zone placements use `zoneCenterToScene(zone.center)+offset`; corridor segments use absolute `offset`. Yaw rotation transforms the 8 AABB corners (exact for yaw).
5. Checks the world AABB against the manifest `worldRegion`/envelope plus protected volumes:
   - zone-footprint assets: inside zone AABB + `fitEpsilonM`, not intersecting other zone footprints or the central atrium band beyond tolerance;
   - corridor assets: inside declared corridor envelope, outside lab shell violations, outside walkable rects/inspection pads inflated by `navClearanceM`, outside staging sphere, outside sightline segments inflated by `sightlineClearanceM` — all computed through `scripts/authoring/lib/lab-keepouts.mjs`, the same module the corridor solver consumes;
   - all assets: `minY ≥ -floorEpsilonM`, `maxY ≤ maxEnvHeightM` (and ≤5.5 shell), inside lab shell unless manifest declares an explicit outside region.
6. Fails non-vacuously if any registered asset lacks a manifest entry, manifest entry lacks a registered asset (except `status:"exclude"` tombstones), GLB is missing/unparseable, or bounds cannot be computed.

### Pending-disposition window

The manifest schema and this gate may land before dispositions are final. While any asset has `status:"pending"`, the world-bounds layer emits `note: normalization dispositions pending — bounds gate dormant` and skips only those pending assets; schema, sha256, provenance, byte/triangle, and staging checks still run. The gate fully activates when no `pending` entries remain — i.e. in the same atomic commit that flips dispositions to `reexport`/`exclude`/`manifest-only` and updates GLBs/registry. This keeps every intermediate commit green without weakening the final gate.

### Known-bad self-test

`--self-test` gains a bounds-gate fixture `scripts/verify-feex-sorl-env.knownbad.json` containing the measured pre-fix records above plus the pre-fix placements/runs. It must fail and name **all 16** violating assets: `env-shell-command-centre`, `env-shell-ai-research`, `env-shell-engineering-workshop`, `env-shell-humanoid-bay`, `env-shell-robotics-sim`, `env-shell-bio-research`, `env-shell-observation-gallery`, `env-prop-door-leaf`, `env-prop-syd-monitors`, `env-prop-hologram-table`, `env-prop-lamp-cluster`, `env-prop-equipment-rack`, `env-prop-storage-cabinet`, `env-prop-buffet-door`, `env-corridor-module-sc1`, `env-corridor-module-sc2`. The fixture is static data (bounds injected, bad GLBs not required on disk); a `--known-bad-dir <path>` mode may point at preserved pre-fix GLBs for a real-parse proof, while CI uses the committed fixture so the gate is non-vacuous without shipping bad bytes.

### Report format

The gate writes `assets/feex-sorl/env/env-bounds-report.json` (tracked evidence) and prints violations as:

```text
FAIL env-shell-humanoid-bay zone-footprint: measured world bounds min(-14.77,-3.32,-20.31) max(14.77,3.39,-3.89) exceed region min(-4.5,0,-11.3) max(4.5,4.4,-5.9) by fitEpsilon 0.10 (constraint=zone-footprint, assetId=env-shell-humanoid-bay)
```

Existing triangle/byte/provenance/sha256 checks are preserved unchanged (Req 6.4).

## Business Process

### Re-fit and promote flow

```mermaid
flowchart TD
    A["Author env-normalization-manifest.json<br/>+ shared scene contract + parity tests"] --> B["Update extraction map selectors/crop<br/>and layout_feex_sorl_corridors.mjs solver"]
    B --> C["extract → normalize → export → optimize(--instance false) → budget"]
    C --> D["verify-feex-sorl-env.mjs<br/>local+world bounds, protected volumes, self-test"]
    D --> E{"automated gates green?"}
    E -->|no| F["iterate manifest/pipeline/placement;<br/>no commit"]
    E -->|yes| G["capture in-scene review artifact<br/>per zone + corridor run + sightline/nav checks"]
    G --> H{"owner visual review pass?"}
    H -->|no| F
    H -->|yes| I["atomic promotion commit:<br/>candidate GLBs + LAB_ENV_* + SHA256 + PROVENANCE + manifests + report"]
    I --> J["verify:feex-sorl non-vacuous green;<br/>release-gate green; DoD sweep"]
```

### In-scene review capture (Req 8.1)

Before the atomic promotion commit, `scripts/capture-env-fit-review.mjs` (new Playwright script; `playwright`/`@playwright/test` are already dev dependencies) produces the review artifact:

- **Surface:** the FEEX lab lives in landing Scene 01 — `data-testid="humanoid-hero"` / `id="humanoid-hero"` on `/` (`client/landing/scenes/HumanoidHeroScene.tsx`), **not** `/world` (`/world` is the Spatial World galaxy). The script opens `/`, ensures the `humanoid-hero` scene is active (`scene-controller-item-humanoid-hero` if needed), waits for the LAB dock + model-ready state, then drives the same DOM LAB pills the visitor uses (`button` accessible names beginning `LAB <mode.label>`, mapping mode→node via `LAB_MODE_TO_NODE`) so captures reflect the real `SorlCameraRig`/actor path rather than a synthetic camera.
- **Shot list:** one anchor shot per `LAB_WAYPOINTS` node (`overview`, `humanoid`, and the seven zone ids) plus atrium-aperture shots for each accepted corridor run — framed from the facing zone waypoint or `LAB_ATRIUM_TRANSIT` (`position [0,4.5,6.5]`, `target [0,1.0,0]`) so portal flanks, the staging sphere `(0,0,-6.8)`, and the humanoid anchor sightline are all covered.
- **Output:** `artifacts/env-fit-review/<UTC-date>/` with `zone-<nodeId>.png`, `anchor-<nodeId>.png`, `atrium-<runId>-<n>.png`, and a committed `REVIEW.md` checklist (per-zone footprint/floor/ceiling/atrium-bleed; per-run envelope/staging/sightline; noir palette unchanged because normalization is rigid transform only).
- **Ordering:** automated bounds/budget/provenance gates must be green first; any fit/occlusion/sightline/palette defect → fix + re-verify + re-capture before commit (Req 8.2). Capture is environment-bound when browser binaries/dev server are unavailable; the promotion commit records the artifact path or an explicit environment-bound caveat.

### Asset disposition (16 promoted assets)

| Asset | Disposition | Mechanism |
| --- | --- | --- |
| `env-shell-command-centre` | retain | re-export `inscribe-uniform-xz` |
| `env-shell-engineering-workshop` | retain | re-export `inscribe-uniform-xz` |
| `env-shell-humanoid-bay` | retain, review-risk | re-export `inscribe-uniform-xz`; coverage ≈0.59, must pass in-scene review or be excluded next iteration |
| `env-shell-robotics-sim` | retain | re-export `inscribe-uniform-xz` |
| `env-shell-ai-research` | **re-author attempt, else exclude** | one bounded donor-region carve; promote only if inscribe coverage ≥0.55 without anisotropy, otherwise registry/public/sha/provenance removal; reason: slice, coverage ≈0.32, anisotropy ≈3.15 |
| `env-shell-bio-research` | **exclude** | registry/public/sha/provenance removal; reason: sliver, coverage ≈0.10 |
| `env-shell-observation-gallery` | **re-author attempt, else exclude** | one bounded wider-band carve; promote only if the 25.5×2.7 target is reachable without ≈3.9× anisotropy, otherwise removal; v1 `sorl-observation-deck` remains |
| `env-corridor-module-sc1` | retain | re-author crop + re-export canonical module |
| `env-corridor-module-sc2` | **exclude** | unused alternate; registry/public/sha/provenance removal |
| `env-prop-door-leaf` | retain | re-export floor pivot; move from corridor runs to zone placements |
| `env-prop-syd-monitors` | re-author or exclude | only promote if re-author yields height ≥1.2 m and depth ≥0.15 m at target size; otherwise exclude as flat cladding |
| `env-prop-hologram-table` | retain | re-export floor pivot, target 2.4 m |
| `env-prop-lamp-cluster` | retain | re-export floor pivot, target 1.6 m |
| `env-prop-equipment-rack` | retain | re-export floor pivot, target 2.2 m |
| `env-prop-storage-cabinet` | retain | re-export floor pivot, target 2.0 m |
| `env-prop-buffet-door` | retain | re-export floor pivot, target 2.2 m |

### Commit sequencing (pending-disposition window)

- **P1 tooling commit:** land `env-normalization-manifest.json` with every asset `status:"pending"`, `scripts/authoring/lib/lab-keepouts.mjs`, solver/gate/capture changes, and tests. The bounds layer is dormant (note emitted), so this commit is green with the still-bad promoted GLBs.
- **P2 re-author attempts (staging-only):** bounded carve attempts for `env-shell-ai-research` and `env-shell-observation-gallery`; `env-shell-bio-research` is excluded outright. No committed registry/GLB change unless a carve produces a promotable candidate.
- **P3a normalize + stage:** run extraction/normalization/export/optimize/budget for final candidates; keep everything in staging/working tree.
- **P3b review gate:** run `verify-feex-sorl-env.mjs` green, then `scripts/capture-env-fit-review.mjs` → `artifacts/env-fit-review/<UTC-date>/` + `REVIEW.md`; owner sign-off required.
- **P3c atomic promotion commit:** flip manifest dispositions to final (`reexport`/`exclude`), promote GLB bytes, update `LAB_ENV_ASSETS`/`LAB_ENV_ZONE_PLACEMENTS`/`LAB_ENV_CORRIDOR_RUNS`, regenerate `LAB_ASSET_SHA256`/`LAB_ASSET_PROVENANCE`, delete excluded public GLBs, and land `env-bounds-report.json` + corridor `rejected` audit — one commit, gate now fully active.

## Error Handling Strategy

| Failure | Detection | Behavior |
| --- | --- | --- |
| Manifest/registry drift | verifier bidirectional asset-id check | Fail naming asset id; no commit. |
| GLB missing/unparseable/instanced | bounds gate GLB parse + extension check | Fail non-vacuously; honest fallback remains runtime behavior but promotion blocked. |
| Shell cannot inscribe ≥55% coverage without anisotropy | normalization report + bounds gate | Exclude or re-author; never promote distorted slice (Req 2.3, 9.5 escalate if unresolved). |
| Corridor candidate intersects walkable/sightline/staging | layout solver + bounds gate | Reject candidate; try alternate edge/flank/rotY; if no layout satisfies constraints, shorten run or re-author module — never relax tolerances silently (Req 4.4). |
| Re-export changes bytes | sha256 mismatch | Regenerate `LAB_ASSET_SHA256` in same commit; gate compares file bytes. |
| Visual review finds fit/occlusion/sightline/palette defect | in-scene artifact verdict | Correct asset/placement, re-run automated gates, re-review before commit (Req 8.2). |
| Blender/toolchain absent | existing preflight | Fail with pinned Blender 5.3.1 path; CI gates remain node-side. |

## Testing Strategy

| Layer | Test | Tooling |
| --- | --- | --- |
| Manifest schema | `pending` entries need only id/kind/output; final entries have id/kind/status/output/region/pivot/fit/tolerance; excludes have reason+evidence; zone ids canonical; manifest↔extraction-map outputs agree | `node --test`/`vitest` colocated `env-normalization-manifest.test.mjs` |
| Scene contract parity | `scripts/authoring/lib/lab-keepouts.mjs` zone/nav/sightline/staging constants match `lab-zones.ts`, `lab-navigation.ts`, `lab-zone-graph.ts`, `SorlCameraRig.ts` constants and are consumed by both solver and gate | vitest parity test parsing TS sources or importing via test project |
| Corridor solver | emitted runs satisfy `LabEnvCorridorRun`, ≤40 segments, inside envelopes, clear staging/walkable/sightlines; `rejected[]` audit present with reasons; golden snapshot | `layout_feex_sorl_corridors.test.mjs` extension |
| Bounds gate | dormant while any manifest status is `pending`; when final: local bounds vs manifest; world bounds vs zone/corridor/shell/vertical/sightline/navmesh; non-vacuous empty vs populated vs known-bad fixture naming all 16 pre-fix assets | `verify-feex-sorl-env.mjs --self-test` + targeted `node scripts/verify-feex-sorl-env.mjs` |
| Runtime | `LabEnvAssets` still renders placements with no scale field; missing GLB fallback unchanged; corridor runs only contain corridor modules | `LabEnvAssets.test.tsx` |
| Regression | `npm run typecheck`, targeted `npx vitest run`, `npm run build`, `npm run lint`, `npm run verify:feex-sorl`, `release-gate.mjs` | DoD |
| Visual | `scripts/capture-env-fit-review.mjs` captures per-`LAB_WAYPOINTS` anchor + atrium apertures on landing Scene 01 (`/`, `humanoid-hero`) vs noir palette + fit checklist; artifacts + `REVIEW.md` under `artifacts/env-fit-review/<UTC-date>/`; owner sign-off → `visualReviewAt` | Playwright/dev-server artifact before promotion |

Environment-bound caveats: Blender headless re-extraction, gltf-transform optimize, and in-scene captures require the local toolchain and donor staging; CI verifies manifest/gate logic and committed GLB bounds only.

## Open risks for tasks/design review

- Humanoid-bay inscribe coverage ≈0.59 is close to the 0.55 floor; if in-scene review reads it as a stray slice, the honest outcome is exclusion, not relaxation.
- `env-prop-syd-monitors` may be unfixable from the current `SYD Mon2` selection; the manifest must be allowed to exclude it without failing the spec.
- Corridor `zone-return` placement for center zones is new layout surface; the solver must prove navmesh/sightline clearance mechanically before promotion.
- Dynamic `follow`/`inspect`/`engage` camera volumes are only approximated by static waypoint sightlines + walkable/staging volumes; in-scene review remains the final check.

## Judge review notes

- `zoneShellCoverageMin = 0.55` is an **ad hoc** promote/re-author threshold, not a measured contract constant. `env-shell-humanoid-bay` at ≈0.59 coverage is borderline; the honest outcome may still be exclusion if in-scene review reads it as a stray slice rather than room dressing.
- The canonical corridor module dimensions (`4.5 × 3.2 × 2.4 m`, floor-center pivot) are **asserted, not proven**: they depend on the sc1 donor producing a clean ≈4.5 m end-cap bay crop. Crop feasibility is environment-bound until Blender re-extraction runs; if the crop fails, sc2 re-author or module exclusion is the fallback, never relaxed constraints.
- The protected sightline set intentionally covers the two anchor-critical segments — `LAB_WAYPOINTS.humanoid` `(0,1.7,3.2) → (0,1.2,-6.8)` and `LAB_WAYPOINTS.overview` `(-13.5,7.2,10.5) → (0,1.2,-0.5)`. Interpretation for Req 4.3: "anchor camera sightline corridor" is satisfied by these protected volumes plus walkable/staging keep-outs **unless the spec owner expands scope** to every dynamic `follow`/`inspect`/`engage` camera volume.
