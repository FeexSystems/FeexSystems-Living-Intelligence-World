# Noir Classic Workbench (Phase 2) — Tasks

**Status:** done  
**Updated:** 2026-12-31  

## Wave 0 — Branch & Spec
- [x] Create branch `feat/noir-classic-workbench-phase2` from `feat/noir-classic-workbench` (`36b7f29`)
- [x] Create `.claude/specs/noir-classic-workbench-phase2/{requirements,design,tasks}.md`

## Wave 1 — Scoped Noir Tokens & Overlay Guard
- [x] Add scoped `.noir-workbench` shadcn HSL variables and `:autofill` rules in `client/styles/noir-classic.css`
- [x] Extend `isNoirWorkbenchRoute` in `client/App.tsx` to cover `/dashboard*`, `/admin*`, and auth routes

## Wave 2 — Noir Auth Shell, `AuthNav`, and 5 Auth Routes
- [x] Update `client/components/navigation/AuthNav.tsx` (`role="region"`, `h-11`, `#050505`)
- [x] Create `client/components/noir/NoirAuthShell.tsx` and export from `client/components/noir/index.ts`
- [x] Migrate `Login.tsx`, `Register.tsx`, `ForgotPassword.tsx`, `ResetPassword.tsx`, and `EmailVerification.tsx` onto `NoirAuthShell` with autofill + password toggle

## Wave 3 — `DashboardLayout` & Dashboard Overview Polish
- [x] Redesign `client/components/DashboardLayout.tsx` (Noir shell, `#050505` sidebar, `Escape` drawer, `role="region"` toolbar, no nested `<main>`, accurate `<h1>` title, `NoirStatusBar`)
- [x] Polish `client/pages/dashboard/index.tsx` and fix broken `bg-zinc-900/800` classes in `index.tsx` and `analytics.tsx`

## Wave 4 — Tests, Docs, Local Gates & Live Chrome Check
- [x] Add `client/test/components/DashboardLayout.test.tsx`
- [x] Update `CHANGELOG.md` and sync this checklist
- [x] Pass `eslint`, `typecheck`, targeted Vitest, and `npm run build`
- [x] Fix `link-in-text-block` axe finding by underlining inline auth footer links (`78bed61`)
- [x] Verify `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, and unauthenticated `/dashboard` redirect live in Chrome (`1440×900` & `390×844`) — `5/5` auth routes confirmed **`0` axe violations** and **`0` console errors**
- [x] Push `feat/noir-classic-workbench-phase2` and open Phase 2 PR
