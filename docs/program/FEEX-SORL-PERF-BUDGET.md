# FEEX-SORL Performance Budget — Targets to Measure

**Spec:** `.claude/specs/feex-experience-surface-audit/` (Reqs 13, 39)
**Recorded:** 2026-12-09
**Status:** budget contract — these are TARGETS, not measured results. Actual
measurements land in P1 (profiling flag) and P3 (quantified verification).

## Frame-rate targets

| Tier | Target | Class |
|---|---|---|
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
|---|---|---|---|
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
