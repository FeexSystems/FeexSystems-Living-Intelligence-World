# Design Document

**Status:** draft
**Updated:** 2026-12-09

## Overview

This design converts the 46 approved requirements of `requirements.md` into an implementation architecture for hardening the FEEX-SORL experience surface: the AvatarSDK character pipeline, the embodied laboratory embedded in landing Scene 01 (`client/landing/scenes/HumanoidHeroScene.tsx` + `client/components/sovereign/lab/*` + `client/lib/lab/*`), and the 12-scene cinematic landing page.

The design is **contract-first**: five stable interfaces are fixed before component work — the `LabInteraction` registry (Req 32), the semantic-event clip controller on `actor-state-machine.ts` (Reqs 29–31), the provider-neutral `VoiceRuntime`/`SorlVoiceFrame` contract (Reqs 35–37), the asset-provenance schema extension (Reqs 3, 5, 8), and the CI/release-gate contract (Reqs 1, 40, 41). The work is organized as a **migration-safe, four-phase rollout** because every change touches a live cinematic surface:

- **P0 — Non-visual hardening**: CI wiring, manifest provenance, character-runtime bug fixes, DPR/preload corrections, disclosure and doc guards, clip-library contract extension, interim viseme timing fix, and all new unit/E2E test scaffolding that has no visual effect. Rollback is a plain revert.
- **P1 — Laboratory robustness + interaction contracts**: per-prop error boundaries, navigator/navmesh timeouts, adaptive DPR, draw-call budget work, zone-aware asset loading, the `LabInteraction` contract, and the extended deterministic clip controller. Additive or internally-scoped changes.
- **P2 — IA consolidation + motion grammar + voice contract**: retire the three `fx-*` scene entries, consolidate controls into a single conversation dock, add the "engage" camera mode, land the `ConversationRuntime`/`VoiceRuntime` contract with the labeled text-estimated fallback, and complete knowledge-governance labels. These change what the user sees; each is independently revertible and content is re-homed, never deleted early.
- **P3 — Gated evaluations + release gate**: voice-runtime spike (LiveKit first, Pipecat fallback), character-pipeline roadmap records, asset dedupe/LFS decision, license/terms review gate, quantified perf verification, and the full release-gate chain.

Cross-cutting invariants the design must preserve (Requirements 23–25, 9): exactly one humanoid `<Canvas>` (verified by `scripts/verify-no-duplicate-humanoid-canvas.mjs`); `dpr` clamped to `[1, 2]` on every canvas; GLSL transform plugins registered in **both** `vite.config.ts` (`glslPlugin()`) and `vitest.config.ts`; `aiService`/provider-neutral endpoints only (`/api/world-model/navigator` is already provider-neutral server-side); World Model remains the canonical read source; SIMULATED / NOT CONNECTED / TEXT-ESTIMATED / PROCEDURAL disclosures preserved; no physical actuation surface (`scripts/verify-no-physical-actuation-surface.mjs` must keep passing).

## Architecture Design

### System context

```mermaid
graph TD
    Visitor[Visitor browser] --> Landing[Landing page client/landing]
    Landing --> Registry[landingAssets registry]
    Landing --> FeexLab[FeexLabContext store]
    Landing --> Stage[HumanoidStage single Canvas]
    Stage --> Scene01[HumanoidHeroScene DOM overlay]
    Scene01 --> Dock[SorlConversationDock]
    Scene01 --> LabNav[useLabNavigation hook]
    Stage --> Char[SovereignCharacter HumanoidModel]
    Stage --> Zones[LabZoneSet LabEnvironment]
    Stage --> Rig[ActorNavigationRig]
    Stage --> Cam[SorlCameraRig]
    Stage --> Patrol[LabPatrolAgents]
    Dock --> NavAPI[/api/world-model/navigator/]
    NavAPI --> WM[World Model services]
    WM --> Evidence[Evidence Fabric provenance]
    Char --> GLB[AvatarSDK contract-rig GLB]
    Zones --> Props[LabZoneProps zone GLBs]
    Rig --> NavMesh[lab-navigation navmesh query]
    Cam --> Waypoints[LAB_WAYPOINTS registry]
    Patrol --> NavMesh
```

### Runtime module map (new and modified)

```mermaid
graph LR
    subgraph DOM layer
        Dock[SorlConversationDock]
        Scene[HumanoidHeroScene]
        Controller[SceneController]
        HUD[FeexLab HUD]
    end
    subgraph State buses
        ActorRT[labActor runtime singleton]
        SpeechBus[speechLevel bus]
        VisemeBus[viseme sequencer]
        FeexStore[feex-lab-state reducer]
    end
    subgraph Canvas layer
        Model[HumanoidModel mixer + morphs]
        NavRig[ActorNavigationRig]
        CamRig[SorlCameraRig engage mode]
        ZoneProps[LabZoneProps boundary per prop]
        ZoneLoader[zone asset loader cache]
    end
    subgraph Contracts lib
        Contracts[lab-contracts LabInteraction]
        AnimCtl[actor-state-machine semantic events]
        Manifest[lab-manifest provenance]
        ZonesReg[lab-zones LAB_ZONES]
        NavLib[lab-navigation]
        VoiceContract[voice-contract VoiceRuntime]
    end
    Scene --> Dock
    Scene --> StageProps[HumanoidStage lab prop]
    Dock -->|navigator POST + AbortSignal| NavAPI[/api/world-model/navigator/]
    Dock -->|zone intent| Scene
    Scene -->|requestActorNavigate| ActorRT
    ActorRT --> NavRig
    NavRig -->|findLabPathCached| NavLib
    NavRig -->|arrivalCount| Dock
    Dock -->|startVisemeSequence| VisemeBus
    Model -->|sampleViseme| VisemeBus
    Model -->|getSpeechLevel| SpeechBus
    ZoneProps --> ZoneLoader
    ZoneLoader -->|useGLTF| PropsGLB[zone prop GLBs]
    CamRig -->|reads| ActorRT
    CamRig -->|reads| FeexStore
    AnimCtl -->|semantic events| Model
    Contracts -->|per-station spec| ZoneProps
    Manifest -->|src null until sha256 verified| ZoneLoader
    ZonesReg --> Contracts
    VoiceContract -.->|P2 contract only| Dock
```

### Data flow — conversation turn

```mermaid
sequenceDiagram
    participant U as Visitor
    participant D as SorlConversationDock
    participant A as Navigator API
    participant R as labActor runtime
    participant N as ActorNavigationRig
    participant C as SorlCameraRig
    participant M as HumanoidModel
    U->>D: submit text or transcript
    D->>A: POST navigator query context history
    alt success within 10s
        A-->>D: normalized answer provenance
        D->>R: detectZoneIntent zone walk
        R->>N: destination pathPending
        N->>N: findLabPathCached walk arrive
        N-->>D: arrivalCount increments
        D->>D: speak utterance TTS
        D->>M: viseme sequence estimated
        C-->>U: follow then inspect framing
    else timeout or retries exhausted
        D-->>U: visible error state source UNAVAILABLE
    end
    U->>D: barge-in speech while speaking
    D->>D: cancel audio stop visemes reset morphs
    D->>R: mode listening
```

### Data flow — zone asset loading (Req 38)

```mermaid
flowchart TD
    Mount[LabZoneProps mounts zone] --> Check{zone in asset cache}
    Check -->|hit| Render[render cached GLB scene]
    Check -->|miss near zone| Load[fetch GLB via loader]
    Load -->|success| Cache[store in zone cache dispose guard]
    Cache --> Render
    Load -->|failure| Fallback[procedural SignatureEquipment fallback labelled]
    Render --> Boundary[per-prop error boundary catches parse errors]
    Boundary -->|error| PropFallback[prop placeholder disabled state]
```

## Contract-First Interfaces

Five contracts are fixed before component work. All live in `client/lib/lab/` (framework-free TypeScript where possible) unless noted.

### C1 — `LabInteraction` registry (Req 32)

`LabIntent = "NAVIGATE" | "OBSERVE" | "INSPECT" | "ANALYZE" | "OPERATE" | "EXPLAIN" | "STOP"`.

`LabInteraction` declares `{id, zoneId, assetId, approachPoint, faceYaw, intent, actionClip?, evidenceRefs, allowedTools, requiresConfirmation}` — exact field list in §Data Model. A `LAB_INTERACTIONS` registry in `client/lib/lab/lab-interactions.ts` declares one contract per station/prop. Anchors are **derived** from `LAB_ZONE_PROPS` offsets + `zoneCenterToScene`/`zoneInspectionAnchor`/`zoneApproachAnchor`/`yawToward` — never pasted audit coordinates (Req 32.3, Assumptions).

### C2 — Semantic-event clip controller (Reqs 29–31)

Extends the existing pure reducer `actor-state-machine.ts` — **not** a parallel controller (a second animation authority would violate the single-writer-per-channel spirit, Req 31). `ActorEvent` union: `USER_ENGAGED | NAVIGATION_STARTED | ARRIVED | TASK_STARTED | TASK_COMPLETED | SPEECH_STARTED | SPEECH_INTERRUPTED | SPEECH_ENDED | STOP` (+ existing `MODE_CHANGED`/`INTENT`/`CLIP_ENDED`/`TICK` preserved). Channel ownership: locomotion/root = `ActorNavigationRig`; head/eye gaze = additive bounded layer in `HumanoidModel`; facial morphs = `faceMeshesRef` morph layer; task gestures = finite one-shot clips.

### C3 — `VoiceRuntime` / `SorlVoiceFrame` / `SorlSourceState` (Reqs 35–37)

Provider-neutral contract in `client/lib/lab/voice-contract.ts`: `synthesize({text, voice?, signal}) → {audio, timeline, durationMs}`, `cancel()` for barge-in. `SorlVoiceFrame` carries `tMs`, `kind: "word"|"phoneme"|"viseme"`, optional `viseme: VisemeClass`. `SorlSourceState = "LIVE" | "RETRIEVED" | "SIMULATED" | "FALLBACK" | "UNAVAILABLE"` (Req 37.2). Vendor selection is env-gated; default is the existing `speechSynthesis` + `viseme.ts` path, which remains the labeled "estimated" fallback (Req 35.4). No vendor is hardcoded into shared contracts before the Req 36 spike concludes.

### C4 — Asset provenance schema (Reqs 3, 5, 8)

`LAB_ASSET_SHA256` stays the digest map (null-until-verified; no placeholders). New `LAB_ASSET_PROVENANCE: Record<string, LabAssetProvenance>` keyed by asset id carries `retargetScript`, `retargetScriptVersion`, `blenderVersion`, `visualReviewAt`, `morphVerification`, `license`, `terms` — each `string | null` with comments where genuinely unknown (Req 3.3, 3.4). `LAB_ASSET_FILES` entries gain optional `zoneId`/`propIndex` linkage so the zone-aware loader (Req 38) can resolve assets per zone.

### C5 — CI gate + release gate (Reqs 1, 40, 41)

`npm run verify:feex-sorl` (aggregator chains manifest/inventory/clips/invariants) added to `.github/workflows/test.yml` and `.dagger/src/main.ts` `validate()`. Extended verifiers: `verify-feex-lab-sha256.mjs` (digest↔bytes + placeholder rejection), morph/finger inventory via `verify-feex-humanoid-clips.mjs`, `verify-feex-lab-provenance.mjs` extended for the new fields. Release gate chain per Req 41 documented in `docs/` and encoded as `npm run release:gate` / `scripts/release-gate.mjs`.

## Component Design

### P0 components — no behavioural surface change

**`scripts/verify-feex-sorl-*` wiring** — `.github/workflows/test.yml` gains a step in the `unit-tests` job (after `npm run check:shadows`, before unit tests) executing `npm run verify:feex-sorl`. The `type-check` job is not the right home; the verify scripts are asset/git checks, not type checks. `.dagger/src/main.ts` `validate()` gains `.withExec(["npm", "run", "verify:feex-sorl"])` between `typecheck` and `test:unit` so the Dagger pipeline fails on manifest drift. If a runner lacks a needed binary, the scripts already exit non-zero with a clear message; the workflow documents `continue-on-error` is NOT used — the skip path is "fix the runner", per Req 1.4 the workflow file carries a comment naming the skip policy.

**`client/lib/lab/lab-manifest.ts` provenance extension** — `LAB_ASSET_SHA256` stays the digest map (Req 3.1: no placeholders; verifier `scripts/verify-feex-lab-manifest.mjs` already fails on mismatch). A new exported `LAB_ASSET_PROVENANCE: Record<string, LabAssetProvenance>` is added alongside, keyed by the same asset ids, carrying `retargetScript`, `retargetScriptVersion`, `blenderVersion`, `visualReviewAt`, `morphVerification`, `license`, `terms` — each `string | null` with comments where genuinely unknown (Req 3.3, 3.4). `LAB_CHARACTER_ASSETS` entries gain an optional `provenanceKey`. Unknown fields are explicit `null`, never omitted.

**`client/landing/components/humanoid/HumanoidModel.tsx` gaze fix (Req 6)** — the current loop at ~lines 338–341 does `bone.rotation.y += gazeOffset` after `mixer.update(delta)`. When the head bone is not animated by the active clip, its rotation persists across frames and the `+=` accumulates. Fix: capture the post-mixer base euler per head bone each frame *before* applying the offset — store `baseYaw/basePitch` on a per-bone ref map populated right after `mixer.update()`, then assign `bone.rotation.y = baseYaw + offsetY`, `bone.rotation.x = basePitch + offsetX` (overwrite, never accumulate). Because `mixer.update` rewrites animated bones every frame, the stored base is always this frame's animated pose; for unanimated bones the stored base equals last frame's post-offset value minus offset — to be safe, the base snapshot is taken *before* any prior offset application by ordering: mixer.update → snapshot → apply. A vitest test simulates N frames with constant pointer and asserts the applied rotation equals `base + offset`, not `base + N*offset`.

**`client/landing/config/humanoid.config.ts` comment fix (Req 7)** — lines ~65–81 already describe the AvatarSDK-active config accurately; the stale "rollback synthetic GLB" phrasing the audit flagged is replaced with text naming the actual conditions under which `feex-sovereign-synthetic` (`active: false`) would apply: only via a manifest edit flipping `active`, gated by `verify:feex-sorl:manifest` + visual review. Comment-only change.

**Runtime morph/bone verification (Req 8)** — extend `scripts/verify-feex-humanoid-clips.mjs` (or add `scripts/verify-feex-sorl-morphs.mjs` invoked from `verify:feex-sorl:clips`) to enumerate `mesh.morphTargetDictionary` on the shipped GLB and assert the ARKit viseme set (`viseme_aa` … `jawOpen` per the project's morph contract in `client/lib/lab/viseme.ts` `VisemeClass` + `client/components/arkitMorphMapper.ts`) plus finger/intermediate bone presence (54 bones per `avatarsdk-persona-map.ts` `FINGER_JOINT_PATTERN`). Missing finger retarget → explicit waiver entry in `docs/FEEX-3D-ANIMATION-INTELLIGENCE.md` with named approver; results written into `LAB_ASSET_PROVENANCE.morphVerification` + `visualReviewAt`.

**`client/landing/cinematic/InteractionLinesBackground.tsx` (Req 18)** — the resize handler at ~line 50 sets `canvas.width/height` to CSS pixels only. Multiply by `Math.min(window.devicePixelRatio || 1, 2)` for the backing store and scale the 2D context by the same factor; keep CSS size unchanged. Re-run on `resize` and on `matchMedia('(resolution: …)')` change or simply recompute DPR inside the existing resize handler plus a `resize`-driven DPR read (devicePixelRatio changes are rare; reading it per resize is sufficient and honest).

**`index.html` (Req 19)** — add `fetchpriority="low"` to the existing `<link rel="preload" as="fetch" …>` for the character GLB and update the comment to state the intent: warm the fetch off the critical path; the Suspense placeholder owns first paint. (Req 14 keeps this preload non-blocking.)

**`client/components/sovereign/useProductionServerTelemetry.ts` + `SovereignTelemetry.tsx` (Req 22)** — the procedural fallback already exists (`PROCEDURAL_EVENTS`, `isProcedural` flag). Design adds: (a) verify the "PROCEDURAL / NOT LIVE TELEMETRY" label convention is rendered by the HUD consumer; (b) formalize reconnect backoff — initial 1 s, exponential to 30 s cap — in `client/lib/services/telemetryStream.ts` (it already has a `reconnecting` status and `reconnectTimer`; align the cap to 30 s if the current default is lower) and ensure the procedural loop only runs while disconnected; (c) a vitest test simulating SSE failure asserts fallback engages, label present, and reconnect attempts are bounded.

**`client/lib/lab/viseme.ts` interim fix (Req 17)** — `startVisemeSequence(text, nowMs)` gains an optional `durationMs` parameter. `SorlConversationDock.speak()` passes measured duration when available: prefer `SpeechSynthesisUtterance.onboundary` charIndex deltas to estimate speaking rate, else calibrated chars-per-second constant renamed `ESTIMATED_CHARS_PER_SECOND` with a comment stating it is an estimate. Two utterances of different lengths must produce proportionally different `sequenceEndMs`. When the Req 35 audio-clock pipeline lands, this path is demoted to the labeled "estimated lip motion" fallback (the dock footer already prints "VISeme ESTIMATED FROM TEXT" — keep and extend the label).

**Docs guards (Reqs 5, 21, 42–46, 4.3)** — `docs/FEEX-3D-ANIMATION-INTELLIGENCE.md` gains: a redistribution/terms review record for AvatarSDK + Mixamo-derived assets (Req 5.1) with a `license`/`terms` field mirrored into `LAB_ASSET_PROVENANCE`; a "character pipeline roadmap" section recording MH-FaceScan-to-glb, scan-to-metahuman, MetaHuman-DNA-Calibration / Creator / Animator / Facial Description Standard, and FreeCAD 26.3 — each with license, dependencies, size budget, visual-gate criteria (Reqs 42–46); klonode recorded as deferred/rejected for traceability (per requirements Assumptions). `docs/architecture/FEEX-LANDING-ARCHITECTURE-MIGRATION.md` scene-count references are synced to the canonical 12-scene `SCENE_ASSETS` registry (Req 21). Req 4 (asset dedupe) is a P3 decision record: evaluate Git LFS vs object-storage fetch; if LFS unavailable, document the alternative in `docs/` with the same dedupe guarantee — no code change in P0.

**Release-gate documentation (Req 41)** — `docs/DEFINITION-OF-DONE.md`-adjacent addition or a `docs/RELEASE-GATE.md` recording the ordered chain `npm ci → typecheck → unit tests → GLB verification → manifest/provenance → production build → Playwright smoke → a11y → perf audit → visual review → human sign-off`, all on the same commit SHA. A `scripts/release-gate-check.mjs` may optionally assert `git rev-parse HEAD` stability across steps; the doc is the contract.

### P1 components — lab robustness

**Per-prop error boundary (Req 10)** — new `LabPropErrorBoundary` class component in `client/components/sovereign/lab/LabZoneProps.tsx` wrapping each `<Prop>` inside `LabZoneProps`. On GLB load/parse failure it renders a labeled placeholder (dim wireframe box + "PROP UNAVAILABLE" tag consistent with noir styling) and `console.error`s asset path + error. `LabZonePropsBoundary`'s `Suspense fallback={null}` is replaced with a real loading fallback (skeleton shimmer or labeled "LOADING PROPS") — Req 38.4. `HumanoidStage`'s `HumanoidFallback` already isolates character failure; verify in lab mode the lab shell/nav/dock survive (Req 38.5) — the existing `HumanoidErrorBoundary` wraps the whole Canvas, so P1 adds a *second* boundary layer: character subtree errors are caught by `HumanoidErrorBoundary` only for the model subtree; if lab chrome must survive a full-canvas crash, the DOM overlay already lives outside the Canvas in `HumanoidHeroScene`, which structurally satisfies Req 38.5 — a test asserts it.

**`SorlConversationDock` resilience (Req 11.1)** — the `fetch("/api/world-model/navigator")` call gains `signal: AbortSignal.timeout(10_000)` and a retry wrapper: max 2 retries, exponential backoff 500 ms → 1000 ms, retry only on network error/timeout/5xx (not on 4xx or normalized errors). Exhausted retries → existing `sourceLabel: "ERROR"` message path plus a visible error state (the dock already renders an error answer; add an explicit `role="alert"` error line and keep the input usable). `stopAll`/unmount must abort in-flight fetches via a stored `AbortController`.

**`ActorNavigationRig` resilience (Req 11.2)** — add path-execution timeout of 15 000 ms measured from `pathPending` resolution (or from `requestActorNavigate`), and stuck detection: if `isMoving` and horizontal position delta ≤ 0.05 units for 3 consecutive ~1 s ticks, trigger exactly one re-path (`findLabPath` retry with the same destination; on second failure call `stopActor()` + surface unreachable feedback via a new `labActor.lastNavError` field the dock/HUD can read). On timeout: stop cleanly, `desiredYaw` cleared, `arrivalCount` NOT incremented (so deferred speech does not fire — pending speak is cancelled with a user-visible "ROUTE UNREACHABLE" cue through the existing `cue` channel in `HumanoidHeroScene`).

**Lab canvas adaptive DPR (Req 12)** — `HumanoidStage` computes `const dpr = useMemo(() => { const mobile = window.innerWidth < 768; return mobile ? [1, 1.5] : [1, 2] as const; }, [viewportWidth])` fed by a resize listener or the existing `use-mobile` hook pattern; applied as `dpr={dpr}`. A repo-wide check (`grep -rn "dpr={" client/`) confirms no literal > 2 — existing exceptions (`dpr={1}`, `[1,1.25]`) are within bounds.

**Draw-call budget (Req 13, 39)** — profiling procedure documented in `docs/program/` (or spec tasks.md): dev build, `renderer.info.render.calls` sampled at steady state per zone via a `?profile=1` debug flag in `HumanoidStage` that logs calls/frame. Reduction levers, in order: (a) `LabZoneSet` merges static `B()` boxes per zone into fewer meshes or instanced meshes; (b) `LabZoneAmbience` particle counts gated by quality tier; (c) `LabPatrolAgents`/`LabPhysicsProps` LOD or reduced counts on mobile; (d) `frustumCulled` audit. Target ≤ 250 calls is a target-to-measure cross-referenced with Req 39 FPS targets; if infeasible without feature removal the number is renegotiated in tasks.md (per Assumptions).

**Progressive character load (Req 14)** — `index.html` preload stays `fetchpriority="low"`; `HumanoidStage`'s `<Suspense fallback={null}>` around `StageContent` gains a labeled placeholder: a `HumanoidFallback`-style silhouette + "LOADING CHARACTER" status rendered as DOM overlay (the Canvas itself stays mounted). Skeleton/pose-hold during streaming is out of scope — GLB loads atomically; the requirement is interactivity before full download, satisfied by non-blocking preload + DOM-first paint. Throttled-3G TTI measurement recorded in tasks.md.

**`LabPatrolAgents` navmesh cache (Req 15)** — wrap `findLabPath`/navmesh query calls in a TTL cache (≥ 500 ms) keyed by `agentId+targetQuantized`, invalidated on `resetNavCache()`/obstacle change. `client/lib/lab/lab-navigation.ts` already has `resetNavCache()` — hook invalidation there. Vitest asserts ≤ 1 query per agent per TTL under simulated frames.

**Lab test coverage (Req 16, 40.1)** — new colocated tests: `client/components/sovereign/lab/*.test.tsx` for `SorlConversationDock` (submit→navigator mock→speak path, timeout/retry, barge-in cancel), `ActorNavigationRig` (fake timers: path timeout→re-path, stuck detect, arrive), `SorlCameraRig` (mode state machine: anchor/follow/inspect/engage transitions), `LabPhysicsProps`, `LabPatrolAgents` (cache TTL), `LabZoneProps` (boundary fallback on GLB rejection, sibling props stay mounted). `client/test/setup.ts` gains a `window.speechSynthesis` mock (speak/cancel/getVoices/pause/resume + `SpeechSynthesisUtterance` stub recording `onstart`/`onend`/`onboundary`) guarded by the existing `hasDom` check — registered globally so all suites get it.

**Zone-aware asset loading (Req 38)** — replace the module-scope `useGLTF.preload` loop in `LabZoneProps.tsx` (~lines 19–22) with a `ZoneAssetLoader` (new `client/lib/lab/zone-asset-loader.ts` or colocated hook): preload initial zone + graph-adjacent likely-next zones; load on zone approach (`labActor` proximity or `activeZoneId` change); `Map<assetId, GLTF>` cache retained for session (visited zones never re-download, Req 39.3). Visible loading indicator per zone. Failure → labeled procedural fallback for that zone only (`SignatureEquipment` already exists as the procedural path — reuse it as the failure fallback). `useGLTF` errors are caught per-prop by the Req 10 boundary. This lands behind a feature flag (e.g., `LAB_ZONE_LOADER`) defaulting to eager preload until verified — the rollback path is flag-off, not a revert.

**`LabInteraction` contract (Reqs 32–33)** — `client/lib/lab/lab-interactions.ts` (new; `client/lib/lab/lab-contracts.ts` already exists as a types module — the registry is a sibling file to avoid bloating it):

```ts
export type LabIntent =
  | "NAVIGATE" | "OBSERVE" | "INSPECT" | "ANALYZE"
  | "OPERATE" | "EXPLAIN" | "STOP";

export interface LabInteraction {
  id: string;
  zoneId: LabZoneId;
  assetId: string;
  /** Scene-space approach anchor — derived from LAB_ZONE_PROPS transforms. */
  approachPoint: readonly [number, number, number];
  /** Yaw the actor settles to when facing the station. */
  faceYaw: number;
  intent: LabIntent;
  /** Semantic clip requested on arrival; resolved via clip controller. */
  actionClip?: SorlAnimation;
  /** Evidence Fabric refs surfaced with the response. */
  evidenceRefs: readonly string[];
  /** Tool names the intent may invoke — policy-gated, never raw commands. */
  allowedTools: readonly string[];
  /** OPERATE/external-effect intents require explicit user confirmation. */
  requiresConfirmation: boolean;
}

export const LAB_INTERACTIONS: Record<LabZoneId, readonly LabInteraction[]>;
```

A `interactionAnchors(zoneId)` pure function computes `approachPoint`/`faceYaw` from `LAB_ZONE_PROPS[zoneId]` prop offsets + `zoneCenterToScene(zone.center)` + prop `targetSize`/bbox — never hardcoded audit coordinates (Req 32.3 + Assumptions). Zone click flow (P2 wires it fully; P1 lands contract + tests): `hotspot click → labSelection.activate → navigateToZone(zoneId) → requestActorNavigate(approachPoint, onArrive, faceYaw) → on arrive: markVisited + fire intent → actionClip via actor-state-machine semantic events → knowledge response via dock/navigator with evidenceRefs`. `OPERATE` intents default to visual simulation with SIMULATED labeling; `requiresConfirmation` intents gate on an explicit DOM confirm (Req 33.2 — no model-text-derived commands). Unreachable/cancelled → Req 11.2 feedback. Collider fidelity: `labObstacleRects()` in `lab-navigation.ts` audited against `LAB_ZONE_PROPS` footprints; discrepancies fixed or documented.

**Deterministic clip controller (Reqs 29–31)** — extend `client/lib/lab/actor-state-machine.ts` (the existing pure reducer) rather than adding a parallel controller: rename concept stays, events extended to the required semantic set `USER_ENGAGED | NAVIGATION_STARTED | ARRIVED | TASK_STARTED | TASK_COMPLETED | SPEECH_STARTED | SPEECH_INTERRUPTED | SPEECH_ENDED | STOP` mapped onto existing `AnimationEvent` union (add `TASK_*`, `SPEECH_*`, `USER_ENGAGED`, `NAVIGATION_STARTED`, `ARRIVED`; keep `MODE_CHANGED`/`INTENT`/`CLIP_ENDED`/`TICK`). Clip library completion: `SORL_ANIMATION_CLIPS` in `client/lib/lab/animation-contract.ts` gains the required set — Idle/Breath/WeightShift, Aware/Listen/Think, Acknowledge/Explain/Speak/Unavailable, Walk/TurnLeft/TurnRight (+Run in-place), Inspect/Point/Operate/Reach/ObserveScreen/ReturnToIdle, Greet/Nod/HeadShake, Stop/Recover/Neutral — missing authored clips alias to nearest existing clip **with an honest `// ALIAS:` comment** (Req 29.2); `verify:feex-sorl:clips` extended to assert every mapped clip name exists in the GLB or is a declared alias. One-shot completion handlers already exist via mixer `finished` + `ONE_SHOT_FALLBACK_MS` (Req 30.2). Transition rule (Req 30.3): on clip change, `HumanoidModel`'s crossfade block (~lines 294–313) is replaced for actor-driven one-shots with stop→reset→`setEffectiveTimeScale`→play; a short neutral transition only if popping is unacceptable — implemented as fade through "Idle" weight, never direct high-amplitude gesture crossfade. Clip changes fire only on semantic events — the controller is event-driven, no per-frame/per-render triggers (Req 30.4). **Layering audit (Req 31)**: document channel ownership — locomotion/root = `ActorNavigationRig` + `Walk` clip; head/eye gaze = additive offset in `HumanoidModel` bounded by `GAZE_LIMITS`; facial morphs = `faceMeshesRef` morph layer driven by `sampleViseme`/`speechLevel`/blink; task gestures = one-shot clips. The Req 6 fix makes gaze non-accumulating; audit verifies `AnimationMixer` doesn't write morph channels (it writes bone TRS only) and pointer gaze doesn't fight authored head animation — record ownership in code comments + `docs/FEEX-3D-ANIMATION-INTELLIGENCE.md`.

**Knowledge governance labels (Req 37)** — `DataSourceLabel` in `packages/feex-eil/contracts/agent-state.ts` already carries `LIVE | FALLBACK | UNAVAILABLE`-style labels; extend the dock's `sourceLabel` computation to emit the required five-state label `LIVE | RETRIEVED | SIMULATED | FALLBACK | UNAVAILABLE` mapped from navigator response provenance (`llm.provider`, `usedFallback`, evidence presence). LLM output stays visibly distinguished from canonical data (already true via source labels + evidence refs panel). No new source of truth; user-memory is contract-reserved only (consent-gated optional field), no memory service is built in this spec.

### P2 components — IA consolidation + motion grammar

**Scene retirement (Reqs 26, 21)** — `client/landing/registry/landingAssets.ts`: `fx-primitives`, `fx-webgl`, `fx-capabilities` are removed from `SCENE_ASSETS` user-facing order — implemented as a `retired?: boolean` flag first (keeps `SceneId` type and files intact), with `SceneController` and progress hooks filtering `!retired`. Their content (NoirPrimitivesScene, NoirWebGLScene, NoirCapabilitiesScene, MissionCapabilityScene card/FAQ/pipeline copy) is re-homed into consolidated sections: Hero/Humanoid Stage (existing), Interactive SORL Laboratory (lab zones already there), a new "Pipeline" section, FAQ section, system/project cards, evidence/footer. `feex-lab-state.ts` `TIMELINE_STEPS` (12 steps) is remapped: steps 10–12 (`INTERFACE`, `SURFACES`, `CAPABILITIES`) re-point to the consolidated sections or are collapsed; `STEP_TO_LAB_MODE`/`LAB_MODES` `anchorStep` values updated consistently. Underlying scene files and registry entries are NOT deleted until dependency/route checks prove unused (Req 26.3) — a registry audit test asserts retired ids never appear in the selector. Docs synced (Req 21). Rollback: flip `retired` flags back / revert commit; files remain until the verified deletion step.

**Single conversation dock (Req 27)** — `SorlConversationDock` repositioned from `absolute bottom-16 right-5` overlay to a dock directly below the humanoid stage (layout slot under the stage container in `HumanoidHeroScene`, full-width constrained, `position: static` in flow or anchored bottom-center — exact placement decided in tasks.md against viewport tests; small viewports likely collapse to a bottom-sheet input row <768 px). The floating "TALK TO FEEX" launcher button becomes unnecessary — dock is always visible (collapsed to input row on small screens). Remove: GREET/OBSERVE/EXPLAIN `INTERACT_ITEMS` button cluster in `HumanoidHeroScene` (~lines 384–423) and duplicated lab controls; the dock absorbs their function via intents (`EXPLAIN` → `LabIntent.EXPLAIN`, greet → `USER_ENGAGED`+`Greet` clip). Dock gains: status line (listening/thinking/speaking/moving/inspecting — derived from `labActor.mode`/`isMoving`/`pathPending` + dock `loading`/`speaking` state, polled via `arrivalCount`-style cheap ref or `useSyncExternalStore` on the runtime), compact transcript with source/evidence labels (already partially present), "Stop movement" action while travelling (existing `stopAll` extended to always show when `labActor.isMoving`). DOM a11y: every control focusable with accessible names (Req 28); 3D hotspots get equivalent DOM zone buttons (the LAB_MODES pill nav already provides this — verify 1:1 coverage). No dead CTAs — audit anchors vs buttons. Production browser smoke test on exact commit SHA.

**Engage camera mode (Req 34)** — `SorlCameraRig` gains a fourth mode `"engage"` in its mode state machine: entered on first visitor interaction (dock open, hotspot click, or LAB mode select — a `userEngagedRef` latch), framing the actor's front three-quarter upper-body framing via damped position/look-target interpolation (existing `POSITION_LAMBDA`/`LOOK_LAMBDA` pattern, no cuts). Actor turns to face visitor: `requestActorNavigate` not needed — set `labActor.desiredYaw`/`pendingFaceYaw` toward camera azimuth. On `TASK_STARTED` (zone intent) → `follow`; on arrival/inspect → `inspect`; on task complete/idle → back to `engage`/`anchor`. Mode transitions extracted into a pure `resolveCameraMode(state)` function (already partially pure — `resolveMode(nav)` becomes `resolveCameraMode(nav, actor, engaged, taskActive)`) unit-testable per Req 40. No model scaling — camera moves only.

**Audio-clock lip-sync + voice contract (Reqs 35–36)** — new `SorlVoiceFrame`/`VoiceRuntime` contracts (see §Data Model, C3) in `client/lib/lab/voice-contract.ts`. `SorlConversationDock` is refactored so `speak()` prefers the voice runtime when configured (env-gated, default off → existing `speechSynthesis` path remains the labeled fallback). `HumanoidModel`'s facial layer gains a timeline-driven morph path: when a timeline with `source: "AUDIO_CLOCK"` exists, morphs are sampled on the audio clock; `jawOpen`/mouth channels are independent of blink/brow/gaze channels; all channels reset to neutral on interrupt/cancel/error/end (Req 35.2 — the morph drive loop already decays channels; add explicit reset on interrupt). Barge-in: `useSpeechNavigation` interim/final transcript while `speaking` → cancel audio, `stopVisemeSequence`, `setSpeechLevel(0)`, all morph channels reset to neutral (Req 35.3). Voice runtime selection is a **gated spike**: LiveKit Agents evaluated first against the contract (streaming STT→LLM→TTS, turn detection, barge-in, server-side secrets, timeouts/retries/cancellation/rate limits); Pipecat only if LiveKit fails; outcome recorded in `docs/` + tasks.md. No vendor hardcoded in shared contracts.

**Motion grammar wiring (Reqs 30–31 completion)** — `HumanoidHeroScene` INTERACT verbs and dock intents dispatch semantic events into the extended `actor-state-machine` reducer; `SovereignCharacter`/`HumanoidModel` consume resolved clip names. Gaze stays additive-limited; facial morphs stay a separate layer — the audit (Req 31.2) is executed as part of P2 and its channel-ownership table lands in `docs/FEEX-3D-ANIMATION-INTELLIGENCE.md`.

### P3 components — gated evaluations + release

- **Req 4**: LFS vs object-storage decision record + execution (whichever chosen, `LAB_ASSET_SHA256` verification must still pass — digests verify bytes regardless of storage backend; **LFS pointer files would break `verify-feex-lab-manifest.mjs` unless the verifier smudges pointers — the decision must account for this**; object-storage + fetch-on-demand keeps git bytes intact for verification).
- **Req 36 spike**: evaluation doc + contract tests; no production wiring until gate passes.
- **Reqs 42–46**: roadmap records in `docs/` (largely P0 doc work; P3 confirms adoption gates unchanged).
- **Req 40.2–3**: Playwright viewport matrix (desktop/tablet/mobile) + screenshot comparison of hero/overview/zones; CI runs against exact commit SHA (checkout already pins SHA — assert in release-gate doc).
- **Req 41**: release-gate chain execution + sign-off record.
- **Req 39**: quantified perf verification — FPS targets (60 desktop / 30 mobile floor), TTI, draw calls, no unbounded preload, demand-rendering verification (existing `frameloop` gate in `HumanoidStage` ~lines 182–185 already implements demand rendering when idle/hidden/reduced-motion — verify + extend to "idle" beyond visibility), KTX2/Draco tradeoff measurement (GLB already Draco per manifest comment — verify decoder path), material/geometry disposal audit on unmount, reduced-motion/low-end static fallback (exists via `clip=null` + `frameloop="never"`).

## Data Model

New/extended TypeScript contracts. All live in `client/lib/lab/` unless noted; shared API contracts remain in `shared/`/`packages/` untouched.

```ts
// client/lib/lab/lab-contracts.ts + lab-interactions.ts — extended/new (Req 32)

/** Station-level interaction contract (Req 32). */
export type LabIntent =
  | "NAVIGATE" | "OBSERVE" | "INSPECT" | "ANALYZE"
  | "OPERATE" | "EXPLAIN" | "STOP";

export interface LabInteraction {
  id: string;
  zoneId: LabZoneId;
  assetId: string;
  /** Scene-space approach anchor — derived from LAB_ZONE_PROPS transforms. */
  approachPoint: readonly [number, number, number];
  /** Yaw the actor settles to when facing the station. */
  faceYaw: number;
  intent: LabIntent;
  /** Semantic clip requested on arrival; resolved via clip controller. */
  actionClip?: SorlAnimation;
  /** Evidence Fabric refs surfaced with the response. */
  evidenceRefs: readonly string[];
  /** Tool names the intent may invoke — policy-gated, never raw commands. */
  allowedTools: readonly string[];
  /** OPERATE/external-effect intents require explicit user confirmation. */
  requiresConfirmation: boolean;
}

/** Semantic events into the deterministic clip controller (Req 30.1). */
export type ActorEvent =
  | { type: "USER_ENGAGED" }
  | { type: "NAVIGATION_STARTED"; zoneId?: LabZoneId }
  | { type: "ARRIVED"; zoneId?: LabZoneId }
  | { type: "TASK_STARTED"; interactionId: string }
  | { type: "TASK_COMPLETED"; interactionId: string }
  | { type: "SPEECH_STARTED" }
  | { type: "SPEECH_INTERRUPTED" }
  | { type: "SPEECH_ENDED" }
  | { type: "STOP" };

// actor-state-machine.ts — AnimationEvent union extended to include
// ActorEvent variants; reduce() dispatches on event.type.
```

```ts
// client/lib/lab/lab-manifest.ts — provenance record (Reqs 3, 5, 8)

export interface LabAssetProvenance {
  /** e.g. "scripts/ingest-avatarsdk-move-clip.mjs" */
  retargetScript: string | null;
  retargetScriptVersion: string | null;
  blenderVersion: string | null;
  /** ISO timestamp of last visual review, or null = not yet reviewed. */
  visualReviewAt: string | null;
  /** Req 8 GLB inspection outcome recorded by the morph/bone verifier. */
  morphVerification: "verified" | "partial" | "failed" | null;
  /** Redistribution terms decision; null until Req 5 review completes. */
  license: string | null;
  terms: string | null;
}

export const LAB_ASSET_PROVENANCE: Record<string, LabAssetProvenance> = { /* … */ };
// LAB_ASSET_FILES entries additionally gain optional zoneId/propIndex
// linkage for the Req 38 zone-aware loader.
```

```ts
// client/lib/lab/voice-contract.ts — NEW, provider-neutral (Reqs 35/36)

/** One timed viseme/word unit returned by a voice runtime. */
export interface SorlVoiceFrame {
  /** Audio-clock time in ms from utterance start. */
  tMs: number;
  kind: "word" | "phoneme" | "viseme";
  /** ARKit viseme class when kind === "viseme". */
  viseme?: VisemeClass;
  /** Text span for word/phoneme kinds. */
  text?: string;
}

/** Provider-neutral voice runtime contract — vendor chosen by gated spike. */
export interface VoiceRuntime {
  readonly id: string; // "livekit" | "pipecat" | "web-speech" — never hardcoded in UI
  synthesize(input: {
    text: string;
    voice?: string;
    signal: AbortSignal;
  }): Promise<{
    audio: ReadableStream<Uint8Array> | null; // null = browser TTS path
    timeline: SorlVoiceFrame[] | null;        // null = estimated fallback
    durationMs: number;
  }>;
  /** Barge-in: cancel in-flight synthesis + playback. */
  cancel(): void;
}

/** Source-state label surfaced on every agent answer (Req 37.2). */
export type SorlSourceState =
  | "LIVE" | "RETRIEVED" | "SIMULATED" | "FALLBACK" | "UNAVAILABLE";
```

```ts
// client/lib/lab/zone-asset-loader.ts — NEW (Req 38)

export interface ZoneAssetState {
  status: "idle" | "loading" | "ready" | "error";
  /** GLTF scene cache — session-retained, never re-downloaded. */
  cache: Map<string, GLTF>;
}

export function preloadZoneAssets(zoneId: LabZoneId): void;
export function ensureZoneAssets(zoneId: LabZoneId): Promise<void>;
export function getZoneAsset(assetId: string): GLTF | null;
export function disposeZoneAssets(zoneId: LabZoneId): void; // unmount cleanup
```

```ts
// client/components/sovereign/lab/SorlCameraRig.tsx — mode union extended
export type SorlCameraMode = "anchor" | "follow" | "inspect" | "engage";
// resolveCameraMode(nav, actorSnapshot, engaged, taskActive) — pure, tested.
```

## Business Process

### Zone interaction lifecycle (Reqs 32–33, 34)

```mermaid
flowchart TD
    Click[zone hotspot or DOM zone button] --> Intent{LabInteraction lookup}
    Intent -->|OPERATE requiresConfirmation| Confirm[explicit user confirm dialog]
    Confirm -->|cancel| Stop[STOP event actor idles]
    Confirm -->|confirm| Nav[NAVIGATION_STARTED requestActorNavigate approachPoint faceYaw]
    Intent -->|non-OPERATE| Nav
    Nav --> Walk[ActorNavigationRig findLabPathCached walk]
    Walk -->|timeout or unreachable| Fail[user-visible unreachable feedback stopActor]
    Walk -->|arrive| Arrived[ARRIVED markVisited settle facing]
    Arrived --> Engage[engage camera holds inspect framing]
    Arrived --> Task[TASK_STARTED actionClip one-shot or sustained]
    Task --> Knowledge[navigator query evidenceRefs source-state label]
    Knowledge --> Speak[SpeechStarted TTS voice runtime or fallback]
    Speak --> Done[TASK_COMPLETED SPEECH_ENDED return engage or anchor]
```

### Barge-in (Req 35.3)

```mermaid
flowchart TD
    Speaking[agent speaking speechLevel above 0] --> UserSpeaks[user speech detected interim transcript]
    UserSpeaks --> Cancel[cancel voice runtime or speechSynthesis]
    Cancel --> Reset[stopVisemeSequence setSpeechLevel 0 morph channels to neutral]
    Reset --> State[SPEECH_INTERRUPTED actor mode listening]
    State --> Listen[Listen clip listening state await final transcript]
    Listen -->|final transcript| NewTurn[new conversation turn]
```

### Clip promotion (Reqs 8, 29, pipeline)

```mermaid
flowchart TD
    Author[author or retarget clip via scripts] --> Verify[verify-feex-sorl-clips GLB inspection]
    Verify -->|missing clip| Alias[declare honest ALIAS mapping in SORL_ANIMATION_CLIPS]
    Verify -->|present| Visual[visual review record visualReviewAt]
    Visual --> Provenance[LAB_ASSET_PROVENANCE entry sha256 retarget versions]
    Provenance --> Manifest[verify-feex-lab-manifest digest match gate]
    Manifest --> Active[LAB_CHARACTER_ASSETS active flag only after all gates]
    Active --> Ship[shipped GLB referenced by manifest src]
```

### Telemetry/SSE fallback (Req 22, 25.3)

```mermaid
flowchart TD
    Connect[telemetry stream connect] -->|open| Live[live frames rendered]
    Connect -->|fail or disconnect| Backoff[exponential backoff 1s to 30s cap]
    Backoff --> Proc[procedural fallback feed labelled PROCEDURAL NOT LIVE TELEMETRY]
    Proc --> Retry{reconnect attempt}
    Retry -->|success| Live
    Retry -->|fail| Backoff
```

## Error Handling Strategy

| Failure | Detection | Response | Surface |
|---|---|---|---|
| Zone prop GLB load/parse fails | `useGLTF` throw / `LabPropErrorBoundary` | Per-prop fallback placeholder; siblings unaffected; console + optional telemetry log with asset path | Labeled "PROP UNAVAILABLE" in-scene |
| Character GLB fails | `onError` → `HumanoidErrorBoundary` (character subtree) | `HumanoidFallback` renders; DOM overlay, dock, nav remain (outside Canvas) | "CHARACTER UNAVAILABLE — reason" |
| Navigator POST fails/times out | `AbortSignal.timeout(10s)` + 2 retries @500ms exp | Error message `sourceLabel: UNAVAILABLE`; input stays usable | Dock error line `role="alert"` |
| Navmesh path timeout/unreachable | 15s exec timeout; stuck detect ≤0.05u × 3 ticks | One re-path; then `stopActor`, `lastNavError` set, deferred speak cancelled | "ROUTE UNREACHABLE" cue |
| Navmesh build/query fails | `getLabNavQuery` → null / `findLabPath` fallback | Straight-line path, no obstacle avoidance | Console warn once; actor still walks |
| `speechSynthesis` silent failure | existing safety timer (estimatedMs cap) | Forced teardown: cancel, `setSpeechLevel(0)`, `stopVisemeSequence`, mode→idle | Speaking indicator clears |
| SSE telemetry disconnect | stream `onclose`/error | Labeled procedural feed + capped backoff reconnect | "PROCEDURAL / NOT LIVE TELEMETRY" |
| Zone asset fetch fails (Req 38) | loader promise rejection | Zone renders procedural `SignatureEquipment`; cache records error; retry on next approach | Zone-level loading/error badge |
| Reduced-motion / low-end | `useReducedMotion`, `frameloop="never"`, `clip=null` | Static pose, single invalidate frame, demand rendering | Static fallback, all disclosures intact |
| Model-text side effects | `allowedTools` + `requiresConfirmation` on `LabInteraction`; no arbitrary SQL/shell/hardware paths | OPERATE defaults to visual sim; external effects need explicit confirm | SIMULATED / NOT CONNECTED labels |
| Manifest/digest drift | `verify-feex-lab-sha256.mjs` / manifest verifier | CI failure on digest↔bytes mismatch or placeholder SHA | Red CI step |
| Crashcat physics init throw | `getLabPhysicsWorld` try/catch | `LabPhysicsErrorBoundary` renders nothing (existing) | — |

Honesty invariants: every fallback is labeled; `null`-until-verified manifest fields stay `null` with comments; no simulated motion is presented as hardware-connected; `verify-no-physical-actuation-surface.mjs` must pass after every phase.

## Testing Strategy

**Unit (Vitest, jsdom)** — colocated `*.test.ts(x)`:

- `client/lib/lab/actor-state-machine.test.ts` (extend): all semantic events, one-shot completion/timeout, STOP, no per-frame triggers.
- `client/lib/lab/viseme.test.ts` (new/extend): different-length utterances → proportional timelines; `durationMs` override honored; fallback constant labeled estimate.
- `client/lib/lab/lab-interactions.test.ts` (new): anchor derivation from `LAB_ZONE_PROPS` transforms for ≥1 zone; full sequence walk→face→clip→response (mocked nav + actor runtime).
- `client/lib/lab/lab-navigation.test.ts` (extend): navmesh cache TTL — ≤1 query per agent per window.
- `client/components/sovereign/lab/*.test.tsx` (new): `SorlConversationDock` (timeout→retry→success; exhausted→error; barge-in cancels speech+visemes+morphs), `ActorNavigationRig` (fake timers: 15s timeout→re-path→recover; stuck detect; unreachable→stop), `SorlCameraRig` (mode transitions incl. engage), `LabPhysicsProps`, `LabPatrolAgents` (cache hit), `LabZoneProps` (load rejection → fallback while siblings mount).
- `client/landing/components/humanoid/` tests (new): gaze non-compounding test (N frames → `animated*offset`, not `offset^N`); static-pose single application (Req 6.2–6.3).
- `client/landing/cinematic/InteractionLinesBackground` DPR test or manual verification step (Req 18).
- `client/test/setup.ts`: global `speechSynthesis` + `SpeechSynthesisUtterance` mocks (speak/cancel/getVoices/onboundary) behind `hasDom` (Req 16.2).
- `server/lib/services/__tests__/authoring-tools.test.ts` (extend, Req 2): ingest/retarget script contracts; CLI arg validation for thin wrappers.
- Registry audit test (Req 26.4): retired `fx-*` ids absent from user-facing selector.
- Telemetry fallback test (Req 22.3): SSE failure → labeled procedural feed → bounded reconnect.
- Voice-contract test (Req 35.2): morph channel independence + neutral reset on interrupt/cancel/end.

**Script/CI verification** — `npm run verify:feex-sorl` (all four sub-scripts) added to `.github/workflows/test.yml` and `.dagger/src/main.ts` validate; extended `verify-feex-humanoid-clips.mjs` for morph/bone inventory (Req 8) and clip-library aliases (Req 29.3); `verify-feex-lab-sha256.mjs` + `verify-feex-lab-provenance.mjs` for provenance fields (C4/C5); `verify-no-duplicate-humanoid-canvas.mjs` + `verify-no-physical-actuation-surface.mjs` keep passing every phase.

**E2E (Playwright)** — viewport matrix desktop/tablet/mobile; screenshot comparison hero/overview/per-zone; production smoke on exact commit SHA; dock a11y traversal (Tab order, focus-visible, accessible names); zone DOM-control equivalence for 3D hotspots.

**Performance** — documented profiling procedure for draw calls (`renderer.info.render.calls` via dev flag); Lighthouse LCP check for preload change; throttled-3G TTI measurement; targets-to-measure recorded in tasks.md: 60 FPS desktop / 30 FPS mobile floor, ≤250 draw calls, no unbounded preload, demand rendering verified.

**Release gate (Req 41)** — ordered chain `npm ci → typecheck → unit tests → GLB verification → manifest/provenance verification → production build → Playwright smoke → accessibility → performance audit → visual review → human sign-off`, all green on one commit SHA; documented in `docs/` and enforced as checklist.

## Requirements Coverage Map

| Req | Design section |
|---|---|
| 1 | P0 — CI wiring (`test.yml`, `.dagger/src/main.ts`) |
| 2 | P0/P1 — `authoring-tools.test.ts` extension + new script tests |
| 3 | P0 — `lab-manifest.ts` `LAB_ASSET_PROVENANCE` + verifier |
| 4 | P3 — dedupe decision record (`docs/`, LFS vs object storage; LFS pointer caveat flagged) |
| 5 | P0 — terms review record in `docs/FEEX-3D-ANIMATION-INTELLIGENCE.md` |
| 6 | P0 — `HumanoidModel.tsx` gaze overwrite fix + test |
| 7 | P0 — `humanoid.config.ts` comment correction |
| 8 | P0 — morph/bone verification script + provenance recording |
| 9 | All phases — invariants preserved; disclosures; actuation guard |
| 10 | P1 — `LabPropErrorBoundary` per prop in `LabZoneProps.tsx` |
| 11 | P1 — dock `AbortSignal`+retry; `ActorNavigationRig` timeout/stuck/re-path |
| 12 | P1 — `HumanoidStage` adaptive DPR `useMemo` |
| 13 | P1 — draw-call profiling + reduction; cross-ref Req 39 |
| 14 | P1 — non-blocking preload + labeled loading state; 3G TTI metric |
| 15 | P1 — `LabPatrolAgents` navmesh TTL cache ≥500 ms |
| 16 | P1 — lab component tests + `speechSynthesis` mock in setup |
| 17 | P0 (interim) — `viseme.ts` measured-duration path, labeled estimate |
| 18 | P0 — `InteractionLinesBackground` DPR backing-store scale |
| 19 | P0 — `index.html` `fetchpriority="low"` + comment |
| 20 | P1/P2 — `client/landing/world/index.ts` barrel export (small, lands with IA work) |
| 21 | P0/P2 — migration doc scene-count sync to 12 scenes |
| 22 | P0 — telemetry fallback label + capped backoff + test |
| 23 | All phases — preservation invariants checklist per phase |
| 24 | All phases — one-Canvas + World Model authority preserved |
| 25 | All phases — dpr/GLSL/fallback invariants; dual config registration |
| 26 | P2 — `retired` flags in `landingAssets.ts`, content re-homed, files kept until verified unused |
| 27 | P2 — dock repositioned below stage; launcher + INTERACT cluster removed; status line + Stop movement |
| 28 | P2 — DOM equivalence for all controls; CTA audit |
| 29 | P1 — clip library completion + honest aliases + verifier extension |
| 30 | P1/P2 — semantic `ActorEvent` set in `actor-state-machine`; stop→reset→play transitions; event-only firing |
| 31 | P1 — layering audit + channel-ownership doc; gaze fix is seed |
| 32 | P1 — `LabInteraction` contract + `LAB_INTERACTIONS` registry + anchor derivation |
| 33 | P1/P2 — OPERATE sim default + confirmation; unreachable feedback; collider audit |
| 34 | P2 — `engage` camera mode in `SorlCameraRig` pure resolver |
| 35 | P2 — `SorlVoiceFrame`/`VoiceRuntime` contract; audio-clock morphs; barge-in; labeled fallback |
| 36 | P3 — gated LiveKit→Pipecat spike; contract only |
| 37 | P1 — five-state source labels; services-own-intelligence preserved |
| 38 | P1 — `zone-asset-loader.ts` replaces module-scope preload; real Suspense fallback; character-failure isolation test |
| 39 | P1/P3 — quantified targets-to-measure; demand rendering; disposal audit |
| 40 | P1/P3 — unit matrix; Playwright viewports + screenshots; exact-SHA CI |
| 41 | P3 — release-gate chain doc + execution |
| 42–46 | P0 docs / P3 confirmation — roadmap records with license/dependency/size/visual-gate fields |

## Design Decisions & Rationale

1. **Four-phase rollout over big-bang** — the landing page is live and cinematic; P0 items are provably non-visual (CI, comments, manifest fields, DPR backing-store math that only affects the 2D background canvas crispness, gaze accumulation fix that corrects a bug). Each phase is independently revertible; P2 visual changes land behind the existing `retired`-flag and env-gate mechanisms rather than deletion.
2. **Extend `actor-state-machine.ts` instead of new `actor-animation-controller.ts`** — Req 30 says "or a consolidation of the existing actor state machine"; the existing pure reducer already implements one-shot/timeout/STOP semantics and is unit-testable. Adding a parallel controller would create two animation authorities (violates single-writer-per-channel spirit).
3. **`LabInteraction` registry derives anchors from `LAB_ZONE_PROPS` transforms** — Req 32.3 + Assumptions forbid pasting illustrative audit coordinates; computing `approachPoint`/`faceYaw` from zone center + prop offset + targetSize keeps anchors honest when props move.
4. **Voice runtime is a contract, not a vendor** — `VoiceRuntime`/`SorlVoiceFrame` interfaces live in `client/lib/lab/voice-contract.ts`; selection is env-gated and defaults to the existing `speechSynthesis` + `viseme.ts` path, which remains the labeled "estimated" fallback (Req 35.4). LiveKit-first spike ordering preserved.
5. **`retired` flag before deletion for `fx-*` scenes** — Req 26.3 requires files/registry entries to survive until dependency checks prove unused; a flag gives instant rollback while still removing them from navigation.
6. **Per-prop error boundary + real Suspense fallback in `LabZoneProps`** — the current `fallback={null}` produces silently empty stations (Req 38.4 violation); boundary is scoped per prop so one bad GLB cannot unmount siblings (Req 10).
7. **Gaze fix = snapshot-then-overwrite, not quaternion multiply** — storing post-mixer base euler per bone each frame and assigning `base + offset` is robust whether or not the head bone is animated; quaternion composition would still accumulate if the mixer doesn't rewrite the bone.
8. **Draw-call ≤250 is target-to-measure** — per Assumptions, renegotiation happens in tasks.md if profiling shows infeasible; design sequences cheap wins first (instancing/merging `B()` boxes, ambience gating, LOD) before any feature removal.
9. **Object-storage may beat LFS for Req 4** — `verify-feex-lab-manifest.mjs` hashes file bytes; Git LFS pointer files would break digest verification unless the verifier smudges. The design flags this so the P3 decision doesn't silently break Req 3.2.
10. **One Canvas preserved absolutely** — engage camera, zone loading, and all P1/P2 work happen inside the existing `HumanoidStage` Canvas or DOM overlay; `verify-no-duplicate-humanoid-canvas.mjs` is a per-phase gate.
11. **Pure-lib boundary** — new behavioral logic (`lab-interactions`, `voice-contract`, `zone-asset-loader`, nav cache, camera-mode resolver, viseme timing, gaze helper) lands in framework-free `client/lib/lab/*` so it is unit-testable under the jsdom `unit` vitest project without R3F.

## Open Decisions (for tasks.md / user)

- Exact dock placement below the stage (in-flow vs anchored; bottom-sheet collapse breakpoint <768 px) — viewport test will decide.
- Whether `SorlVoiceFrame` timeline granularity is word-level or phoneme-level per vendor output.
- Draw-call budget final number after profiling (≤250 target-to-measure).
- LFS vs object-storage for GLB dedupe (affects manifest verifier — pointer-file caveat).
- Whether TIMELINE_STEPS collapses 12→fewer steps or remaps labels only.
- Finger-bone retarget vs documented waiver (Req 8.2) — needs authoring decision.
- Whether the `RETRIEVED` source-state label extends `DataSourceLabel` in `packages/feex-eil/contracts/agent-state.ts` (shared contract change) or maps to a local `LabSourceLabel` type — decision recorded in tasks.md.
- Whether lab tests land literally colocated beside sources or under `client/test/**` per the repo's established test-tree convention (vitest `include` covers `client/**` either way; zero config change to move later).

## File Change Register

**Create:**
- `client/lib/lab/lab-interactions.ts`
- `client/lib/lab/zone-asset-loader.ts`
- `client/lib/lab/voice-contract.ts` (new dir `client/lib/lab/voice/` optional if more voice modules land)
- `client/lib/lab/humanoid-gaze.ts` (pure gaze-offset helper, Req 6 — or colocate in `client/landing/lib/` if landing-only)
- `client/components/sovereign/lab/LabPropErrorBoundary.tsx`
- `client/components/sovereign/lab/LabCharacterBoundary.tsx` (if DOM-overlay isolation needs an in-canvas boundary; otherwise `HumanoidErrorBoundary` suffices)
- `client/landing/registry/landingSections.ts` (or `retired` flags only if simpler)
- `client/landing/sections/PipelineSection.tsx`
- `client/landing/sections/FaqSection.tsx`
- `client/landing/world/index.ts`
- `scripts/verify-feex-lab-sha256.mjs`
- `scripts/release-gate.mjs` (optional; doc-only contract acceptable)
- `docs/program/FEEX-SORL-PERF-BUDGET.md`, `docs/program/FEEX-VOICE-RUNTIME-SPIKE.md`, `docs/program/FEEX-ASSET-STORAGE-MIGRATION.md`, `docs/program/FEEX-CHARACTER-PIPELINE-ROADMAP.md`, `docs/FEEX-3D-ASSET-LICENSE-REVIEW.md` (or section in `docs/FEEX-3D-ANIMATION-INTELLIGENCE.md`), `docs/RELEASE-GATE.md` (or `docs/DEFINITION-OF-DONE.md` cross-ref)
- Test files per §Testing Strategy
- `e2e/lab-surface.spec.ts`

**Modify:**
- `.github/workflows/test.yml`, `.dagger/src/main.ts`, `package.json` (verify/release script chain)
- `client/lib/lab/lab-manifest.ts`, `lab-navigation.ts`, `actor-state-machine.ts`, `animation-contract.ts`, `actor-runtime.ts`, `actor-contracts.ts`, `viseme.ts`, `lab-world-model.ts` (minor)
- `client/components/sovereign/lab/SorlConversationDock.tsx`, `ActorNavigationRig.tsx`, `SorlCameraRig.tsx`, `LabZoneProps.tsx`, `LabZoneSet.tsx`, `LabPatrolAgents.tsx`, `SovereignCharacter.tsx` (boundary wiring)
- `client/landing/components/humanoid/HumanoidModel.tsx`, `HumanoidStage.tsx`
- `client/landing/config/humanoid.config.ts`
- `client/landing/registry/landingAssets.ts`, `Landing.tsx`, `scenes/HumanoidHeroScene.tsx`, `scenes/WorldsScene.tsx` (barrel import), `cinematic/InteractionLinesBackground.tsx`
- `client/hooks/useSpeechNavigation.ts` (barge-in callback), `client/hooks/lab/*` (minor)
- `client/components/sovereign/useProductionServerTelemetry.ts`, `client/lib/services/telemetryStream.ts`
- `client/test/setup.ts`, `packages/feex-eil/contracts/agent-state.ts` (RETRIEVED label — pending decision)
- `scripts/verify-feex-lab-manifest.mjs`, `scripts/verify-feex-lab-provenance.mjs`, `scripts/verify-feex-humanoid-clips.mjs`, `docs/architecture/FEEX-LANDING-ARCHITECTURE-MIGRATION.md`, `docs/program/FEEX-SORL-CHARACTER-CONTRACT.md`, `docs/DEFINITION-OF-DONE.md` (cross-ref)
- `index.html`, `server/lib/services/__tests__/authoring-tools.test.ts`

**Do NOT delete (this spec):** `NoirPrimitivesScene.tsx`, `NoirWebGLScene.tsx`, `NoirCapabilitiesScene.tsx`, their `fx-*` registry entries (marked `retired`), any `assets/` source GLBs.
