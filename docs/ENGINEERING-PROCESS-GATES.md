# Engineering Process Gates

Canonical rules for when specs are required, how phases are gated, and how spec
documents are maintained. Agent-facing summary lives in `AGENTS.md` →
"Engineering process gates"; session conventions in `CLAUDE.md` →
"Work-order workflow". This file is the detailed source of truth.

## Role of each artifact

| Artifact | Path | Role |
|---|---|---|
| Spec requirements | `.claude/specs/<feature>/requirements.md` | What must be true (EARS) |
| Spec design | `.claude/specs/<feature>/design.md` | How it will be built |
| Spec tasks | `.claude/specs/<feature>/tasks.md` | Authoritative task list during implementation |
| Work-order doc | (ad-hoc or `docs/`) | Phased execution record for non-spec work |
| DoD | `docs/DEFINITION-OF-DONE.md` | Canonical done checklist |

Specs follow the KFC workflow in `.claude/system-prompts/spec-workflow-starter.md`:
requirements → design → tasks, each gated on explicit user approval.

## When a spec is required

A work order MUST produce spec artifacts under `.claude/specs/<feature-name>/`
(kebab-case) BEFORE implementation code is written when ANY of the following
hold:

| Trigger | Threshold |
|---|---|
| File-count | Estimated to modify **more than 5 files** |
| Subsystem span | Touches **more than 2 top-level subsystems** — `client/`, `server/`, `shared/`, `prisma/`, `workers/`, `airflow/`, `deploy/`, `terraform/`, `scripts/`, `e2e/`, `packages/`, or any other top-level implementation directory |
| Cross-cutting surfaces | Regardless of file count: `shared/` (API contracts), `prisma/` (schema/migrations), auth/security paths (`server/routes/` auth handlers, auth/security services, `firebase.json`, `firestore.rules`, `.githooks/`, `workers/autoresearch/evaluator.py`) |

Explicitly exempt (DoD still applies): single-file bug fixes, docs-only edits,
config tweaks, small refactors under all thresholds.

**Scope growth rule:** if a work order grows mid-execution to cross any
threshold, pause implementation, create the spec artifacts, then resume.

**Authority rule:** wherever spec artifacts exist, `tasks.md` is the
authoritative task list — work-order docs defer to it.

## Phase gates (work orders)

- Declare ALL phases up front before phase 1, each with: name, scope,
  per-phase verification step, and status field
  (`pending | verified | committed`).
- Each phase ends with observable evidence: command output, test results,
  log, or screenshot.
- No commit until that phase's evidence exists and has been reviewed.
- Failed verification → fix or report. Never commit partial work or proceed
  to the next phase.
- Multi-session orders record per-phase status in `tasks.md`, the work-order
  doc, or commit messages so state survives session boundaries.
- One phase = one commit (`CLAUDE.md` convention). Commits stay scoped to a
  single phase.
- Final report distinguishes **verified** outcomes (command run, output
  observed in-session) from **environment-bound** outcomes (require live
  infra, credentials, or external services).

Template: `docs/WORK-ORDER-TEMPLATE.md`.

## Spec hygiene

- Every spec document carries a status line directly under its H1:

  ```markdown
  **Status:** draft | in-progress | done
  **Updated:** YYYY-MM-DD
  ```

  `draft` = being authored / awaiting approval gates; `in-progress` =
  approved and being implemented; `done` = all `tasks.md` items complete
  and verified.
- `tasks.md` is updated in the same commit as the implementation it records.
- Parent tasks roll up: a parent is marked complete only when all subtasks
  are complete.
- When a spec is `done`, archive it in the final commit:
  `git mv .claude/specs/<feature>/ .claude/specs/archive/<feature>/`.
  `.claude/specs/` then lists active work only; archived specs keep their
  status lines for provenance.
- Spec drift: if implementation deviates from the spec, update the spec via
  the appropriate KFC sub-agent (`spec-requirements` / `spec-design` /
  `spec-tasks`; main thread handles find/replace and formatting only).
  Never let the spec silently diverge.

## Definition of Done

Canonical checklist: `docs/DEFINITION-OF-DONE.md`. `AGENTS.md` embeds an
inline copy for session-start visibility — keep both in sync; the `docs/`
file is canonical.

## Enforcement

| Mechanism | Location | Behavior | Opt-out |
|---|---|---|---|
| Advisory pre-commit check | `.githooks/pre-commit` (second block) | Prints a reminder when a staged set crosses spec thresholds (>5 files or cross-cutting paths) with no `.claude/specs/` artifact. **Never blocks** — heuristic only, false positives expected and acceptable. | Ignore the warning; hooks are repo-local via `git config core.hooksPath .githooks` |
| Agent-facing docs | `AGENTS.md`, `CLAUDE.md`, this file | State thresholds and DoD so agents self-gate at session start | n/a — documentation |
| CI lint | — | **Deliberately not added (non-goal).** A `tasks.md` checkbox linter was evaluated and rejected: maintenance cost outweighs value; the staged-file heuristic covers the practical case locally. | n/a |

Hooks are opt-in per clone (`git config core.hooksPath .githooks`); the
evaluator immutability guard in the same file remains blocking and is
unaffected by the advisory block.
