# SORL Scene Architecture — lab scene registry, host, and retirement contract

**Status:** in-progress · **Updated:** 2026-12-16 · **Spec:** `FEEX-SORL-REFINEMENT-LLMS-v2`

## Canonical registry

`client/lib/lab/lab-scene-registry.ts` is the single source of truth for which lab
scene is mounted. `getActiveLabScene()` enforces **exactly one** `status:"active"`
entry (unit-tested). Scene retirement is a registry status flip, never a code
delete.

| id | version | status | renderer |
| --- | --- | --- | --- |
| `sorl-greybox-tripo` | 1.0.0 | active | `LabSceneHost` → procedural shell + zone props + env overlay |
| `sorl-master-v2` | 2.0.0 | candidate | none yet — `LabSceneHost` returns `null` for unimplemented scenes |

Rollback checkpoint: annotated tag `lab-scene/v1-greybox-tripo` + branch
`rollback/lab-scene-v1-greybox-tripo` at the pre-retirement HEAD.

## Mount composition (`client/landing/components/humanoid/HumanoidStage.tsx`)

Inside the lab branch of `StageContent`, **shared systems stay outside the
scene host** so scene swaps cannot change actor/camera behaviour:

- `SovereignCharacter` (AvatarSDK v2 GLB)
- `ActorNavigationRig`
- `SorlCameraRig`
- `DrawCallProfiler`

`LabSceneHost` mounts only scene-specific dressing for the active registry
entry: `LabEnvironment`, `LabZoneSet` (which includes `LabEnvAssets`),
`LabAtmosphere`, `LabPhysicsProps`, `LabPatrolAgents`.

## Error isolation (D8 fix)

- `LabPhysicsErrorBoundary` — physics props.
- `LabSubsystemErrorBoundary` — atmosphere and patrol agents.
- Per-zone `LabSubsystemErrorBoundary` around `LabZoneAmbienceLayer` in
  `LabZoneSet.tsx`.

A subsystem failure degrades to its own fallback; it cannot surface as
"CHARACTER UNAVAILABLE".

## Patrol state (D7 fix)

`LabPatrolAgents` re-initialises module-level drone state on every mount and
clears `path`/`pathPending`/`group` on unmount (Strict Mode + route remounts).

## Navigation collision contract (C1 / T4)

`client/lib/lab/lab-navigation.ts` carves prop footprints out of
`LAB_WALKABLE_RECTS` before Recast rasterisation.

- `labManifestObstacleRects()` — the greybox scene's `prop-manifest` provider
  (prop GLB footprints + procedural workstations).
- `labObstacleRects()` — resolves through `getActiveLabScene().collisionSource`:
  - `prop-manifest` → manifest rects (current active scene)
  - `scene-proxies`/`procedural` → declared `collisionSource.obstacles`
  - `pending` → empty (honest: no obstacles until proxies exist)

`sorl-master-v2` collisionSource is `pending` — a draft proxy set exists at
`assets/feex-sorl/env/collision-proxies.candidate.json` (3 obstacle rects
from promoted env GLBs); named `COL_`/`UCX_` proxies still to be authored
(spec F4).

## Preserved contracts

- `client/lib/lab/lab-zones.ts` — seven zone IDs, centres, footprints, shell.
- `client/lib/lab/lab-world-model.ts` — World Model/evidence projection.
- `client/lib/lab/lab-zone-graph.ts`, `actor-*`, `SorlConversationDock`.
- `verify-no-duplicate-humanoid-canvas.mjs`,
  `verify-no-physical-actuation-surface.mjs` invariants.

## Retirement sequence (spec §4)

R1 registry ✅ · R2 host + boundaries ✅ · R4 flip **blocked** on G5–G8 ·
R3 move old scene to `_retired` · R5 remove old preloads · R6 update tests ·
R7 retirement report. Rollback = flip two registry statuses or check out the
tag.
