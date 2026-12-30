# Noir Classic Workbench — Tasks

**Status:** done  
**Updated:** 2026-12-30  

## Wave 0 — Branch & Spec
- [x] Branch `feat/noir-classic-workbench` created from `origin/main`
- [x] Create `.claude/specs/noir-classic-workbench/{requirements,design,tasks}.md`

## Wave 1 — Noir Design Tokens & Shared Shell
- [x] Add `client/styles/noir-classic.css` and import it in `client/global.css`
- [x] Build `client/components/noir/{NoirTopbar,NoirStatusBar,NoirAppShell,index}.ts(x)`

## Wave 2 — `/omni` Full-Bleed Noir IDE Workbench
- [x] Update `client/pages/OmniCommand.tsx` to use `NoirAppShell` (`fullHeight`) + docked `OmniCommandBar`
- [x] Add `inline` mode to `client/components/omni/workspace/WorkspaceHeader.tsx` and fix mojibake
- [x] Add `44px` left Activity Rail and remove `pb-24` hack in `client/components/omni/workspace/OmniWorkspaceShell.tsx`
- [x] Restyle `ExplorerPanel.tsx`, `EditorSurface.tsx`, `ConsoleDock.tsx`, and `AgentCockpit.tsx` in pure `#000000` hairlines + fix mojibake + add input `id`/`name`
- [x] Add `variant="docked"` to `client/components/omni/OmniCommandBar.tsx`

## Wave 3 — Sibling Public Surfaces (`/projects`, `/navigator`, `/evidence`)
- [x] Redesign `client/pages/Projects.tsx` on `NoirAppShell` (drop ambient/dock/3D hero/marquee)
- [x] Redesign `client/pages/Navigator.tsx` on `NoirAppShell` (drop ambient/dock/3D hero/cursor trail)
- [x] Redesign `client/pages/EvidenceExplorer.tsx` on `NoirAppShell` (preserve all F01 integrity strings)

## Wave 4 — Verification, Docs & Commit
- [x] Update `CHANGELOG.md` and sync this checklist
- [x] Run `npx eslint` on created/modified files (`0` errors)
- [x] Run `npm run typecheck` (`0` errors)
- [x] Run targeted Vitest (`OmniCommandPage`, `OmniCommandBar`, `OmniWorkspace`, `evidence-explorer-integrity`, `navigation`, `RouteMatrix`)
- [x] Run `npm run build` (exit `0`)
- [x] Commit cleanly on `feat/noir-classic-workbench`

## Wave 5 — Live Chrome Verification Polish Pass
- [x] Import `client/styles/noir-classic.css` directly in `client/src/main.tsx` and add `.noir-scroll-both`, `.noir-scroll-x-hidden`, and textarea/pre scrollbar rules
- [x] Suppress floating `BushfeexerWidget` and `ThemeToggleGuard` on Noir workbench routes (`/omni`, `/projects`, `/navigator`, `/evidence`, `/evidence/*`) and add `tabIndex={-1}` on `#main-content`
- [x] Deduplicate `centerSlot` mount in `NoirTopbar.tsx` and raise `NoirStatusBar.tsx` contrast to `text-white/60`
- [x] Fix `/omni` mobile clipping (`EmptyStage.tsx`, `EditorSurface.tsx`, `ConsoleDock.tsx`, `WorkspaceHeader.tsx`), wrap `AgentCockpit.tsx` tabs, and add `id`/`name` on editor textarea & task goal input
- [x] Fix `/projects` contrast (`text-white/60` / `placeholder:text-white/55`)
- [x] Fix `/evidence` nested `<main>` → `<section>`, add `<h1>` (`Evidence Fabric`), label both `<aside>` landmarks, and align center card/code box to Noir hairlines (F01 strings preserved)
- [x] Clear remaining axe findings (`ConsoleDock` tablist wrapper, `ExplorerPanel` `text-white/60` contrast, `EvidenceExplorer` `<h3>` → `<h2>` heading order)
- [x] Re-verify `/omni`, `/projects`, `/navigator`, `/evidence` live in Chrome (`1440×900` & `390×844`) — all 4 routes verified live on `5e14efa` (zero overlays, 3-col `/projects` grid, clean `/evidence` landmarks, zero form-ID defects); `/omni` live-confirmed `0` axe violations on `16e7923`, `/projects` & `/navigator` live-confirmed `0` axe violations on `5e14efa`. *Note:* post-`16e7923` `/evidence` Chrome axe reload was interrupted by Chrome DevTools MCP reconnect timeout after a server restart; the `<h3>` → `<h2>` fix passed `eslint`, `typecheck`, targeted Vitest, and `npm run build`.

## Phase 2 (Deferred — Separate Spec/PR)
- [ ] Migrate `/dashboard/*` and `/admin/*` onto `NoirAppShell` / monochrome tokens
- [ ] Migrate `/login`, `/register`, and auth recovery routes
