# Noir Classic Workbench (Phase 3) — Tasks

**Status:** done  
**Updated:** 2026-12-31  

## Wave 0 — Branch & Spec
- [x] Fix Codex P2 on PR #190 (`f0bdd65`)
- [x] Create `feat/noir-classic-workbench-phase3`
- [x] Create `.claude/specs/noir-classic-workbench-phase3/{requirements,design,tasks}.md`

## Wave 1 — Secondary Public & Domain Surfaces
- [x] Extend `isNoirWorkbenchRoute` in `client/App.tsx`
- [x] Migrate `WorldDetail.tsx` and `WorldCompare.tsx` onto `NoirAppShell`
- [x] Migrate `RobotCatalog.tsx` and `RobotDetail.tsx` onto `NoirAppShell`
- [x] Migrate `Operations.tsx`, `RentAll.tsx`, `FarmPlug.tsx`, and `Knowledge.tsx` onto `NoirAppShell`

## Wave 2 — Dashboard Subpages (12 Files)
- [x] Demote duplicate `<h1>` → `<h2>`, remove `#00ff41` & light/rainbow utilities, polish typography across all 12 `client/pages/dashboard/*.tsx` files

## Wave 3 — Admin Subpages (7 Files)
- [x] Demote duplicate `<h1>` → `<h2>` and align chart/status bars across all 7 `client/pages/admin/*.tsx` files

## Wave 4 — Verification, Docs & PR
- [x] Update `CHANGELOG.md` and sync this checklist
- [x] Pass `eslint`, `typecheck`, targeted Vitest, and `npm run build`
- [x] Verify `/world/compare`, `/world/feex-world-os`, and `/robotics` live in Chrome (`1440×900` & `390×844`) — `3/3` routes confirmed pure `#000000`, `0` overlays, `0px` overflow, **`0` axe violations** (mounted)
- [x] Push `feat/noir-classic-workbench-phase3` and open Phase 3 PR
