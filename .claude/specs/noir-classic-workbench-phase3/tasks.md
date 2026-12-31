# Noir Classic Workbench (Phase 3) — Tasks

**Status:** in-progress  
**Updated:** 2026-12-31  

## Wave 0 — Branch & Spec
- [x] Fix Codex P2 on PR #190 (`f0bdd65`)
- [x] Create `feat/noir-classic-workbench-phase3`
- [x] Create `.claude/specs/noir-classic-workbench-phase3/{requirements,design,tasks}.md`

## Wave 1 — Secondary Public & Domain Surfaces
- [ ] Extend `isNoirWorkbenchRoute` in `client/App.tsx`
- [ ] Migrate `WorldDetail.tsx` and `WorldCompare.tsx` onto `NoirAppShell`
- [ ] Migrate `RobotCatalog.tsx` and `RobotDetail.tsx` onto `NoirAppShell`
- [ ] Migrate `Operations.tsx`, `RentAll.tsx`, `FarmPlug.tsx`, and `Knowledge.tsx` onto `NoirAppShell`

## Wave 2 — Dashboard Subpages (12 Files)
- [ ] Demote duplicate `<h1>` → `<h2>`, remove `#00ff41` & light/rainbow utilities, polish typography across all 12 `client/pages/dashboard/*.tsx` files

## Wave 3 — Admin Subpages (7 Files)
- [ ] Demote duplicate `<h1>` → `<h2>` and align chart/status bars across all 7 `client/pages/admin/*.tsx` files

## Wave 4 — Verification, Docs & PR
- [ ] Update `CHANGELOG.md` and sync this checklist
- [ ] Pass `eslint`, `typecheck`, targeted Vitest, and `npm run build`
- [ ] Verify `/world/compare`, `/world/feex-world-os`, and `/robotics` live in Chrome (`1440×900` & `390×844`)
- [ ] Push `feat/noir-classic-workbench-phase3` and open Phase 3 PR
