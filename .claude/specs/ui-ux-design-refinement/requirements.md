# UI/UX Design Refinement — Requirements

**Spec:** ui-ux-design-refinement  
**Status:** draft  
**Updated:** 2026-12-27  
**Owner:** Product / Frontend Platform  
**Source:** frontend/backend UI/UX design audit (2026-12-27); see `docs/DESIGN_TOKENS.md`, `docs/CONTRAST_REPORT.md`, `client/components/ui/COMPONENT_INVENTORY.md`, `client/ACCESSIBILITY.md`

## 1. Overview

The FeexSystems platform (React 19 SPA + Express 5 API) ships a deliberate dark "World OS / Holokai" HUD aesthetic built on Radix UI, Tailwind v4, and CSS utility partials. A design audit (2026-12-27) found the design system is sound in intent but fragmented in practice: competing styling systems, duplicated CSS, a broken dark-theme default, 0/49 unit-tested UI components, inconsistent API response envelopes forcing client-side normalization, and unaudited navigation/IA surfaces.

This spec defines the requirements to harden the design system, unify the visual contract, and align frontend/backend API UX — without changing canonical World Model data, evidence schemas, or the provider-neutral `aiService` abstraction.

## 2. Scope

In scope:

- Client-side theme default + dark-mode class toggling (`client/lib/theme.tsx`, `client/App.tsx`)
- Design-token and styling-system unification across Tailwind v4, CSS `@utility`, and raw CSS partials (`client/styles/*`, `client/global.css`, `tailwind.config.ts`)
- Consolidation of duplicated component CSS (notably `.btn-dossier`, `.panel`, `.data-row`, `.nav-tab`) into a single source of truth
- Button/component pattern consolidation: route all interactive elements through `client/components/ui/button.tsx` (cva-based, Radix slot)
- Form input/textarea ARIA baseline propagation (`aria-invalid`, `aria-describedby`, `aria-required`) to match the Login page role model
- API response-envelope standardization (`{ success, data, error?, meta? }`) across `server/routes/*` and removal of the client-side `normalizeNavigatorResponse.ts` workaround
- Unit tests for the top-10 most-used `client/components/ui/*` components (per `docs/COMPONENT_PRIORITY.md`)
- Disposition of 17 unused components (adopt, Storybook-document, or remove)
- Mobile dashboard navigation (drawer / bottom-nav) for `client/components/DashboardLayout.tsx`
- Unified empty states + breadcrumbs on detail pages
- Typography scale documentation (body/heading/mono hierarchy)

Out of scope:

- Canonical World Model data model, evidence ledger schema, or Prisma schema changes
- Provider-neutral `aiService` abstraction interface changes
- Landing-page cinematic scene content (Seven-scene composition) — visual polish only, no scene re-sequencing
- 3D/WebGL scene redesign (Spatial World / sovereign runtime) — safeguards (`dpr={[1,2]}`, GLSL plugin registration) remain unchanged
- Multi-region or multi-datacenter failover
- Backend infrastructure (Nomad, Postgres HA, Redis HA, GPU autoscaling) — covered by `scale-resilience` spec

## 3. Assumptions

- Tailwind v4 is the styling build tool; `@import 'tailwindcss'` + `@config` bridge in `client/styles/global-body-p0.css` remains the entry point
- Radix UI primitives remain the accessibility foundation for interactive components (32/49 already Radix-wrapped)
- `next-themes` or manual `document.documentElement.classList` toggling is acceptable for dark-mode class management
- The server response envelope `{ success, data, error?, meta? }` is the target convention (already used in `server/routes/world-model.ts` metadata/synced routes)
- `shared/api.ts` (or equivalent) is the canonical TypeScript API contract location; changes there are cross-cutting and spec-gated
- Tests run via Vitest; Playwright E2E browser binaries are a known local gap (per `CLAUDE.md` environment notes)

## 4. Requirements — Theme & Visual Defaults (P0)

### 4.1 Theme default
1. The system SHALL default to the `dark` theme on first paint when no `feex-theme` is stored and no `theme` query param is present.
2. The system SHALL toggle the `.dark` class on `<html>` when the theme is `dark`, so Tailwind `dark:` variants and dark-first CSS tokens apply immediately.
3. The system SHALL preserve `localStorage` persistence and `?theme=` query-param override behavior already present in `client/lib/theme.tsx`.
4. The `high-contrast` theme option SHALL remain available and map to forced-colors-compatible overrides.

### 4.2 Contrast
5. On dark surfaces, default text SHALL achieve ≥ 7:1 contrast (AAA) per `--text-on-dark` (#e0e6ed on #000000 = 15.78:1) as documented in `docs/CONTRAST_REPORT.md`.
6. On any light-surface opt-out, focus rings SHALL use `--focus-on-light` (#0066cc, 5.57:1 on white) per WCAG 1.4.11.
7. Phosphor green (#00ff66) SHALL NOT be used as a focus-indicator color on pure-white/light surfaces (1.36:1 fails WCAG 1.4.11).

## 5. Requirements — Design System & Styling Unification (P1)

### 5.1 Single styling source of truth
8. The system SHALL consolidate component CSS utilities (`.btn-dossier`, `.panel`, `.data-row`, `.data-label`, `.data-value`, `.log-console`, `.nav-tab`, `.scanlines`, `.vignette`, `.hud-sensor-strip`) defined in both `client/styles/global-body-p0.css` and `client/styles/sovereign-hud-glass.css` into one canonical location.
9. Duplicate class definitions SHALL be removed; the surviving definition SHALL be the one referenced by active components.
10. CSS `@utility` definitions in `global-body-p0.css` (`glass`, `glass-card`, `hud-bracket`, `scanline-overlay`, `bg-cyber-grid`) SHALL remain the canonical utility layer; raw CSS duplicates SHALL be deprecated.

### 5.2 Design tokens
11. Design tokens (colors, spacing, radius, shadows, transitions) SHALL be defined once as CSS variables in `:root`/`[data-theme="dark"]` and consumed by both Tailwind v4 (`hsl(var(--*))`) and CSS utilities.
12. Token documentation SHALL exist in `docs/DESIGN_TOKENS.md` and be kept in sync with code changes.

### 5.3 Typography
13. The system SHALL document a typographic scale: which font family (Geist Mono, Plus Jakarta Sans, Inter, Space Grotesk, Rajdhani, JetBrains Mono, Roboto Flex) applies to body, headings, UI chrome, and HUD/monospace surfaces.
14. `sans` in `tailwind.config.ts` SHALL use a body-appropriate family (not a mono font as body sans).

## 6. Requirements — Component Library & Consistency (P1)

### 6.1 Button unification
15. All buttons across pages (`client/pages/*`, `client/components/*`) SHALL route through `client/components/ui/button.tsx` using its `variant`/`size`/`isLoading` props.
16. Hand-written inline button `className` variants (e.g., `Login.tsx` `shadow-[...]`, `active:scale-[0.98]`, `backdrop-blur-xl`) SHALL be replaced with `variant="outline"`/`variant="default"` etc.
17. The `.btn-dossier` CSS class SHALL either become a Button variant or be removed in favor of the Button component.

### 6.2 Input / form ARIA baseline
18. `client/components/ui/input.tsx` and `client/components/ui/textarea.tsx` SHALL wire `aria-invalid`, `aria-describedby` (error), and `aria-required` so every form inherits the Login page's a11y baseline without per-page boilerplate.
19. Error messages SHALL use `role="alert"` and be announced via `announceAssertive`/`announcePolite` where focus does not move.

### 6.3 Test coverage
20. The top-10 most-used `client/components/ui/*` components (per `docs/COMPONENT_PRIORITY.md`) SHALL have unit tests (≥ 1 test file each).
21. `client/test/` SHALL import at least one `components/ui/*` module (closing the 0/49 gap identified in `COMPONENT_INVENTORY.md`).

### 6.4 Unused components
22. Each of the 17 unused components SHALL be dispositioned: adopted into a page, documented in Storybook, or removed (with `COMPONENT_INVENTORY.md` updated accordingly).
23. The `sidebar` (770 LOC, zero tests, zero usage) SHALL receive an explicit adopt/remove decision.

## 7. Requirements — API Contract & Backend UX (P1)

### 7.1 Response envelope
24. All `server/routes/*` endpoints SHALL return a consistent envelope: `{ success: boolean, data?: unknown, error?: { code, message, details? }, meta? }`.
25. Endpoints currently returning raw objects (e.g., Navigator raw shapes) SHALL migrate to the envelope or be wrapped by a server-side normalizer.
26. Error status codes SHALL map to user-facing messages via `client/lib/api-client.ts` `handleApiError` (400/401/403/404/409/422/429/500/503) without regression.

### 7.2 Client normalization removal
27. Once the server envelope is universal, `client/lib/normalizeNavigatorResponse.ts` SHALL be removed and its consumers updated to read `response.data` directly.
28. `client/lib/api-client.ts` SHALL remain the single HTTP client with timeout, CSRF, Firebase ID-token, and retry-after handling intact.

## 8. Requirements — Accessibility (P1)

29. All interactive components SHALL retain keyboard navigability and visible focus indicators (`:focus-visible` ring, `:focus:not(:focus-visible)` outline suppression for mouse users).
30. `prefers-reduced-motion: reduce` SHALL disable animations/transitions globally (already present; SHALL be preserved across refactors).
31. `forced-colors: active` (high-contrast mode) SHALL render borders and focus states via CanvasText/LinkText/Highlight system colors.
32. Skip link, ARIA landmarks, `role="alert"` errors, and `aria-live` polite/assertive announcements SHALL remain functional across all refactored pages.

## 9. Requirements — Layout, Navigation & IA (P2)

33. `DashboardLayout.tsx` SHALL provide a collapsible mobile drawer or bottom-nav for viewports below the `tablet` breakpoint (810px).
34. Breadcrumbs SHALL render on detail pages (WorldDetail, EvidenceExplorer, OmniCommand) as a return trail.
35. A unified `EmptyState` component SHALL replace ad-hoc empty/placeholder UI across dashboard pages.
36. Navigation surfaces (primary, subNavigation, adminNavigation, FullWidthNav, AppleDock, GlobalHoloKaiHotbar, Breadcrumbs, AuthNav) SHALL be audited for redundancy; overlapping concepts SHALL be consolidated or documented.

## 10. Requirements — Performance (P3)

37. Route-level code splitting (lazy page imports in `App.tsx`) SHALL be preserved; no previously-lazy page SHALL become eagerly loaded.
38. The 17 unused components SHALL not increase the client bundle unless adopted.
39. WebGL safeguards (`dpr={[1,2]}`, GLSL plugin registration in `vite.config.ts` and `vitest.config.ts`) SHALL remain intact.

## 11. Acceptance Criteria

- `npm run typecheck` clean (0 errors) — verified on a full workstation (timed out in sandbox)
- `npm run build` clean for `client/` and `server/` changes
- `npm run lint` introduces no new errors
- Targeted Vitest tests for changed UI components green
- First paint in dark theme on a fresh reload (no `feex-theme`, no `?theme=`) shows void/obsidian background with phosphor/cyan HUD — not inverted light theme
- All `client/components/ui/button.tsx` variants used consistently; zero hand-written inline button `className` variants in refactored pages
- `{ success, data }` envelope returned by all audited `server/routes/*` endpoints; `normalizeNavigatorResponse.ts` removed
- 0 → ≥10 unit-tested UI components
- Mobile dashboard navigation renders a drawer/bottom-nav at ≤810px
- `docs/DESIGN_TOKENS.md` and `docs/CONTRAST_REPORT.md` in sync with code
- CHANGELOG.md updated for user-visible/public-contract changes (`shared/`, `server/routes/`)

---

**Status:** draft — awaiting your approval at the requirements gate before proceeding to `design.md`.

Please review the requirements above. If they match your intent, confirm approval and I'll proceed to draft `design.md`. If you'd like to add, remove, or re-scope any requirement, let me know now.