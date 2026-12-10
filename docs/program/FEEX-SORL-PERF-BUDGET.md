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
