# Noir Classic Workbench (Phase 2) — Requirements

**Status:** in-progress  
**Updated:** 2026-12-31  

## Scope

Extend the Modern-Classic Noir Monochromatic (`#000000`) Workbench design system (established in Phase 1 / PR #189) across the authenticated operations surfaces and guest-only authentication routes:

- **Shared Dashboard & Admin Shell:** `client/components/DashboardLayout.tsx` (covers all `/dashboard/*` and `/admin/*` pages)
- **Dashboard Overview & Analytics Polish:** `client/pages/dashboard/index.tsx`, `client/pages/dashboard/analytics.tsx`
- **Auth Navigation & Shell:** `client/components/navigation/AuthNav.tsx`, `client/components/noir/NoirAuthShell.tsx`
- **Auth Routes (5):** `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`
- **Scoped Tokens & Overlay Guard:** `client/styles/noir-classic.css`, `client/App.tsx`

Out of scope (unchanged): `/` (landing), `/world` (3D Spatial Galaxy), Phase 1 routes (`/omni`, `/projects`, `/navigator`, `/evidence`), backend APIs, schemas, and auth logic.

## Functional & Non-Functional Requirements

1. **Pure Noir Monochrome (`#000000`):** Every Phase 2 route renders on `#000000` canvas with `#050505` rails, `#0a0a0a` surfaces, `#111111` inputs, `rgba(255,255,255,0.08–0.16)` hairlines, and `#ffffff` primary CTAs with `#000000` text. Zero ambient glow blobs (`AmbientLivingBackground`) and zero colliding bottom-right overlays (`BushfeexerWidget`, `ThemeToggleGuard`, `GlobalHoloKaiHotbar`) on Phase 2 routes.
2. **Landmark & Heading Hygiene:** Every route inside `App.tsx`'s `<div id="main-content" role="main">` must avoid nested `<main>` and nested `<header>` (`banner`) landmarks (`AuthNav` and `DashboardLayout` toolbar use `role="region"`), expose exactly one semantic `<h1>`, and label `<aside>`/`<nav>` landmarks uniquely.
3. **WCAG 2.2 AA Contrast & Scrollbars:** No `text-white/10..40` utilities anywhere under `client/` (`client/test/a11y/contrast.test.ts` stays green). Use `text-white/50+` (`text-white/60` preferred on `#0a0a0a`/`#050505`) and `.noir-scroll` dark thin scrollbars.
4. **Modern Auth Form Autofill & Accessibility:** Apply `autocomplete` (`username`, `current-password`, `new-password`, `given-name`, `family-name`), `spellCheck={false}` on email identifiers, `enterKeyHint`, accessible Show/Hide password toggles, and scoped `:is(:autofill, :-webkit-autofill)` styling without removing focus outlines.
5. **Test & Contract Preservation:** Preserve all existing `data-testid`s, `aria-*` attributes, route guards, validation messages, and accessible link names tested by `navigation.test.tsx`, `login-flow.test.tsx`, `password-reset-flow.test.tsx`, and `email-verification-flow.test.tsx`.
6. **Unit & Live Verification:** Add `client/test/components/DashboardLayout.test.tsx`, pass `eslint`, `typecheck`, targeted Vitest, and `npm run build`, and verify all 5 public/guest-accessible auth routes + unauthenticated `/dashboard` redirect live in Chrome (`1440×900` & `390×844`).
