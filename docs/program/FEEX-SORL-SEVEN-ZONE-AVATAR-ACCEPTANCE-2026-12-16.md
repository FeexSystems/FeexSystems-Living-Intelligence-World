# FEEX-SORL Seven-Zone + Avatar Acceptance Audit

**Audit date:** 2026-12-16  
**Audited ref:** `main` at `87dbb051136e919e3d0262c3f0035da81aade875`  
**Disposition:** NOT ACCEPTED — source-level contracts exist, but the integrated seven-zone environment and embodied interaction lifecycle are not yet proven complete.

## Executive result

The canonical seven-zone registry, AvatarSDK v2 runtime asset, actor navigation rig, zone interaction registry, and a deterministic interaction lifecycle module are present. Existing unit tests cover selected contracts.

This does not establish a finished seven-zone laboratory. The active environment composition has material coverage gaps, and the shared lifecycle module is not wired into the production interaction flow.

## Findings

### F1 — Environment shell coverage is 5/7 (release blocker)

`LAB_ENV_ZONE_PLACEMENTS` registers shell GLBs for:
- command-centre
- humanoid-bay
- robotics-sim
- engineering-workshop
- observation-gallery

There are no zone-shell assets or placements for:
- ai-research
- bio-research

AI research has two prop placements (hologram table and equipment rack) and a corridor module. Bio-research has no environment placement or corridor run in the inspected registry. Both zones have interaction definitions, but an interaction definition is not a rendered environment.

**Required remediation:** author, normalize, license/provenance-check, export and visually review dedicated AI Research and Bio-Research environment assets. Do not substitute retired greybox geometry or unrelated donor props.

### F2 — Atrium and complete circulation composition remain incomplete

The active scene registry describes the active scene as an env-fit GLB composition and explicitly notes that atrium/shell authoring is pending T5. The corridor-run registry has entries for command, AI, robotics, engineering and observation, but not humanoid or bio-research. The observation gallery has four corridor segments. A complete continuous route through all seven zones is not demonstrated by these declarations.

**Required remediation:** finish the authored atrium, door openings, corridor junctions and transitions; reconcile every route segment against the 30 × 30 m floor plan and zone boundaries.

### F3 — Collision proxies do not cover the complete visible prop inventory

The active scene registry declares three collision rectangles. The environment placements include additional door leaf, equipment rack, buffet door and other props. The current navigation code correctly consumes active-scene collision rectangles, but the inspected active-scene registry only declares three. Therefore obstacle avoidance against the full rendered environment is not established.

**Required remediation:** generate collision proxies from the final placed GLB transforms (not hand-maintained estimates), include all blocking props/doors, and validate actor clearance with the 1.690 m avatar and 0.35 m navigation radius.

### F4 — Shared interaction lifecycle exists but is not integrated

`lab-interaction-lifecycle.ts` and its unit tests define requested → navigating → arrived → orienting → inspecting → confirmation/simulation → presenting-result → completed, with cancellation, unreachable and failure terminal states.

Repository search finds lifecycle functions referenced only by their implementation and unit tests. The live `SorlConversationDock` instead coordinates interaction using local pending refs, actor arrival counters, and confirmation state. `HumanoidHeroScene` owns navigation and hotspot selection. This means the advertised single shared lifecycle is not the production source of truth.

**Required remediation:** wire the lifecycle into the actual scene/dock orchestration. One session must own the interaction from request to terminal state. Navigation success/failure, orientation completion, cancellation, confirmation, simulation result, speech completion and unmount must all transition that same session. Prevent stale arrival events from completing a newer interaction.

### F5 — Zone interaction definitions exist for all seven zones

Each zone has at least two entries in `LAB_INTERACTIONS`. OPERATE intents require explicit confirmation and are constrained to the `simulation-only` tool. This is a useful foundation, but registry coverage alone does not prove every action can be triggered, navigated to, completed and surfaced in the UI.

### F6 — Avatar runtime and navigation controller are present

The active character manifest selects AvatarSDK v2. `SovereignCharacter` registers the actor group at the Humanoid Bay staging position. `ActorNavigationRig` uses Recast navigation, damped yaw, arrival callbacks, bounded retry and an unreachable error path.

Automated source tests do not establish actual rendered collision, doorway traversal, route continuity, visual foot contact, animation blending, or correct equipment-facing in the running browser scene.

## Required acceptance sequence

1. Complete the two missing zone environment shells and provenance.
2. Complete atrium, door and corridor continuity.
3. Generate collision proxies from final scene transforms and test all obstacles.
4. Integrate the shared interaction lifecycle into the production scene/dock flow.
5. Add a seven-zone route acceptance suite: avatar staging → each zone → all interaction anchors → observation gallery → return to atrium/staging.
6. Assert for each zone: reachable approach point, collision clearance, arrival, facing, correct semantic animation, zone interaction, result presentation, cancellation and unreachable handling.
7. Run browser E2E with the real GLBs and AvatarSDK v2, capture screenshots/video at each zone, and inspect animation/collision outcomes.
8. Record visual approval and exact commit SHA. Keep production acceptance blocked until all required evidence is attached.

## Guardrails

- Keep the retired scene retired. Do not reactivate greybox/Tripo scene assets.
- Do not invent or mislabel AI/Bio environment assets.
- Do not weaken navmesh clearance or route-failure handling to make tests pass.
- OPERATE remains explicit-confirmation, simulation-only. No physical actuation.
- World Model and Evidence Fabric remain canonical; the 3D scene is a projection.
- Do not claim full seven-zone completion based solely on registry or unit-test coverage.

## Acceptance status

| Area | Status |
|---|---|
| Seven-zone registry | Implemented |
| Interaction definitions for seven zones | Implemented |
| AvatarSDK v2 manifest selection | Implemented |
| Actor navigation controller | Implemented; browser acceptance outstanding |
| Environment shell coverage | **Blocked — 5/7** |
| Atrium/corridor continuity | **Blocked / unverified** |
| Full prop collision coverage | **Blocked / unverified** |
| Shared lifecycle production integration | **Not integrated** |
| Seven-zone browser walkthrough | **Not evidenced** |
| Human visual approval of complete lab | **Outstanding** |

**Decision:** continue engineering on this branch/PR. Do not promote the lab to complete or production-ready until all acceptance criteria above pass on one exact SHA.
