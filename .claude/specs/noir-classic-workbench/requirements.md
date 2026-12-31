# Noir Classic Workbench — Requirements

**Status:** in-progress  
**Updated:** 2026-12-30  

## 1. Objective

Replace heavy sci-fi/HUD page chrome (`AmbientLivingBackground`, floating `AppleDock`, `CursorDotTrail`, `InfiniteMarqueeTicker`, `hud-bracket`, neon glows, 3D Drei heroes on data pages, and stacked duplicate headers) with a **modern-classic, pure Noir Monochromatic (`#000000`)** workbench aesthetic inspired by the archived `.claude/specs/archive/omni-agentic-ide/assets/` reference mockups.

Phase 1 covers the shared chrome (`NoirAppShell`) and four public engineering surfaces: `/omni`, `/projects`, `/navigator`, and `/evidence`. Phase 2 (`/dashboard/*`, `/admin/*`, `/login`, `/register`) is deferred until Phase 1 is verified live.

## 2. Requirements

- **REQ-NCW-01 (Pure Noir Surface System):** Root `.noir-workbench` surfaces use `#000000` canvas, disciplined grayscale elevation (`#050505`, `#0a0a0a`, `#111111`, `#171717`), `1px` hairline borders (`rgba(255,255,255,0.08)`–`0.32`), sharp classic radii (`4px`–`6px` controls, `0px` pane dividers), and `color-scheme: dark`.
- **REQ-NCW-02 (Restrained Status Semantics):** Chrome remains monochromatic `#000000`/white/gray with inverted `#ffffff`/`#000000` primary actions. Small muted semantic dots/badges are used only for genuine pass/warn/error/live states.
- **REQ-NCW-03 (Shared `NoirAppShell` & Zero Nested Landmarks):** Provide a reusable `44px` topbar (`role="region"`, not `<header>` so it does not nest inside `App.tsx`'s `role="main"` wrapper), `<nav aria-label="Primary surfaces">`, and `24px` bottom status bar. Root element is a `<div>`, never `<main>`.
- **REQ-NCW-04 (`/omni` 5-Region Monochrome IDE):** Full-bleed `100dvh` IDE matching all 3 archived references: `44px` topbar with inline project/branch/executor controls, `44px` left Activity Rail wired to `useOmniWorkspaceStore`, collapsible Explorer sidebar, tabbed Editor/Stage canvas, integrated bottom Console dock, right OMNI AGENT cockpit, **docked full-width bottom Command Bar** (no floating overlap), and `24px` status bar.
- **REQ-NCW-05 (Clean Sibling Public Surfaces):** `/projects`, `/navigator`, and `/evidence` adopt `NoirAppShell` with typographic headers, hairline filter/search bars, container-query responsive grids, and monochrome SHA/provenance chips. No 3D Drei heroes or ambient starfield/dock overlays on these data pages.
- **REQ-NCW-06 (Preserved Contracts & Accessibility):**
  - Preserve `/omni?q=`, `/omni?kfc=`, SSE streaming, voice input (`useSpeechNavigation`), `aria-label="Omni Stage directive input"`, and `useGitHubAuthGuard`.
  - Preserve all `EvidenceExplorer` integrity strings (`Integrity Unverified`, `Artifact content unavailable`, `Git Blob SHA Verified Match`, `SHA Discrepancy Detected`).
  - Eliminate mojibake (`â€¦`, `â—`, `Â·`, `â€”`) in modified Omni workspace files.
  - Give all search/filter inputs explicit `id`/`name` attributes.
  - Apply accessible custom scrollbars (`scrollbar-color`, `scrollbar-width: thin`, WebKit fallback inside `@supports not (scrollbar-color: auto)`), `overscroll-behavior: contain`, and `scrollbar-gutter: stable` per Modern Web Guidance.
- **REQ-NCW-07 (Scope Boundaries):** Landing `/` and 3D Spatial Galaxy `/world` remain untouched. Zero backend API or Prisma schema changes.
