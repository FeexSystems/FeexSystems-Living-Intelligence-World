# Noir Classic Workbench (Phase 3) — Design

**Status:** in-progress  
**Updated:** 2026-12-31  

## Wave 1 — Secondary Routes (`NoirAppShell`)
- Extend `isNoirWorkbenchRoute(pathname)` in `client/App.tsx` for `/world/compare`, `/world/*` (leaving exact `/world` untouched), `/robotics`, `/robotics/*`, `/operations`, `/rental`, `/farm`, and `/knowledge`.
- Wrap all states (`loading`, `error`/`not found`, `ready`) in `<NoirAppShell surface="...">`, remove `FullWidthNav`, `AppleDock`, `AmbientLivingBackground`, and replace nested `<header>` tags with `<div>`.
- Add missing semantic `<h1>` on `WorldCompare.tsx`, `id`/`name` on search inputs, and underline any inline links inside prose.

## Wave 2 — Dashboard Subpages (12 Files)
- Replace inner `<h1>` tags with `<h2 className="text-lg font-semibold tracking-tight text-white">`.
- Replace `#00ff41` with `emerald-400` (positive/live) or monochrome `white` (neutral/brand).
- Replace rainbow/light-mode utilities (`bg-purple-500`, `bg-green-100`, `bg-yellow-50`, `bg-blue-50`, `bg-gray-50`, `bg-linear-to-br`) with Noir `#0a0a0a` / `#111111` hairline surfaces.
- Upgrade `text-[10px]` headings/KPI values/descriptions without altering any tested copy or data-honesty behavior.

## Wave 3 — Admin Subpages (7 Files)
- Replace inner `<h1>` tags with `<h2 className="text-lg font-semibold tracking-tight text-white">`.
- Align severity/chart bars in `admin/security.tsx`, `admin/health.tsx`, and `admin/subscriptions.tsx` to monochrome + restrained semantic `emerald-400`/`amber-400`/`red-400`.
