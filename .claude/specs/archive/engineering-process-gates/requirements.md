# Requirements — engineering-process-gates

**Status:** done
**Updated:** 2026-12-07

## 1. Overview

This specification codifies lightweight engineering-process gates for this repository: (a) a bridge between ad-hoc "work orders" (phased execution directives used in Claude Code / agent sessions) and the existing KFC spec-driven workflow (`.claude/system-prompts/spec-workflow-starter.md`, specs under `.claude/specs/<feature>/`), (b) a standard Definition-of-Done, (c) phase verification gates for multi-phase work orders, (d) spec-document hygiene rules, and (e) lightweight, automation-where-feasible enforcement.

Motivation: a 4-phase "Self-Hosted Production Mining" work order was recently executed successfully, but each session currently decides ad hoc when a spec is required, what "done" means, and what verification evidence is sufficient. These requirements standardize those decisions so all agents and sessions follow the same gates without adding heavyweight bureaucracy.

## 2. Scope and Non-Goals

### In Scope

- Threshold criteria defining when a work order requires spec artifacts before implementation.
- A documented Definition-of-Done checklist referenced by agent-facing docs.
- Phase declaration and per-phase verification-evidence requirements for work orders.
- Spec lifecycle hygiene (tasks.md updates, archival of completed specs).
- Lightweight enforcement mechanisms (hooks, reminders, optional CI checks).

### Out of Scope

- Changes to the KFC sub-agent architecture itself (`spec-requirements`, `spec-design`, etc.) or the approval-gate workflow in `spec-workflow-starter.md`.
- Mandatory spec creation for every change; small fixes must remain able to skip specs.
- Heavyweight process automation: mandatory external tooling, blocking CI gates on every commit, or per-commit spec drift detection is NOT required (only optional/lightweight enforcement).
- Product/runtime code changes to the FeexSystems application.

## 3. Assumptions

- Claude Code sessions and any agent operating in this repo read `CLAUDE.md` and/or `AGENTS.md` at session start.
- The KFC spec workflow remains the canonical path for spec artifacts; this spec adds gating rules around it, not a parallel spec system.
- "Work order" means an explicit multi-step implementation directive (often multi-phase, sometimes spanning commits) issued in a session, as exemplified by the completed 4-phase production-mining order.
- Spec artifacts live at `.claude/specs/<feature-name>/{requirements.md,design.md,tasks.md}`; the feature name is kebab-case.
- Verification commands referenced in DoD (`npm run typecheck`, `npm test`, `npm run build`) exist in `package.json`.
- Enforcement prefers documentation + optional hooks; heavyweight mandatory automation is out of scope.

## 4. Definitions

- **Work order**: A scoped implementation directive executed by an agent/session, typically with phases and commits.
- **Spec**: The three-artifact bundle produced by the KFC workflow under `.claude/specs/<feature>/`.
- **Phase**: A named, commit-delimited unit of a work order with its own verification step.
- **DoD**: Definition-of-Done checklist codified in `docs/` or `AGENTS.md`.
- **Verification evidence**: Observable output (command output, test results, screenshot/log) proving a phase or task completed correctly.

## 5. Requirements

### 5.1 Work-Order → Spec Bridge

1. The repository SHALL document, in an agent-facing file (`AGENTS.md` or `docs/`), the conditions under which a work order MUST produce spec artifacts before implementation begins.
2. WHEN a proposed work order is estimated to touch more than 5 files OR span more than 2 subsystems (e.g., `server/` + `client/` + `prisma/`), the executing agent SHALL create spec artifacts under `.claude/specs/<feature>/` BEFORE writing implementation code.
3. WHEN a work order is cross-cutting (touches public API contracts in `shared/`, database schema in `prisma/`, or auth/security surfaces), the executing agent SHALL create spec artifacts regardless of file count.
4. WHEN a work order is a small fix (a bug fix, a single-file change, a docs-only edit, or a config tweak), the executing agent MAY skip spec creation, provided the DoD is still followed.
5. IF a work order's scope grows during execution and crosses the thresholds in Req 2–3, THEN the agent SHALL pause implementation and create the required spec artifacts before continuing.
6. WHERE spec artifacts exist for a feature, the executing agent SHALL treat `tasks.md` as the authoritative task list for that feature.

### 5.2 Definition-of-Done

7. The repository SHALL contain a canonical Definition-of-Done checklist document (either a section in `AGENTS.md` or a dedicated `docs/DEFINITION-OF-DONE.md`), stating that a task/phase/order is "done" only when all applicable items pass.
8. The DoD SHALL include: TypeScript typecheck clean (`npm run typecheck`).
9. The DoD SHALL include: targeted tests for changed code green (`npm test` or scoped test invocation).
10. The DoD SHALL include: production build clean (`npm run build`) for any change touching client or server code.
11. The DoD SHALL include: changelog or docs sync when user-visible behavior or public contracts change.
12. The DoD SHALL require honest verification reporting: the agent SHALL distinguish outcomes verified locally (commands run, output observed) from outcomes that are environment-bound (e.g., require deployment, credentials, or external services) and could not be verified in-session.
13. IF an item in the DoD cannot be verified in the current environment, THEN the agent SHALL mark it explicitly as "environment-bound" or "not run" rather than claiming completion.
14. WHEN a commit is created for a task/phase, the commit SHALL NOT be made while any locally-verifiable DoD item is failing.

### 5.3 Phase Gates for Work Orders

15. WHEN a work order defines more than one phase, the order SHALL declare the phases up front (names, scope, and per-phase verification step) before phase 1 implementation begins.
16. EACH phase of a multi-phase work order SHALL end with a verification step producing observable evidence (command output, test results, or equivalent artifact).
17. A phase SHALL NOT be committed until its verification evidence has been produced and reviewed.
18. IF a phase's verification fails, THEN the agent SHALL NOT proceed to the next phase or commit partial work as complete; it SHALL fix or report the failure first.
19. WHEN all phases of a work order complete, the agent SHALL report a final summary distinguishing verified vs. environment-bound outcomes (consistent with Req 12–13).
20. WHEN a work order is executed across multiple sessions, the agent SHALL record phase status (pending/verified/committed) in a durable artifact (spec `tasks.md`, a work-order log, or commit messages) so the next session can resume accurately.

### 5.4 Spec Hygiene

21. The repository SHALL document that spec documents under `.claude/specs/<feature>/` are the source of truth for in-flight features.
22. WHEN a task in `tasks.md` is completed, the executing agent SHALL mark that task complete in `tasks.md` in the same commit or immediately after.
23. WHEN all tasks under a parent task in `tasks.md` are complete, the agent SHALL mark the parent task complete.
24. WHEN a spec's tasks are all complete and verified, the spec SHALL be marked done (status field or moved to an `archive/` or `done/` subdirectory under `.claude/specs/`) within the final commit of that work.
25. IF a spec exists but implementation deviates from it, THEN the agent SHALL update the spec document (via the appropriate spec sub-agent per workflow rules) rather than letting the spec silently drift.
26. Spec document creation/major edits SHALL continue to follow the KFC workflow constraints (sub-agents for content creation; main thread for find/replace and formatting).

### 5.5 Enforcement

27. The repository SHALL provide a pre-commit hook (`.githooks/pre-commit`) reminder that warns (non-blocking) when commits touch spec-managed paths without a corresponding `tasks.md` update, OR SHALL document why this check is impractical — the check MUST NOT block legitimate commits.
28. The DoD and gating rules SHALL be referenced from `AGENTS.md` and/or `CLAUDE.md` so they are discoverable at session start.
29. IF a lightweight CI/static check is added to verify spec hygiene (e.g., `tasks.md` checkbox state), THEN it SHALL be non-blocking or advisory by default; blocking CI enforcement is explicitly a non-goal.
30. WHEN enforcement mechanisms are added, they SHALL be documented (location, behavior, opt-out) in `docs/` or the relevant hook file header.

### 5.6 Cross-Cutting Process Requirements

31. WHEN any requirement in this spec conflicts with an existing convention in `AGENTS.md` or `CLAUDE.md`, the existing canonical docs SHALL be updated to reflect the new gate rather than leaving contradictory instructions.
32. The documentation produced by this spec SHALL be written so both human developers and agent sessions can follow it without additional context.
33. All thresholds and checklists introduced here SHALL use concrete, checkable criteria (file counts, command names, directory paths) rather than subjective judgments.

## 6. Acceptance Summary

- A new agent session reading `AGENTS.md`/`CLAUDE.md` can determine: (a) whether a work order needs a spec, (b) what "done" means, (c) how phases must be gated, and (d) how spec hygiene is maintained.
- Enforcement is lightweight: documentation plus at most an advisory hook; no mandatory blocking automation.
- All requirements are testable via inspection of the produced docs/hook or by simulating a work order against the documented thresholds.
