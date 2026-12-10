# FeexSystems — Living Intelligence World

Read `AGENTS.md` first — it is the canonical project document (tech stack, architecture principles, routes, commands). This file adds Claude Code-specific operating conventions.

## Project identity

FeexSystems.codes is an evidence-backed engineering intelligence platform that turns the FeexSystems GitHub ecosystem into an explorable World Model. See `AGENTS.md` for the nine canonical principles — they are non-negotiable: canonical data + model reasoning, graph-not-list, evidence-not-claims, provider-neutral intelligence, browser-as-projection.

## Work-order workflow

Work arrives as phased "work orders" (plans like the Self-Hosted Production Mining order) or approved specs under `.claude/specs/`. Execute them phase by phase:

0. **Spec-threshold pre-check.** If the order will modify >5 files, span >2 top-level subsystems, or touch cross-cutting surfaces (`shared/`, `prisma/`, auth/security paths), run the KFC spec workflow FIRST — see `AGENTS.md` → Engineering process gates / `docs/ENGINEERING-PROCESS-GATES.md`. Small fixes under the thresholds implement directly.
1. **Explore before writing.** Map existing code paths first; new artifacts should slot into established conventions (see existing services in `server/lib/services/`, routes in `server/routes/`, tests colocated `*.test.ts`).
2. **One phase = one commit.** Keep commits scoped to a single phase; never mix unrelated changes. Record per-phase status (`pending|verified|committed`) in `tasks.md`, the work-order doc, or commit messages so state survives sessions. No commit until the phase's verification evidence exists and has been reviewed — see `docs/WORK-ORDER-TEMPLATE.md`.
3. **Verify before committing.** The bar is the Definition of Done in `docs/DEFINITION-OF-DONE.md`: `npm run typecheck` clean, targeted `npx vitest run <files>` green (`npm test` for phase-final), `npm run build` clean for `client/`/`server/` changes, `npm run lint` no new errors.
4. **Commit message style**: imperative subject + short body explaining *why*, followed by attribution:
   ```
   Co-Authored-By: Claude <noreply@anthropic.com>
   Claude-Session: https://claude.ai/code/<session-id>
   ```
   Check `git log` for the repo's existing message conventions first.
5. **Do not push** unless explicitly asked. Keep `tsc-out.txt` and other scratch files uncommitted.
6. **Report honestly**: the final report MUST separate verified outcomes (command run, output observed in-session) from environment-bound outcomes (require live infra — Dagger CLI, Firecracker host, Airflow worker, CI secrets). List environment-bound caveats separately from code caveats. No commit while any locally-verifiable DoD item is failing.

## Spec-driven development (.claude/)

This repo has a KFC spec workflow under `.claude/`:

- `.claude/system-prompts/spec-workflow-starter.md` — the coordinator prompt: Requirements → Design → Tasks, each gated on explicit user approval before the next phase.
- `.claude/agents/kfc/` — sub-agents: `spec-requirements`, `spec-design`, `spec-tasks`, `spec-judge` (tree-based evaluation for parallel outputs), `spec-impl` (parallel task execution), `spec-test`.
- Specs live in `.claude/specs/<feature-name>/` as `requirements.md`, `design.md`, `tasks.md`.
- **Status field**: every spec doc carries `**Status:** draft|in-progress|done` + `**Updated:** YYYY-MM-DD` directly under its H1. `tasks.md` parent tasks roll up (parent complete only when all subtasks are) and are marked in the same commit as the implementation.
- **Archival**: when a spec is `done`, `git mv` it to `.claude/specs/archive/<feature>/` in the final commit — `.claude/specs/` lists active work only.
- **Drift rule**: if implementation deviates from a spec, update the spec via the KFC sub-agents (main thread only for find/replace and formatting) — never let specs silently diverge.
- Hard rules from the workflow: never create spec documents directly (route through sub-agents); small find/replace edits to spec docs are done by the main thread; tasks execute one at a time in default mode; explicit user approval required at each document gate.

For large new features, prefer this spec workflow over ad-hoc implementation. For bug fixes and small changes, implement directly.

## Engineering conventions

- **TypeScript strict** — `tsc --noEmit` must stay clean; no `any` leaks into shared contracts (`shared/` types are API contracts).
- **Provider-neutral AI** — all model calls go through the `aiService` abstraction / AI gateway; never hardcode a provider. GPUStack is a first-class provider with circuit-breaker failover.
- **Evidence-first** — anything presented as fact needs provenance (repo, SHA, file path, timestamp). Evidence Fabric endpoints use HMAC-SHA256 (`WORLD_MODEL_EVIDENCE_SECRET`) for ingestion.
- **SSE streams** — telemetry and omni-command streams must flush properly and degrade gracefully (procedural fallback is acceptable client-side, clearly labeled).
- **WebGL safeguards** — `dpr={[1, 2]}` on canvases, GLSL plugins registered in both `vite.config.ts` and `vitest.config.ts`.
- **Immutability guards** — `workers/autoresearch/evaluator.py`, `benchmark.json`, `guardrails.json`, and `search_space.json` are protected by `.githooks/pre-commit` (`ALLOW_*_CHANGE=1` opt-ins); don't bypass. Enable hooks with `git config core.hooksPath .githooks` if committing locally. The same hook also emits an **advisory (non-blocking)** engineering-process-gates reminder when a staged change crosses spec thresholds with no `.claude/specs/` artifact — it never blocks commits.
- **AutoResearch flywheel** — see `AGENTS.md` §AutoResearch Flywheel: `retrieval_config.ts` schema v2 is the only mutable surface; candidates are searched per `search_space.json`, guardrailed per `guardrails.json`, evaluated via the `/api/world-model/navigator/shadow` canary path, and promoted through an A/B rule into the `best_score.json` v2 Pareto frontier. History is append-only under `workers/autoresearch/history/`.
- **Python workers** — `workers/autoresearch/` (evaluator.py, ratchet_runner.py, test_ratchet.py) and `airflow/dags/` are stdlib-first; the ratchet runner mutates only `retrieval_config.ts` literals on promotion, never evaluator/benchmark/guardrails/search_space.
- **Tests** — Vitest + MSW; colocated `*.test.ts`. New services need unit tests with the prisma mock helpers. Playwright E2E requires browser binaries (`npx playwright install` if missing — one known local gap).

## Environment notes

- Dev server: `npm run dev` → Vite + Express on port 8080.
- Server-only typecheck: `npx tsc --noEmit -p server/tsconfig.json`.
- Server build emits `dist/server/index-*.js` and `dist/server/worker.mjs` (Bull queue worker entrypoint `server/worker.ts`).
- CI: `.github/workflows/dagger-build.yml` runs the `.dagger/` module — needs `DAGGER_CLOUD_TOKEN`, `NPM_TOKEN`, `WORLD_MODEL_EVIDENCE_SECRET` secrets.
- Deploy artifacts in `deploy/` (Caddy, Nomad, Postgres/pgBackRest) are declarative config + unit-tested clients; they need live infra to validate.
