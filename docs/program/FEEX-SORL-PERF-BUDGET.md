# FEEX-SORL Performance Budget — Targets to Measure

**Spec:** `.claude/specs/feex-experience-surface-audit/` (Reqs 13, 39)
**Recorded:** 2026-12-09
**Status:** budget contract — these are TARGETS, not measured results. Actual
measurements land in P1 (profiling flag) and P3 (quantified verification).

## Frame-rate targets

| Tier | Target | Class |
| --- | --- | --- |
| Modern desktop (primary quality) | 60 FPS | target |
| Mid-range mobile | 30 FPS graceful minimum | floor — degrade quality before dropping below |
| Low-end / reduced-motion | static or near-static fallback | `clip=null` + `frameloop="never"` path must hold |

## Budget lines (targets-to-measure)

- **Draw calls:** ≤ 250 per frame is the renegotiable working budget
  (Assumptions in requirements.md); measure via `renderer.info.render.calls`.
- **Time to interactive:** first interactive stage renders before all zone
  assets finish loading (zone-aware progressive loading, Req 38).
- **Preload:** no unbounded preload — assets load on demand per zone/visibility.
- **Main thread:** no long tasks (> 50 ms) during scene transitions or asset
  decode; Draco decode measured, not assumed.
- **Demand rendering:** render loop idles when scene is static/hidden —
  `frameloop` gate in `HumanoidStage` (~lines 182–185) already implements
  demand rendering when idle/hidden/reduced-motion; verify + extend coverage.
- **Compression:** KTX2/Draco only on measured tradeoff — the character GLB is
  Draco-compressed; verify decoder path cost vs texture compression benefit.
- **Disposal:** geometry/material/texture disposal audit on unmount and zone
  transitions — no GPU memory growth across repeated zone visits.
- **Pixel ratio:** every canvas `dpr` clamped to `[1, 2]` (invariant, Req 25.1).

## Profiling procedure

1. Run dev server (`npm run dev`), open the lab/landing surface.
2. Append `?profile=1` — `DrawCallProfiler` inside `HumanoidStage`
   (`client/landing/components/humanoid/HumanoidStage.tsx`) logs
   `[sorl-profile] {"zone": ..., "calls": N, "triangles": M}` to the console
   roughly every 2 s at steady state, tagged with the active lab zone.
   (Landed in P1.7; `renderer.info` is also reachable via R3F devtools.)
3. Record per-zone: draw calls, tris, FPS (rAF delta), long tasks
   (PerformanceObserver), memory (`performance.memory` where available).
4. Compare against the table above; file deltas as tasks, not silent regressions.

> **Instrumentation note (P1.8):** the lab renders through EffectComposer
> (Bloom + Vignette); every composer pass calls `renderer.render()`, which
> auto-resets `gl.info.render` — a naive read only sees the final ~1-call
> blit pass. `DrawCallProfiler` therefore disables `info.autoReset` while
> `?profile=1` is active and reports **per-frame deltas across all passes**
> (`calls`, `callsTotal`, `frames`, `triangles`) plus a scene-mesh census
> (`meshes`, `topGroups` — visible meshes attributed to nearest named
> ancestor). Headed Chromium on a real GPU is required; headless
> SwiftShader frames are not representative.

## Reduced-motion / low-end fallback contract

- `prefers-reduced-motion` → static pose, `frameloop="never"`, no gaze/viseme
  animation (existing gating in `HumanoidModel` via `clip === null`).
- Low-end detection may additionally cap DPR to 1 and disable post-processing;
  must be capability-based, never UA-sniffed (EffectGate convention).

## Measured results — P3.4 lab-proxy pass (2026-12-12, commit pending)

Environment: local `npm run dev` (Vite+Express :8080), headless Chromium
(patchright), **software WebGL (SwiftShader)** — numbers are lab-proxy only,
NOT GPU-representative. Real-device/desktop-GPU FPS remains env-bound.

| Metric | Measured | Budget | Status |
| --- | --- | --- | --- |
| Character GLB fetch | 14,081,748 B in 5,271 ms (cold, localhost) | — | recorded |
| Zone GLB fetches | all 13 zone GLBs fetched at initial mount, 10–70 ms each (~7.0 MB total) | demand-gated preferred | **finding** — see below |
| rAF cadence (DOM) | ~50 fps headless | 60 desktop / 30 mobile floor | env-bound — software GL |
| Draw calls / tris per zone | not observable headless (`?profile=1` ticks require a live GPU frame loop; `window.__sorlProfile` mirror added for automated capture) | ≤250 renegotiable | env-bound |
| TTI (first interactive stage) | `character-loading` overlay clears on GLB `onLoad`; zone props show labeled "LOADING PROPS" placeholders under Suspense | interactive before all zones | structurally satisfied; timing env-bound |
| Preload boundedness | zone set is finite (13 GLBs, ~7 MB) + session-retained cache — bounded, but **eager**: default path mounts all zone props at once; `LAB_ZONE_LOADER=1` path still streams all zones into cache after first ensure | no unbounded preload | bounded-but-eager — acceptable at current size; revisit if zone count/size grows |
| GLB repeat downloads | session cache (`zone-asset-loader`) + React Suspense cache — no re-download on zone revisit (loader unit-tested) | no repeated downloads | satisfied by construction + tests |

### Follow-ups filed

- Real-GPU FPS/draw-call pass on desktop + mid-range mobile (device farm or
  manual) — env-bound, required before sign-off.
- If zone assets grow materially, make `LAB_ZONE_LOADER=1` the default and
  drop the background `preloadZoneAssets` fan-out to neighbor zones only.

## Measured results — P1.8 real-GPU draw-call pass (2026-12-10, commit pending)

Environment: local `npm run dev` (Vite+Express :8080), **headed Chromium on
the dev machine's real GPU**, viewport 1440×900, `?profile=1`, zone reached
via LAB pill navigation with settle wait. Per-frame draw calls are deltas
over ~60–85 frames per 2 s sample window (all composer passes included).

### Before reduction (baseline, same session/machine)

| Viewpoint | Draw calls/frame | Visible meshes |
| --- | --- | --- |
| Atrium / idle (`zone: none`) | ~272–283 | 442 |
| command-centre | ~398 (climbing to ~490) | 442 |
| humanoid-bay | ~403–434 | 442 |
| ai-research | ~216 → ~490 | 442 |
| robotics-sim | ~336 → ~488 | 442 |
| bio-research | ~344 → ~492 | 442 |
| engineering-workshop | ~282 → ~497 | 442 |
| observation-gallery | ~325–346 | 442 |

Attribution (`topGroups`): `sorl-lab-environment` 192 meshes (truss
chords/hangers/diagonals), `sorl-physics-props` 20, each `sorl-zone-*` 16
(workstation boxes), plus GLB props/ambience/hotspots.

### Reduction applied (P1.8 levers a + d)

- **(a) merge/instance static boxes** — new `InstancedBoxes` component
  groups static boxes by material signature into one `InstancedMesh` per
  material. `LabEnvironment` (~190 boxes → ~6 draws), `LabZoneSet`
  workstations (112 boxes → ~3 draws), `LabPhysicsProps` shards
  (20 meshes → 2 dynamic instanced draws).
- **(d) frustumCulled audit** — instanced groups spanning the whole shell
  correctly set `frustumCulled={false}`; all other meshes retain default
  per-mesh frustum culling.
- Ambience (lever b) already ~1 draw/zone — no change needed. Mobile LOD
  (lever c) deferred — desktop budget met without it.

### After reduction

| Viewpoint | Draw calls/frame | Visible meshes |
| --- | --- | --- |
| Atrium / idle | ~152–169 | 137–138 |
| command-centre | ~182 | 138 |
| humanoid-bay | ~181 | 138 |
| ai-research | ~106 | 138 |
| robotics-sim | ~145 | 138 |
| bio-research | ~183 | 138 |
| engineering-workshop | ~149–204 | 138 |
| observation-gallery | ~129–167 | 138 |

**Result: ≤250 draw-call budget met in every measured viewpoint (~55–60%
reduction vs baseline peak).** No renegotiation required. Still env-bound:
mid-range mobile FPS floor, 3G TTI delta, and per-device draw calls.

## Measured results — env-assets composition, headless pass (2026-12-16, `a03f459`+)

Environment: `npx vite --port 8090` (8080 occupied by system Apache),
**headless Chromium, software GL** — draw calls/triangles are real
`renderer.info` values; FPS is NOT measurable here (env-bound). `?profile=1`,
`window.__sorlProfile` sampled over ~120 frames per viewpoint after actor
settle (`SORL // READY`).

| Viewpoint | Draw calls/frame | Triangles/frame (avg) | Visible meshes |
| --- | --- | --- | --- |
| Atrium / idle (`zone: none`) | 78.7 | ~117,800 | 76 |
| command-centre (post-walk) | 62.0 | ~91,700 | 76 |

`topGroups`: `sorl-lab-zones` 14, corridor module 8, `sorl-patrol-agents` 6,
remainder unnamed/shell meshes ≤3 each. Command-centre reads lower than
atrium because frustum culling drops off-screen zone shells at close range.

**Result: ≤250 draw-call budget met with ~69% headroom at both viewpoints.**
Env-assets composition is dramatically lighter than the retired greybox
(152–204 calls/viewpoint in the P1.8 headed pass). Still env-bound: real-GPU
FPS, mid-range mobile, per-zone sweeps beyond command-centre, 3G TTI.

## Measured results — throttled-3G TTI pass (2026-12-12, commit `9fbe414`+)

Environment: local `npm run dev` (Vite+Express :8080), **headed-equivalent
headless Chromium via Playwright**, viewport 1440×900, cold cache.
Throttle: CDP `Network.emulateNetworkConditions` — **400 kbps down/up,
400 ms RTT** (spec's Slow-3G method). TTI proxy = first sustained-quiet
point after FCP (no longtask >50 ms for 500 ms, past `loadEventEnd`).

| Metric | Measured |
| --- | --- |
| DOMContentLoaded | ~591.7 s |
| `load` event | ~591.7 s |
| FCP / LCP | ~592.6 s |
| TTI proxy (sustained quiet) | ~611.5 s |
| Long tasks | 27 tasks, ~21.4 s total main-thread blocking |
| Wall time | ~613 s (~10.2 min) |

**Interpretation:** absolute numbers only — a before/after delta vs the
pre-P1.5 baseline SHA was not reconstructable post-hoc. Caveats: measured
against the **dev server** (unbundled/unminified modules, no compression),
so production-build transfer sizes will be substantially smaller; real
Slow-3G devices also apply CPU throttling not emulated here. The dominant
cost is the eager asset fan-out already filed as a P3.4 follow-up
(14 MB character GLB + ~7 MB zone GLBs ≈ 420 s of transfer alone at
50 KB/s). Still env-bound: real-device 3G run, mid-range mobile FPS floor.
