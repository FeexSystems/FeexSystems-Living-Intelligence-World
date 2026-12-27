# UI/UX Design Refinement — Design

**Spec:** ui-ux-design-refinement  
**Status:** in-progress  
**Updated:** 2026-12-27  
**Owner:** Product / Frontend Platform  
**Source of truth:** `.claude/specs/ui-ux-design-refinement/requirements.md`

## 1. Overview

The platform ships a deliberate dark "World OS / Holokai" HUD aesthetic on React 19 + Tailwind v4 + Radix UI, served by an Express 5 API. The design audit (2026-12-27) found the intent sound but the execution fragmented: competing styling systems (Tailwind v4 + CSS `@utility` + raw CSS partials), duplicated component CSS, a broken dark-theme default, 0/49 unit-tested UI components, inconsistent API envelopes forcing client-side normalization, and unaudited navigation/IA surfaces.

This design hardens the design system, unifies the visual contract, and aligns frontend/backend API UX. It preserves all canonical invariants: World Model data model, evidence ledger schema, Prisma schema, provider-neutral `aiService`, WebGL safeguards (`dpr={[1,2]}`, GLSL plugin registration), and non-blocking infrastructure initialization.

## 2. Design Stance

1. **Preserve, don't reinvent.** The HUD aesthetic (void/obsidian/surface, phosphor `#00ff66`, cyan `#00f5d4`, glass panels, brackets, scanlines) is canonical. This design consolidates its implementation, not its look.
2. **One source of truth per concern.** Tokens live once as CSS variables; Tailwind consumes `hsl(var(--*))`; raw CSS duplicates are removed.
3. **Radix remains the a11y foundation.** Interactive components stay Radix-wrapped; native `input`/`textarea` gain ARIA wiring without leaving the Radix umbrella.
4. **Envelope standardization is server-led.** The server adopts `{ success, data, error?, meta? }`; the client normalization workaround is deleted only after the server contract is universal.
5. **No new dependencies.** Tailwind v4, Radix, class-variance-authority, lucide-react, sonner, react-hook-form, zod are already in use; no new libraries introduced.

## 3. Current-State Anchors

| Concern | Today | File(s) |
|---------|-------|---------|
| Theme | Defaults to `"light"`; no `.dark` class toggle; dark-first tokens | `client/lib/theme.tsx:33`, `client/lib/theme.tsx:36-39` |
| Styling systems | Tailwind v4 (`@import 'tailwindcss'` + `@config`), CSS `@utility` (`glass`, `hud-bracket`, …), raw CSS partials (`sovereign-hud-glass.css`, `global-body-p0/p1/p2.css`) | `client/styles/global-body-p0.css`, `client/styles/sovereign-hud-glass.css`, `tailwind.config.ts` |
| Design tokens | Split between CSS variables (`--hud-*`, `--glass-*`) and Tailwind HSL tokens | `client/styles/global-body-p0.css:95-162`, `client/styles/sovereign-hud-glass.css:6-23` |
| Duplicated CSS | `.btn-dossier`, `.panel`, `.data-row`, `.log-console`, `.nav-tab` defined in two files | `global-body-p0.css:267-286` vs `sovereign-hud-glass.css:198-221` |
| Button | Canonical `ui/button.tsx` (cva, Radix slot, `isLoading`); hand-written inline variants in `Login.tsx`; `.btn-dossier` CSS class | `client/components/ui/button.tsx`, `client/pages/Login.tsx:186-205` |
| Input/textarea ARIA | Native components, score 1/10 per inventory; Login wires ARIA manually | `client/components/ui/input.tsx`, `client/pages/Login.tsx` |
| UI tests | 0/49 components tested | `client/components/ui/COMPONENT_INVENTORY.md` |
| Unused components | 17 unused (incl. `sidebar` 770 LOC, `command` palette) | `COMPONENT_INVENTORY.md:57-123` |
| API envelope | `{ success, data }` in `world-model.ts` metadata/synced routes; raw objects elsewhere | `server/routes/world-model.ts:789-844` |
| Client normalization | `normalizeNavigatorResponse.ts` absorbs multiple server shapes | `client/lib/normalizeNavigatorResponse.ts` |
| Mobile nav | `DashboardLayout.tsx` desktop-first; `sidebarOpen`/`sidebarCollapsed` state exists | `client/components/DashboardLayout.tsx:59-60` |
| Breadcrumbs | Rendered only in DashboardLayout | `client/components/DashboardLayout.tsx:367-369` |
| WebGL safeguards | `dpr={[1,2]}`, GLSL plugins in `vite.config.ts` + `vitest.config.ts` | AGENTS.md §9 |

## 4. Theme & Visual Defaults (P0)

### 4.1 Approach
- `client/lib/theme.tsx`: change the mount-time default from `"light"` to `"dark"`.
- After mount, toggle `document.documentElement.classList` — add `.dark` when theme is `dark`, remove when `light`/`high-contrast`. `high-contrast` leaves class management to `forced-colors` media query (already handled in `global.css:182-196`).
- Preserve existing `localStorage` (`feex-theme`) and `?theme=` query-param precedence.
- `ThemeToggleButton` cycles `light → dark → high-contrast → light` unchanged; the `aria-label` already reflects the next theme.

### 4.2 Files changed
- `client/lib/theme.tsx` — default value + `useEffect` classList toggle.

### 4.3 Contrast verification
- Dark: `--text-on-dark` (#e0e6ed on #000000 = 15.78:1, AAA) — already defined, no change.
- Light opt-out (if any user selects it): focus ring `--focus-on-light` (#0066cc, 5.57:1 on white) already defined; `global.css:122-126` applies it to `.bg-white:focus-visible` etc.
- Phosphor (#00ff66) never used as focus color on light surfaces (per `docs/CONTRAST_REPORT.md`).

## 5. Styling System Unification (P1)

### 5.1 Approach
- Designate `client/styles/global-body-p0.css` + `tailwind.config.ts` as the canonical token/utility layer.
- Move all surviving component CSS utilities (`.btn-dossier`, `.panel`, `.data-row`, `.data-label`, `.data-value`, `.log-console`, `.nav-tab`, `.scanlines`, `.vignette`, `.hud-sensor-strip`) into `global-body-p0.css` as `@utility` or `@layer components` definitions, consuming CSS variables.
- Delete duplicate definitions from `client/styles/sovereign-hud-glass.css`; keep `sovereign-hud-glass.css` for HUD-specific layout (`.hud-panel`, `.hud-bracket-4`, `.hud-data-row`, `.hud-log-console`, `.mid-grid`) that are genuinely distinct from the page-level utilities.
- Tokens defined once in `:root`/`[data-theme="dark"]`; Tailwind `hsl(var(--*))` and CSS `var(--*)` both consume them.

### 5.2 Files changed
- `client/styles/global-body-p0.css` — add unified utility/component definitions.
- `client/styles/sovereign-hud-glass.css` — remove duplicated classes; keep HUD-specific layout only.
- `tailwind.config.ts` — no new tokens required (existing `--border`, `--input`, `--ring`, etc. already map); verify `sans` family.

### 5.3 Typography
- `sans` → body-appropriate family (Plus Jakarta Sans / Inter), not Geist Mono.
- Document scale in `docs/DESIGN_TOKENS.md`: body, headings, UI chrome, HUD/monospace.

## 6. Component Library & Consistency (P1)

### 6.1 Button unification
- All pages/components route through `client/components/ui/button.tsx` (`variant`/`size`/`isLoading`).
- `Login.tsx` hand-written inline button (`variant="outline"` equivalent inline `className`) → use `Button variant="outline"`.
- `.btn-dossier` CSS class → either a Button variant (`variant="dossier"`) or removal; callers updated to `Button`.

### 6.2 Input / textarea ARIA baseline
- `client/components/ui/input.tsx` and `textarea.tsx`: accept `aria-invalid`, `aria-describedby`, `aria-required` passthrough; default `aria-required="true"` where required prop present.
- Error messages use `role="alert"`; announcements via `announceAssertive`/`announcePolite` (already in `client/lib/announcements.ts`).

### 6.3 Tests
- Top-10 used `client/components/ui/*` (per `docs/COMPONENT_PRIORITY.md`): Button, Card, Badge, Input, Tabs, Select, Dialog, Table, Alert, Form → one Vitest unit test each in `client/test/` or colocated `*.test.ts`.
- At least one `client/test/` file imports a `components/ui/*` module.

### 6.4 Unused components
- Disposition each of 17: adopt / Storybook-document / remove. `sidebar` (770 LOC) gets explicit adopt/remove decision.
- `COMPONENT_INVENTORY.md` updated to reflect disposition.

### 6.5 Files changed
- `client/components/ui/button.tsx` — optional `dossier` variant if `.btn-dossier` retained.
- `client/components/ui/input.tsx`, `client/components/ui/textarea.tsx` — ARIA wiring.
- `client/pages/Login.tsx` — replace inline button className with `Button variant="outline"`.
- `client/test/*.test.ts` (new) — unit tests for top-10 components.
- `client/components/ui/COMPONENT_INVENTORY.md` — disposition log.

## 7. API Contract & Backend UX (P1)

### 7.1 Approach
- Target envelope: `{ success: boolean, data?: unknown, error?: { code: string; message: string; details?: Record<string,unknown> }, meta?: { timestamp, requestId? } }`.
- `server/routes/world-model.ts` already returns `{ success, data }` / `{ success: false, error }` on metadata/synced routes — used as the reference pattern.
- Other route files (`server/routes/*`) audited and migrated to the envelope where they return JSON to the SPA. Endpoints returning raw objects (e.g., Navigator-derived shapes) are wrapped server-side.
- `client/lib/api-client.ts` `handleApiError` status→message mapping (400/401/403/404/409/422/429/500/503) preserved unchanged.
- `client/lib/normalizeNavigatorResponse.ts` deleted after server envelope is universal; consumers read `response.data` directly.

### 7.2 Files changed
- `server/routes/world-model.ts` — confirm/reference envelope pattern (may need no change if already compliant).
- Other `server/routes/*` files — migrate raw JSON responses to envelope (audit-driven, file-level changes logged in `tasks.md`).
- `client/lib/normalizeNavigatorResponse.ts` — deleted.
- `client/lib/api-client.ts` — unchanged (verified already handles envelope + error mapping).

### 7.3 Cross-cutting note
- `shared/api.ts` (or equivalent TypeScript API contract) may need type updates for the envelope — cross-cutting surface, spec-gated, logged in `tasks.md`.

## 8. Accessibility Preservation (P1)

- `:focus-visible` ring (2px phosphor on dark; `--focus-on-light` on light) — preserved in `global.css:113-126`.
- `:focus:not(:focus-visible)` outline suppression — preserved (`global.css:129-131`).
- `prefers-reduced-motion: reduce` — preserved (`global.css:170-179`, `217-226`); new animations respect it.
- `forced-colors: active` — preserved (`global.css:182-196`).
- Skip link, ARIA landmarks, `role="alert"`, `aria-live` polite/assertive — preserved across refactors.
- No change to `skip link` or `announcements.ts`.

## 9. Layout, Navigation & IA (P2)

### 9.1 Mobile dashboard navigation
- `DashboardLayout.tsx`: below `tablet` (810px), replace fixed sidebar with a collapsible drawer (Radix `Drawer` already in `client/components/ui/drawer.tsx`) or bottom-nav. Existing `sidebarOpen`/`sidebarCollapsed` state reused.

### 9.2 Breadcrumbs
- Render `Breadcrumbs` on detail pages (WorldDetail, EvidenceExplorer, OmniCommand) in addition to DashboardLayout.

### 9.3 Empty states
- New `EmptyState` component (Radix-based, icon + heading + optional action button) replaces ad-hoc "No connected technologies found." / loader-only placeholders.

### 9.4 Navigation audit
- Inventory primary / subNavigation / adminNavigation / FullWidthNav / AppleDock / GlobalHoloKaiHotbar / Breadcrumbs / AuthNav; consolidate overlapping labels or document intent per surface.

### 9.5 Files changed
- `client/components/DashboardLayout.tsx` — mobile drawer + breadcrumbs.
- `client/components/ui/EmptyState.tsx` (new).
- Detail pages (`WorldDetail.tsx`, `EvidenceExplorer.tsx`, `OmniCommand.tsx`) — breadcrumbs + EmptyState where applicable.

## 10. Performance Safeguards (P3)

- Route-level lazy loading in `App.tsx` preserved; no lazy page becomes eager.
- Unused components do not enter bundle unless adopted.
- WebGL `dpr={[1,2]}` clamp and GLSL plugin registration in `vite.config.ts` / `vitest.config.ts` untouched.
- Fonts remain consolidated in single render-blocking `<link>` in `index.html`.

## 11. File-by-File Change Plan (requirement → file → action)

| Req | File | Action |
|-----|------|--------|
| 1–4 | `client/lib/theme.tsx` | Default `"dark"`; `classList.toggle('dark', theme === 'dark')` on mount |
| 5–7 | `client/styles/global-body-p0.css`, `client/lib/theme.tsx` | Confirm token usage; no code change beyond theme |
| 8–10 | `client/styles/global-body-p0.css`, `client/styles/sovereign-hud-glass.css` | Consolidate utilities; delete duplicates |
| 11–12 | `client/styles/global-body-p0.css`, `tailwind.config.ts`, `docs/DESIGN_TOKENS.md` | Token single source; update docs |
| 13–14 | `tailwind.config.ts`, `docs/DESIGN_TOKENS.md` | `sans` family; document scale |
| 15–17 | `client/components/ui/button.tsx`, `client/pages/Login.tsx`, callers | `dossier` variant or removal; Login uses `Button variant="outline"` |
| 18–19 | `client/components/ui/input.tsx`, `client/components/ui/textarea.tsx`, `client/lib/announcements.ts` | ARIA wiring; role="alert" errors |
| 20–21 | `client/test/*.test.ts` (new) | Unit tests for top-10 components |
| 22–23 | `client/components/ui/COMPONENT_INVENTORY.md`, component files | Disposition 17 unused; sidebar decision |
| 24–26 | `server/routes/*` | Envelope migration (audit-driven) |
| 27 | `client/lib/normalizeNavigatorResponse.ts` | Delete; update consumers |
| 28 | `client/lib/api-client.ts` | No change (verified) |
| 29–32 | `client/global.css`, all refactored pages | Preserve a11y across refactors |
| 33 | `client/components/DashboardLayout.tsx` | Mobile drawer/bottom-nav |
| 34 | `client/pages/WorldDetail.tsx`, `EvidenceExplorer.tsx`, `OmniCommand.tsx` | Breadcrumbs |
| 35 | `client/components/ui/EmptyState.tsx` (new), dashboard pages | Unified empty states |
| 36 | `client/components/navigation.tsx`, layout files | Nav redundancy audit (doc) |
| 37–39 | `client/App.tsx`, `vite.config.ts`, `vitest.config.ts` | Preserve splitting + WebGL safeguards (no change) |

## 12. Risks / Open Questions

1. **Theme flash on reload.** `useState(() => stored || "light")` runs before `useEffect` toggles `.dark`; a brief light flash is possible on first dark load. Mitigation: inline script in `index.html` reads `localStorage`/`?theme=` and sets `.dark` before React hydrates. Defer to follow-up if not in scope.
2. **`shared/api.ts` envelope types.** If `shared/api.ts` defines response types, changing the envelope is a cross-cutting contract change — requires spec-gated coordination and consumer updates across `client/` and `server/`.
3. **`sidebar` adopt/remove.** 770 LOC, zero tests, zero usage. Decision needed: adopt into DashboardLayout (replacing custom sidebar logic) or remove with inventory note.
4. **`command` palette.** `client/components/ui/command.tsx` (cmdk) unused; launcher implements its own UI. Verify dead code vs missed adoption before removal.
5. **Server route audit breadth.** 40+ route files; envelope migration effort depends on how many return raw JSON to the SPA vs. server-rendered/webhook clients. `tasks.md` will list audited files.

## 13. Acceptance Criteria Traceability

| AC | Covered by |
|----|------------|
| typecheck/build/lint clean | §11 file plan + DoD |
| Targeted Vitest tests green | §6.3 |
| First paint dark on fresh reload | §4 |
| Button consistency, zero inline variants | §6.1 |
| `{ success, data }` universal; normalizer deleted | §7 |
| 0 → ≥10 tested UI components | §6.3 |
| Mobile drawer at ≤810px | §9.1 |
| Docs in sync | §5.2, §5.3, §11 |
| CHANGELOG updated | §11 (user-visible/public-contract changes) |

---

**Status:** in-progress — awaiting your approval at the design gate before proceeding to `tasks.md`.

Please review the design above. If it matches your intent, confirm approval and I'll draft `tasks.md` (the authoritative implementation checklist). If you'd like to adjust scope, file mappings, or the approach to any section, let me know now.