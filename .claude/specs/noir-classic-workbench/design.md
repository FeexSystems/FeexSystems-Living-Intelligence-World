# Noir Classic Workbench — Design

**Status:** in-progress  
**Updated:** 2026-12-30  

## 1. Visual System (`client/styles/noir-classic.css`)

| Token | Value | Role |
| --- | --- | --- |
| `--noir-canvas` | `#000000` | Primary page and editor canvas |
| `--noir-rail` | `#050505` | Topbar, activity rail, status bar, editor gutter |
| `--noir-surface` | `#0a0a0a` | Sidebars, console dock, cards, metric strips |
| `--noir-elevated` | `#111111` | Active tabs, inputs, docked command bar |
| `--noir-hover` | `#171717` | Interactive hover surface |
| `--noir-border` | `rgba(255,255,255,0.08)` | Default structural hairline |
| `--noir-border-strong` | `rgba(255,255,255,0.16)` | Controls, inputs, elevated cards |
| `--noir-border-active` | `rgba(255,255,255,0.32)` | Focus/selected hairline |

- **Typography:** geometric sans (`Plus Jakarta Sans` / `Space Grotesk`) for UI headings, titles, and buttons; monospace (`Geist Mono` / `JetBrains Mono`) for code, paths, SHAs, branch/model chips, and telemetry.
- **Primary actions:** `#ffffff` fill with `#000000` text (`hover:bg-white/90`); secondary actions: transparent with `1px solid rgba(255,255,255,0.16)`.
- **Scrollbars:** `.noir-scroll` uses `scrollbar-width: thin; scrollbar-color: #666666 #050505; overscroll-behavior: contain; scrollbar-gutter: stable;` plus `@supports not (scrollbar-color: auto)` WebKit fallback resetting `scrollbar-width: auto` with `8px` track/thumb.
- **Responsive grids:** `.noir-card-grid` uses `repeat(auto-fill, minmax(min(100%, 300px), 1fr))` with `.noir-card-container { container-type: inline-size; }`.

## 2. Shared Shell (`client/components/noir/`)

- `NoirTopbar.tsx`: `44px` (`h-11`) bar rendered as `<div role="region" aria-label="Workspace navigation bar">` containing the `FEEX` lockup + surface badge, optional `centerSlot`, `<nav aria-label="Primary surfaces">` (`World`, `Omni`, `Navigator`, `Projects`, `Evidence`), compact auth/Dashboard link, and mobile drawer toggle (`md:hidden`).
- `NoirStatusBar.tsx`: `24px` (`h-6`) footer bar with subtle status dot, context string, and right-aligned metadata pills.
- `NoirAppShell.tsx`: wraps `NoirTopbar` + main content slot + `NoirStatusBar` in a `<div>` (`h-dvh overflow-hidden` when `fullHeight`, `min-h-dvh flex flex-col` for scrolling pages).

## 3. `/omni` Layout Architecture

```text
NoirAppShell (h-dvh, flex-col, overflow-hidden)
├── NoirTopbar (44px) — FEEX OMNI | inline WorkspaceHeader | Primary Nav
├── flex-1 min-h-0 flex
│   ├── Activity Rail (44px) — Explorer, Search, Source Control, Agents, Approvals, Evidence, Tools
│   ├── ExplorerPanel (240px, lg:flex) — Search + tree + open editors + honest Git state
│   ├── Center (flex-1 flex-col min-w-0 min-h-0)
│   │   ├── EditorSurface (flex-1 min-h-0) — STAGE + file buffer tabs
│   │   └── ConsoleDock (border-t) — Terminal / Tests / Problems / Build / Output / Git Diff
│   └── AgentCockpit (320px, xl:flex) — Conversation / Plan / Agents / Activity / Approvals / Evidence / Tools
├── OmniCommandBar (variant="docked") — flush full-width bar + compact ContextChips/suggestions
└── NoirStatusBar (24px) — Ready · branch/executor · surface
```

## 4. Sibling Public Surfaces

- `/projects`: typographic header + 3-cell hairline metric strip + search/domain filter bar + `.noir-card-grid` of `#0a0a0a` repo cards (retaining `useGitHubAuthGuard` modal).
- `/navigator`: typographic header + inline provider status strip + architectural query form (`World` / `Marketing` toggle) + grounded answer panel + 2-column results grid.
- `/evidence`: `fullHeight` desktop 3-column workbench (`280px` project selector & file tree | `1fr` SHA-verified viewer | `300px` provenance ledger & event timeline), preserving all exact integrity strings.

## 5. Phase 2 (Out of Scope for This Branch)

`/dashboard/*`, `/admin/*`, `/login`, and `/register` will migrate onto the same tokens and shell conventions after Phase 1 is verified live in Chrome.
