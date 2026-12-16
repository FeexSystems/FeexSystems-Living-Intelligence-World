# SORL Runtime Integration — FEEX-SORL-REFINEMENT-LLMS-v2

**Status:** draft · **Updated:** 2026-12-16 · **Scope:** how `sorl-master-v2`
mounts inside the Sovereign `/world` lab runtime once authored (T5+).

## 1. Mount point

`client/landing/components/humanoid/HumanoidStage.tsx` renders
`<LabSceneHost scene={getActiveLabScene()} />` for the lab branch. Shared
systems stay **outside** the host and are scene-agnostic:

- `SovereignCharacter` (AvatarSDK v2 persona, 1.690 m)
- `ActorNavigationRig`, `SorlCameraRig`, `DrawCallProfiler`
- World Model projection (`lab-world-model.ts`), zone graph, conversation
  dock — untouched by scene swaps

`LabSceneHost` (`client/components/sovereign/lab/LabSceneHost.tsx`) renders
only the active scene's dressing:

| Subsystem | Greybox (active) | master-v2 (candidate) |
|---|---|---|
| Shell/environment | `LabEnvironment` (procedural) | authored shell GLB(s) |
| Zone dressing | `LabZoneSet` + `LabEnvAssets` | zone GLBs per `LAB_ENV_ZONE_PLACEMENTS` |
| Corridors | `LAB_ENV_CORRIDOR_RUNS` segments | same registry, solver-v2 runs |
| Atmosphere | `LabAtmosphere` in error boundary | same component, retuned params |
| Physics props | `LabPhysicsProps` in `LabPhysicsErrorBoundary` | same |
| Patrol agents | `LabPatrolAgents` in error boundary | same; D7 reset on unmount |

Unimplemented scenes return `null` — the registry is the single switch.

## 2. Registry contract

`client/lib/lab/lab-scene-registry.ts`:

- `LabSceneStatus`: `active | retired | candidate`; `getActiveLabScene()`
  enforces **exactly one** active.
- `collisionSource.kind`: `prop-manifest | scene-proxies | procedural |
  pending` — `labObstacleRects()` in `lab-navigation.ts` resolves through
  it, so nav obstacles follow the active scene without code changes.
- `sorl-master-v2` currently: `collisionSource.kind = "pending"` with a
  draft proxy set at `assets/feex-sorl/env/collision-proxies.candidate.json`
  (3 obstacle rects generated from promoted env GLBs by
  `scripts/authoring/build_sorl_collision_proxies.mjs`). F4 requires named
  `COL_`/`UCX_` proxies authored in the master `.blend`.

## 3. Asset payload path

Promoted env assets are the v2 base layer (env-fit `2bfdb5c`):

- 5 zone shells + 6 props + 1 corridor module (sc1) + door leaf —
  `LAB_ENV_ASSETS` / `LAB_ENV_ZONE_PLACEMENTS` / `LAB_ENV_CORRIDOR_RUNS`
- sha256-pinned in `LAB_ASSET_SHA256`; provenance in
  `LAB_ASSET_PROVENANCE` (visualReviewAt 2026-12-16)
- Master-scene authoring adds: authored 30×30×5.5 shell, atrium dressing,
  corridor threshold treatment, collision proxies, per-zone GLB exports
  (F1: no monolithic scene file)

## 4. Honesty classes (spec §5.4)

Every placed prop carries `DECORATIVE | SIMULATED | INTERACTIVE |
LIVE_CONNECTED` in `SORL_ASSET_MANIFEST.json` (`equipmentClass` field).
The runtime HUD/evidence panel reflects the class via the existing
SIMULATED/UNAVAILABLE evidence classes in `lab-world-model.ts`. No
fabricated telemetry; no prop implies operational capability without a
canonical World Model entity + evidence reference.
`verify-no-physical-actuation-surface.mjs` must keep passing.

## 5. Retirement wiring (R3–R7, after G5–G8)

1. `sorl-greybox-tripo` → `retired` (+ `retiredAt`, `retiredReason`,
   `replacedBy`); `sorl-master-v2` → `active` — one-line registry flip.
2. Old-scene components move behind the registry (`_retired` import
   boundary); no `useGLTF.preload` of retired assets in the active path.
3. Tests rewritten for new prop positions; registry tests (G3) already
   exist (`lab-scene-registry.test.ts`, `LabSceneHost.test.tsx`).
4. `SORL_SCENE_RETIREMENT_REPORT.md` records commit SHA, tag, rollback.
5. Rollback = flip the two statuses or `git checkout
   lab-scene/v1-greybox-tripo`; rehearsed once in preview (G-ROLL).

## 6. Anti-leak checklist (spec §4.4) — applies at flip time

- No old fog/lights/post-processing mounted beside the new atmosphere.
- No `LabEnvironment`/retired component imported from active code
  (grep + lint rule).
- Exactly one environment root in the Canvas scene graph (assert by
  counting named roots in a test).
- `verify-no-duplicate-humanoid-canvas.mjs` keeps passing.
- Stale lab thumbnails in `docs/`/`public/` replaced or marked archival.
