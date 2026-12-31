# Noir Classic Workbench (Phase 3) — Requirements

**Status:** in-progress  
**Updated:** 2026-12-31  

## Scope

Complete the Modern-Classic Noir Monochromatic (`#000000`) Workbench rollout across remaining secondary public/domain routes and polish heading hierarchy, typography, and contrast across all 19 `/dashboard/*` and `/admin/*` subpages:

- **Wave 1 — Secondary Public & Domain Routes (8 files + `App.tsx`):** `WorldDetail.tsx`, `WorldCompare.tsx`, `RobotCatalog.tsx`, `RobotDetail.tsx`, `Operations.tsx`, `RentAll.tsx`, `FarmPlug.tsx`, `Knowledge.tsx` (leaving `/` and exact `/world` 3D Spatial Galaxy untouched).
- **Wave 2 — Dashboard Subpages (12 files):** `client/pages/dashboard/*.tsx` — remove duplicate inner `<h1>` tags, eliminate `#00ff41` neon accents and light-mode/rainbow utility classes, upgrade readable body/KPI typography.
- **Wave 3 — Admin Subpages (7 files):** `client/pages/admin/*.tsx` — remove duplicate inner `<h1>` tags, align chart bars and status pills to Noir monochrome + restrained semantic colors (`emerald-400`/`amber-400`/`red-400`).

## Requirements

1. Every Wave 1 route uses `NoirAppShell`, suppresses colliding bottom-right floating widgets via `isNoirWorkbenchRoute`, avoids nested `<main>` / `<header>` landmarks, and exposes exactly one semantic `<h1>` in every render state.
2. Every `/dashboard/*` and `/admin/*` page yields a single `<h1>` (owned by `DashboardLayout`), zero `#00ff41` neon leftovers, zero light-mode background classes (`bg-green-100`, `bg-yellow-50`, `bg-blue-50`, `bg-gray-50`, `bg-purple-500`), and passes `client/test/a11y/contrast.test.ts`.
3. All existing honesty/verification tests, `DashboardLayout.test.tsx`, `RouteMatrix.test.tsx`, `eslint`, `typecheck`, and `npm run build` remain green.
4. Live Chrome verification passes on `/world/compare`, `/world/feex-world-os`, and `/robotics` at `1440×900` and `390×844` with `0` axe violations.
