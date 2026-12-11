# Design — engineering-process-gates

**Status:** done
**Updated:** 2026-12-07

## 1. Overview

This spec codifies lightweight engineering-process gates around the existing KFC spec workflow. The design is intentionally documentation-first: almost every requirement is satisfied by new or edited Markdown plus one advisory (never-blocking) addition to `.githooks/pre-commit`. No runtime code, no new dependencies, no blocking automation.

Canonical sources of truth introduced by this design:

| Artifact | Path | Role |
|---|---|---|
| Process gates doc | `docs/ENGINEERING-PROCESS-GATES.md` | Detailed canonical rules: thresholds, phase gates, spec hygiene, enforcement notes |
| Definition of Done | `docs/DEFINITION-OF-DONE.md` | Canonical DoD checklist |
| Work-order template | `docs/WORK-ORDER-TEMPLATE.md` | Copy-paste template for multi-phase work orders |
| Agent-facing summary | `AGENTS.md` (new section) + `CLAUDE.md` (expanded "Work-order workflow") | Session-start discoverability (Reqs 1, 28, 31) |
| Advisory hook | `.githooks/pre-commit` (new block, appended) | Non-blocking reminder only (Req 27, 29, 30) |

Rationale for placement:

- `AGENTS.md` is the canonical project document that both humans and agents read first (per `CLAUDE.md` line 3 and the repo rules). It gets a compact "Engineering process gates" section that states the thresholds and links to the detailed docs — enough for an agent to decide "do I need a spec?" without opening another file.
- `CLAUDE.md` already has a "Work-order workflow" section (lines 9–23) that partially overlaps this spec. Per Req 31 we extend that section rather than create a competing convention, and we update its minimum-bar wording to reference the canonical DoD.
- `docs/` is where process/checklist documents already live (`PRODUCTION_READINESS_CHECKLIST.md`, `REPOSITORY_HYGIENE.md`, `MAINTENANCE.md`, `docs/governance/`). Uppercase hyphenated filenames match convention (`SECRET-ROTATION-GUIDE.md`, `DUAL-DATABASE-ARCHITECTURE.md`).
- The work-order template lives in `docs/` (not `.claude/`) because it is a human/agent-facing authoring aid, not part of the KFC sub-agent machinery, which is out of scope per requirements §2.

## 2. Work-Order → Spec Bridge (Reqs 1–6)

### 2.1 Threshold definitions (concrete, checkable — Req 33)

A work order MUST produce spec artifacts under `.claude/specs/<feature-name>/` (kebab-case, per `spec-workflow-starter.md` §0) BEFORE implementation code is written when ANY of the following hold:

- **File-count threshold**: estimated to modify **more than 5 files** (Req 2).
- **Subsystem threshold**: spans **more than 2 top-level subsystems** — counted as distinct entries among `client/`, `server/`, `shared/`, `prisma/`, `workers/`, `airflow/`, `deploy/`, `terraform/`, `scripts/`, `e2e/` (Req 2).
- **Cross-cutting surfaces** (spec required regardless of file count) (Req 3):
  - `shared/` — public API contracts / shared types.
  - `prisma/` — database schema or migrations.
  - Auth/security surfaces — `server/routes/` auth handlers, `server/lib/services/` auth/security services, `firebase.json`, `firestore.rules`, `.githooks/`, `workers/autoresearch/evaluator.py`.

Explicitly exempt (Req 4): single-file bug fixes, docs-only edits, config tweaks, and small refactors under the thresholds — the DoD still applies.

Scope growth mid-execution that crosses any threshold → pause, create spec artifacts, resume (Req 5). When spec artifacts exist, `tasks.md` is the authoritative task list (Req 6) — already implied by `spec-workflow-starter.md` line 283; restated in the gates doc.

### 2.2 Where the rule is written

1. `docs/ENGINEERING-PROCESS-GATES.md` §"When a spec is required" — full threshold table with the subsystem list and exemption list.
2. `AGENTS.md` — new section **"Engineering process gates"** containing the threshold summary (the three bullets above, condensed) plus links. This is the file agents actually read at session start.
3. `CLAUDE.md` — "Work-order workflow" gains item 0: "If the order crosses the spec thresholds (see AGENTS.md → Engineering process gates), run the KFC spec workflow first."

Spec naming: `<feature-name>` in kebab-case, matching `spec-workflow-starter.md` (e.g., `engineering-process-gates` itself).

## 3. Definition-of-Done (Reqs 7–14)

### 3.1 Canonical home

`docs/DEFINITION-OF-DONE.md` is the canonical checklist. `AGENTS.md` embeds the checklist inline (it is short enough) so it is visible without a second read; both must stay in sync — the gates doc states AGENTS.md is the session-start copy and the `docs/` file is the canonical text. (Req 7 permits either; we do both deliberately for discoverability.)

### 3.2 Draft DoD checklist text

```markdown
# Definition of Done

A task, phase, or work order is "done" only when every applicable item below passes.
Items that cannot be verified in the current environment MUST be marked
"environment-bound" or "not run" — never claimed as verified.

## Local verification (required when applicable)

- [ ] `npm run typecheck` — clean, 0 errors. (Req 8)
- [ ] Targeted tests for changed code green: `npx vitest run <changed test files>`
      for incremental work; `npm test` for phase-final commits. (Req 9)
- [ ] `npm run build` clean when the change touches `client/` or `server/`
      code. Docs-only and config-only changes are exempt. (Req 10)
- [ ] `npm run lint` introduces no new errors. (repo convention, CONTRIBUTING.md)

## Documentation sync (Req 11)

- [ ] Changelog (`CHANGELOG.md`) updated when user-visible behavior or public
      API contracts (`shared/`, `server/routes/`) change.
- [ ] Relevant `docs/` page updated when architecture, commands, or
      conventions change; spec `tasks.md` updated in the same commit when a
      spec exists (Reqs 22–23).

## Honesty & gating (Reqs 12–14)

- [ ] Final report separates **verified** outcomes (command run, output
      observed in-session) from **environment-bound** outcomes (require
      deployment, credentials, or external services — e.g., Dagger, live
      Postgres/Redis, CI secrets) that could not be verified locally.
- [ ] No commit is created while any locally-verifiable DoD item is failing.
- [ ] Phase-final commits additionally satisfy the phase-gate rules in
      `docs/ENGINEERING-PROCESS-GATES.md`.
```

Notes:

- `npm run typecheck`, `npm test`, `npm run build` all exist in `package.json` (verified: lines 31, 38, 49).
- `npm run build` runs `build:client && build:server`; `CLAUDE.md` line 15 currently cites `npm run build:server` as the minimum bar — Req 31 requires updating that line to reference the DoD rather than leave a conflicting bar.
- "Environment-bound" examples are drawn from `CLAUDE.md` line 23 and line 52 (Dagger CI secrets, live infra).

## 4. Phase Gates for Work Orders (Reqs 15–20)

### 4.1 Work-order template

`docs/WORK-ORDER-TEMPLATE.md` — copy-paste template with required sections:

```markdown
# Work Order: <title>

**Status:** pending | in-progress | done
**Spec:** .claude/specs/<feature>/ (link or "none — under thresholds")

## Objective
<one paragraph>

## Phases
(declare ALL phases up front before phase 1 — Req 15)

### Phase 1 — <name>
- Scope: <files/subsystems touched>
- Verification: <exact command or observable artifact>
- Status: pending | verified | committed

### Phase 2 — <name>
- ...

## Commit plan
- Phase 1 → <commit message intent>
- Phase N → <commit message intent>

## Final report
<filled at completion: verified vs. environment-bound outcomes — Req 19>
```

Rules encoded alongside the template (in `docs/ENGINEERING-PROCESS-GATES.md` §"Phase gates"):

- Phases declared up front with names, scope, per-phase verification step (Req 15).
- Each phase ends with observable evidence: command output, test results, log/screenshot (Req 16).
- No commit until that phase's evidence exists and has been reviewed (Req 17).
- Failed verification → fix or report; never commit partial work or proceed (Req 18).
- Multi-session orders record per-phase status (pending/verified/committed) in `tasks.md`, the work-order doc itself, or commit messages (Req 20). `CLAUDE.md` line 14 ("one phase = one commit") is retained and cross-referenced.
- Final summary distinguishes verified vs. environment-bound (Req 19) — same convention as DoD honesty section.

## 5. Spec Hygiene (Reqs 21–26)

### 5.1 Status field convention

Every spec document (`requirements.md`, `design.md`, `tasks.md`) gains a status line directly under its H1:

```markdown
**Status:** draft | in-progress | done
**Updated:** YYYY-MM-DD
```

- `draft` — being authored / awaiting approval gates.
- `in-progress` — approved and being implemented.
- `done` — all `tasks.md` items complete and verified.

For `tasks.md`, parent tasks roll up: a parent is marked complete only when all subtasks are (Req 23) — consistent with `spec-workflow-starter.md` line 284.

### 5.2 tasks.md update rules

- Mark a task complete in `tasks.md` in the same commit as the implementation (Req 22). `spec-workflow-starter.md` already requires this in default mode (line 283); the gates doc makes it a cross-cutting rule for work orders too.
- `tasks.md` is the authoritative task list wherever spec artifacts exist (Req 6, Req 21).
- Spec drift: if implementation deviates, update the spec via the appropriate KFC sub-agent (`spec-requirements`/`spec-design`/`spec-tasks` for content; main thread for find/replace/formatting) — never let the spec silently diverge (Req 25, Req 26, per `spec-workflow-starter.md` lines 291–305).

### 5.3 Archival

When a spec is `done`:

- `git mv .claude/specs/<feature>/ .claude/specs/archive/<feature>/` in the final commit of that work (Req 24).
- `.claude/specs/archive/` is created on first use; archived specs keep all three documents and their status lines for provenance.
- Decision: archive-by-directory (not a status-only flag) because it keeps `.claude/specs/` listing = active work only, which is what agents scan. Documented in the gates doc and `CLAUDE.md` spec section.

## 6. Enforcement (Reqs 27–30)

### 6.1 `.githooks/pre-commit` — advisory block

Append a second block after the existing evaluator guard (keep `set -e` semantics safe: the advisory must never `exit 1`). Behavior:

- Collect staged files via `git diff --cached --name-only`.
- Warn (stdout only, commit proceeds) when the staged set looks like a gated work order but carries no spec/hygiene signal:
  - stages **more than 5 files**, OR touches `shared/`, `prisma/`, or auth/security paths (§2.1 list),
  - AND stages **no** `.claude/specs/**` file and no `docs/DEFINITION-OF-DONE.md`-relevant doc — i.e., no spec artifact accompanying the change.
- Warning text points to `docs/ENGINEERING-PROCESS-GATES.md` and states explicitly it is advisory.
- Heuristic limitation documented in the hook header: it cannot know intent; false positives are expected and acceptable because it never blocks (Req 27's "SHALL document why impractical" fallback is not needed since this check is feasible as advisory).

Sketch:

```bash
# --- Advisory: engineering-process gates (non-blocking) ---
STAGED=$(git diff --cached --name-only)
COUNT=$(printf '%s\n' "$STAGED" | grep -c . || true)
CROSS=$(printf '%s\n' "$STAGED" | grep -E '^(shared/|prisma/|firebase\.json|firestore\.rules|\.githooks/|workers/autoresearch/evaluator\.py)' || true)
SPEC=$(printf '%s\n' "$STAGED" | grep -c '^\.claude/specs/' || true)
if [ "$SPEC" -eq 0 ] && { [ "$COUNT" -gt 5 ] || [ -n "$CROSS" ]; }; then
  echo "pre-commit: advisory — this change crosses spec thresholds"
  echo "  (>5 files or shared//prisma//auth surface) with no .claude/specs/"
  echo "  artifact staged. See docs/ENGINEERING-PROCESS-GATES.md."
  echo "  This is a reminder only; the commit is allowed."
fi
```

### 6.2 CI lint

**Decision: not added.** Req 29 makes any CI check optional/advisory, and Req §2 excludes heavyweight automation. The staged-file heuristic above covers the practical case locally; a `tasks.md` checkbox linter adds maintenance cost for marginal value. Documented as a deliberate non-goal in the gates doc so future sessions don't re-litigate it.

### 6.3 Documentation of enforcement (Req 30)

- Hook header comment in `.githooks/pre-commit` describes the advisory block, its heuristic, and its non-blocking nature.
- `docs/ENGINEERING-PROCESS-GATES.md` §"Enforcement" lists each mechanism, location, behavior, and opt-out (opt-out = ignore the warning; hooks are repo-local via `git config core.hooksPath .githooks` anyway).
- `CLAUDE.md` "Immutability guards" bullet (line 43) extended with one sentence noting the advisory gate check.

## 7. Files to create / modify

### Create

- `docs/ENGINEERING-PROCESS-GATES.md` — canonical detailed rules (§2–§6 of this design, expanded).
- `docs/DEFINITION-OF-DONE.md` — DoD checklist per §3.2.
- `docs/WORK-ORDER-TEMPLATE.md` — template per §4.1.
- `.claude/specs/archive/` — created on first archival (`.gitkeep` optional; directory need not exist until used).

### Modify

- `AGENTS.md` — add "Engineering process gates" section: threshold summary, DoD checklist (inline), spec hygiene summary, links to the three docs, hook pointer.
- `CLAUDE.md` — expand "Work-order workflow": spec-threshold pre-check, phase status recording, link DoD; update line 15 minimum bar to reference `docs/DEFINITION-OF-DONE.md`; extend spec section with status field + archive convention; extend hooks bullet.
- `.githooks/pre-commit` — append advisory block per §6.1, update header comment.

## 8. Requirements → Design mapping

| Req | Satisfied by |
|---|---|
| 1 | `docs/ENGINEERING-PROCESS-GATES.md` + `AGENTS.md` section |
| 2–3 | Threshold table in gates doc §2.1; summarized in `AGENTS.md`; referenced in `CLAUDE.md` |
| 4 | Exemption list in gates doc §2.1 |
| 5 | Scope-growth rule in gates doc §2.1 + `CLAUDE.md` workflow item |
| 6 | `tasks.md` authoritative — gates doc + restated from `spec-workflow-starter.md` |
| 7–11 | `docs/DEFINITION-OF-DONE.md` + inline copy in `AGENTS.md` |
| 12–13 | DoD "Honesty" section; mirrors existing `CLAUDE.md` line 23 convention |
| 14 | DoD gating bullet; enforced socially/by agent, not by blocking hook |
| 15–20 | `docs/WORK-ORDER-TEMPLATE.md` + gates doc §"Phase gates"; `CLAUDE.md` one-phase-one-commit retained |
| 21–26 | Gates doc §"Spec hygiene": status field, tasks.md rules, `archive/` convention, KFC sub-agent routing preserved |
| 27 | Advisory block in `.githooks/pre-commit` (feasible as non-blocking; never `exit 1`) |
| 28 | `AGENTS.md` + `CLAUDE.md` both reference gates and DoD |
| 29 | CI lint deliberately not added; decision documented (non-goal per §2) |
| 30 | Hook header + gates doc §"Enforcement" |
| 31 | `CLAUDE.md` line 15 updated to point at DoD; no contradictory bars remain |
| 32 | All docs written agent-agnostic; templates are copy-paste |
| 33 | All thresholds are numeric/path-based (5 files, 2 subsystems, named dirs, exact commands) |

**Documentation-only vs. files created:** every requirement is met by Markdown edits/creations except Req 27/30, which additionally require the `.githooks/pre-commit` edit. No TypeScript, schema, or test changes.

## 9. Risks / open points

- **Hook false positives**: any >5-file commit without a staged spec file warns. Accepted — advisory only, and the warning text explains the threshold so users can self-assess.
- **Dual DoD copies** (`docs/` + `AGENTS.md`) could drift. Mitigation: `AGENTS.md` copy states the `docs/` file is canonical and is kept verbatim-short; gates doc notes to update both together.
- **Existing in-flight specs** lack status lines. Convention applies going forward; backfilling is optional and out of scope.
- **Subsystem list** in §2.1 enumerates top-level dirs observed in the repo; the gates doc should instruct agents to treat the list as "top-level implementation directories" so new top-level dirs (e.g., `packages/`) count as subsystems too.
