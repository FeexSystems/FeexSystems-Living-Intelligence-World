# Noir Classic Workbench (Phase 2) — Tasks

**Status:** in-progress  
**Updated:** 2026-12-31  

## Wave 0 — Branch & Spec
- [x] Create branch `feat/noir-classic-workbench-phase2` from `feat/noir-classic-workbench` (`36b7f29`)
- [x] Create `.claude/specs/noir-classic-workbench-phase2/{requirements,design,tasks}.md`

## Wave 1 — Scoped Noir Tokens & Overlay Guard
- [ ] Add scoped `.noir-workbench` shadcn HSL variables and `:autofill` rules in `client/styles/noir-classic.css`
- [ ] Extend `isNoirWorkbenchRoute` in `client/App.tsx` to cover `/dashboard*`, `/admin*`, and auth routes

## Wave 2 — Noir Auth Shell, `AuthNav`, and 5 Auth Routes
- [ ] Update `client/components/navigation/AuthNav.tsx` (`role="region"`, `h-11`, `#050505`)
- [ ] Create `client/components/noir/NoirAuthShell.tsx` and export from `client/components/noir/index.ts`
- [ ] Migrate `Login.tsx`, `Register.tsx`, `ForgotPassword.tsx`, `ResetPassword.tsx`, and `EmailVerification.tsx` onto `NoirAuthShell` with autofill + password toggle

## Wave 3 — `DashboardLayout` & Dashboard Overview Polish
- [ ] Redesign `client/components/DashboardLayout.tsx` (Noir shell, `#050505` sidebar, `Escape` drawer, `role="region"` toolbar, no nested `<main>`, accurate `<h1>` title, `NoirStatusBar`)
- [ ] Polish `client/pages/dashboard/index.tsx` and fix broken `bg-zinc-900/800` classes in `index.tsx` and `analytics.tsx`

## Wave 4 — Tests, Docs, Local Gates & Live Chrome Check
- [ ] Add `client/test/components/DashboardLayout.test.tsx`
- [ ] Update `CHANGELOG.md` and sync this checklist
- [ ] Pass `eslint`, `typecheck`, targeted Vitest, and `npm run build`
- [ ] Verify `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, and unauthenticated `/dashboard` redirect live in Chrome (`1440×900` & `390×844`)
- [ ] Push `feat/noir-classic-workbench-phase2` and open Phase 2 PR
