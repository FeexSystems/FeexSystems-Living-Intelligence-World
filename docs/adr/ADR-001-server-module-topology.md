# ADR-001 — Server Module Topology: `server/routes/` is canonical, `server/modules/` is unmounted

**Status:** proposed
**Updated:** 2026-12-13
**Deciders:** (needs a human owner — see "Decision required")
**Related:** `docs/WORKSPACE-AUDIT-2026-12-12.md` (T-08), `AGENTS.md` §Project Structure

---

## Context

The server has two parallel implementations of the same domains.

| Tree | Files | Mounted at runtime? | Evidence |
| --- | --- | --- | --- |
| `server/routes/` | 37 | **Yes** — all 37 are imported and mounted in `server/index.ts` | `server/index.ts` import block |
| `server/modules/` | 147 | **No** — zero runtime imports anywhere | see "Verification" below |

`server/modules/` is organised as a modular monolith with 12 domains (`ai`, `auth`, `billing`,
`devops`, `farm`, `knowledge`, `marketing`, `operations`, `rental`, `security`, `teams`,
`world-model`), each with `domain/`, `application/`, `infrastructure/` layers.

A doc comment in `server/modules/index.ts` already acknowledges the situation:

```text
* Server Modules (Target Modular-Monolith Scaffold — UNMOUNTED AT RUNTIME)
*
* NOTE: Active HTTP routes are currently mounted from `server/routes/` in
* `server/index.ts`. Do not expect edits inside `server/modules/` to serve
* live traffic unless the corresponding domain router is explicitly wired.
```

That comment is accurate and was added as a warning, but it is a comment, not a decision. The
practical consequences are real:

1. **Editing the wrong tree silently does nothing.** A developer adding a handler in
   `server/modules/billing/` will see no traffic reach it and no error explaining why.
2. **Typecheck cannot catch divergence.** Both trees compile, so CI is green regardless of which one
   is "real".
3. **Test coverage is ambiguous.** With 225 test files across a 346-file server surface, a reader
   cannot tell which implementation is under test.
4. **Review cost.** Every architecture discussion re-litigates this because there is no record.

## Verification

```bash
# Zero runtime imports of the modules tree from anywhere in the app:
grep -rE 'from ["'"'"'].*modules/' server/ client/ shared/   # → no matches
```

`server/index.ts` imports 37 route modules, all from `./routes/`. None from `./modules/`.

## Decision

**`server/routes/` + `server/lib/services/` is the canonical runtime topology.** The modular monolith
in `server/modules/` is **not** a second implementation to be maintained; it is an unfinished
scaffold.

This ADR records the *direction* so work stops drifting. It does **not** by itself authorise deleting
147 files — see "Decision required".

## Options considered

### Option A — Delete `server/modules/` (recommended)

**Pros:** removes the fork; 147 files stop consuming typecheck, lint, review and search time; the
documented principle "explore before writing, slot into established conventions" becomes unambiguous.

**Cons:** loses the layering skeleton someone deliberately started; if the modular-monolith migration
is a real roadmap item, this throws away the scaffolding.

**Cost:** ~1 day (delete, fix any dangling imports, update `AGENTS.md` §Project Structure, run gates).

### Option B — Finish the migration

**Pros:** the layering (`domain/` → `application/` → `infrastructure/`) is genuinely better discipline
than route-handlers-calling-Prisma, and would help enforce the "graph not list" principle.

**Cons:** this is a multi-month, high-risk rewrite of a working system. Route-by-route migration while
keeping 2280 tests green is a large programme, not a task.

**Cost:** months. Must be an explicit, resourced programme or it will not happen.

### Option C — Keep both, gate the scaffold in CI (status quo, formalised)

**Pros:** zero migration cost today.

**Cons:** permanent confusion. Two trees, one live. Every new contributor hits the trap.

**Verdict:** this is what is effectively happening now, and it is the worst option precisely because
it is invisible. **Do not choose C.**

## Decision required

A human owner must pick A or B. This ADR cannot be implemented by an agent because:

- **A** deletes 147 files across 12 domains and needs an owner accountable for the loss.
- **B** is a months-long programme needing resourcing.

**Interim mitigation (safe to apply now, does not presuppose A or B):** keep the existing warning
comment, and add a CI guard that fails if `server/modules/` grows — so no one adds a *new* feature to
the dead tree while the decision is pending. See `scripts/check-modules-frozen.mjs` (T-08 follow-up).

## Consequences

- Until decided, `server/modules/` must not receive feature work.
- `AGENTS.md` §Project Structure should state which tree is live (it currently describes
  `server/routes/` as "Route controllers", which is correct but does not warn about the duplicate).
- Any future ADR superseding this one must state the resulting file count and the migration status of
  each of the 12 domains.