# OMNI Agentic IDE — Product and Design Specification

**Status:** draft  
**Updated:** 2026-12-10  

## 1. Product definition

**Product name:** FEEX OMNI — Agentic IDE Playground.  
**Positioning:** The agent-first development interface of FEEX WORLD.  
**Primary route:** /omni; preserve deep links and existing command behavior.  
**Primary user:** A developer or systems architect managing one or more FEEXSYSTEMS projects.  
**Primary job:** Understand a project, direct specialist agents, inspect and modify code in an isolated workspace, run verification, review evidence, and approve the next action.

Omni is not a chat panel bolted onto a code editor. It is a persistent workspace in which conversational intent, code context, agent plans, tools, execution, evidence and review share one task/session model.

## 2. UX principles

1. **Workspace first:** The shell persists across commands. Switching intent changes panels or tabs; it must not erase the active editor, task plan, logs or selected project.
2. **World Model connected:** Project, repository, domain, dependencies and evidence are resolved from canonical World Model records.
3. **Evidence visible:** Every claim about code, test outcomes, branch state, sandbox state, build results and deployment state links to observed data.
4. **Human steering:** Show a plan before consequential execution; support pause, cancel, edit-plan, approve and reject actions.
5. **Agent accountability:** Expose agent identity, role, task ownership, allowed tools, files touched, execution state and review status.
6. **Safe by construction:** Coding happens in a scoped workspace and isolated executor, never on the user's production host or default branch.
7. **Progressive disclosure:** Keep the core editor legible; advanced traces, tool inputs, logs and provenance open in inspectable panels.
8. **Responsive degradation:** Desktop is the primary IDE target. Tablet/mobile can inspect tasks, evidence, diffs and chat; full editing/terminal affordances may collapse or become read-only.

## 3. Target desktop composition

The reference composition has five persistent regions and a global command dock.

| Region | Default position | Purpose | Primary interactions |
|---|---|---|---|
| Workspace header | Top | Project, repository, branch, model/provider, executor and session state | Switch project/workspace; inspect SHA; connection status |
| Explorer rail | Left | File tree, search, symbols, source control and outline | Search/open files; stage view; inspect Git changes |
| Editor canvas | Centre | Editable code tabs, diff, preview and existing visualizers | Edit, navigate, split, compare, preview |
| Omni Agent cockpit | Right | Conversation, task plan, agent roster, tool activity, approvals and evidence | Plan, delegate, inspect, approve, cancel, review |
| Console dock | Bottom | Terminal sessions, tests, problems, build, output and Git diff | Run named tasks; inspect output; jump to diagnostics |
| Omni command dock | Bottom/global | Natural language, voice, file/context attachment, tool scope and execute | Submit command, dictate, attach context, choose mode |

### Header contents

- FeexSystems / OMNI identity.
- Canonical project selector.
- Repository and branch selector.
- Pinned base SHA and dirty-workspace indicator.
- Selected model/provider (display actual configured provider; never imply availability without a provider status observation).
- Executor label: local-readonly, E2B sandbox, or another approved adapter.
- Workspace lifecycle state: creating, ready, busy, stopping, stopped, failed.
- World Model, agents, tools, evidence and notifications entry points.

### Explorer

- Repository-rooted tree with lazy loading and pagination.
- File search and symbol search.
- Open editors and unsaved-buffer indicators.
- Source-control changes and conflict markers.
- World Model links for project, service, dependency and evidence records.
- Never reveal server filesystem paths outside the authorized workspace.

### Editor canvas

- Real editable editor; the existing CodeViewer is a read-only renderer, not the IDE implementation.
- Tabs, dirty indicators, line/column, language, save state and file diagnostics.
- Syntax highlighting, line numbers, keyboard navigation and accessible focus management.
- Diff-first presentation for agent-generated changes.
- Read-only mode for files or workspaces without write authorization.
- Preview / graph / evidence / metrics / marketing / digital-twin views may mount as tabs or split panes inside the persistent shell.
- Preserve existing Stage component visualizers and allow the user to move between code and World Model projections without losing session context.

### Omni Agent cockpit

Sections:
- **Conversation:** user instructions, clarification, updates and final result.
- **Plan:** ordered steps, dependencies, acceptance checks and status.
- **Agents:** actual registered PRIME roster agents and task assignments; proposed functional roles must map to real agents, not appear as fabricated agents.
- **Activity:** timestamped tool calls, job state and redacted outputs.
- **Approvals:** exact action, scope, affected paths, expected side effects and requester.
- **Evidence:** repository SHA, diffs, command result, test run and review report.
- **Usage:** observed execution time, token/provider usage and cost where available. Missing values show unavailable, not zero.

### Console dock

Tabs: Terminal, Tests, Problems, Build, Output, Git Diff and Tasks. Terminal commands are selected from policy-approved named operations. Raw command input, if ever supported, must be treated as an explicit elevated capability and not passed through the LLM director.

### Command dock

- Natural-language prompt.
- Voice input using the existing speech-navigation hook, with explicit start/stop and transcript confirmation for destructive or elevated tasks.
- Add files / selections / World Model entities as task context.
- Mode selector: Ask, Plan, Edit, Validate, Review. Mode names are UI affordances; server policy still governs actions.
- Execute / Stop action with clear busy, timeout and disabled states.
- Keyboard shortcut and accessible labels.
- Preserve /omni?q=... deep links; document any additional parameters before shipping.

## 4. Visual direction

Use the existing FEEXSYSTEMS noir language rather than introducing an unrelated product brand.

- Canvas: near-black / graphite.
- Surfaces: zinc and charcoal layers, restrained glass treatment.
- Text: white, cool grey and muted zinc.
- Accent: controlled indigo / electric blue; violet for agent identity; green only for verified success; amber for approval/warning; red for failure/destructive state.
- Typography: Syne for brand/headlines, Space Grotesk for interface copy, JetBrains Mono for code, paths, IDs and telemetry.
- Components: existing Tailwind, shadcn/ui and Lucide conventions. No extra UI package without a documented evaluation and approval.
- Motion: restrained state transitions, no constant decorative animation in editor/terminal surfaces.
- Density: professional developer tooling; compact information hierarchy without sacrificing readable code.
- Use existing tokens and components where possible; do not fork a second design system.

## 5. Reference-image interpretation

The three reference images communicate:
- A persistent IDE workbench with left explorer, central source editor, lower terminal and right Omni Agent panel.
- A task plan showing discrete steps, specialist-agent activity, execution progress and a visible approval boundary.
- A project/repository-aware FEEX workspace with source control, test results, context-aware commands and FEEX WORLD identity.

Treat all text, fake counts, SHAs, statuses, user avatars, model labels and terminal output inside generated reference imagery as illustrative placeholders. Do not reproduce them as default production values. Production UI must populate each item from actual repository, provider, job, telemetry or identity records.

## 6. Interaction states

Every workspace panel must define loading, empty, stale, permission-denied, disconnected, failed and retry states as appropriate. Job status must come from persisted execution state. Use the repository's established status vocabulary where possible; normalize provider states in the adapter layer.

A task progress bar must be computed from completed plan steps and must not be inferred from LLM-generated prose. A green status must require a verified successful result. Simulated or demo content must be explicitly labelled SIMULATED.

## 7. Accessibility and performance

- Keyboard access to explorer, tabs, editor, command dock and approval controls.
- Visible focus indicators and accessible names.
- Respect reduced-motion settings.
- Avoid excessive re-rendering of large file trees and streamed logs.
- Virtualize long logs and file lists if needed.
- Stream incremental events without overwriting the final persisted job state.
- Keep the editor usable when the right cockpit or bottom dock is collapsed.
