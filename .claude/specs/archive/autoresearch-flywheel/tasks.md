# AutoResearch Flywheel — Implementation Tasks

**Status:** done
**Updated:** 2026-12-07
**Spec:** autoresearch-flywheel
**Design:** `design.md` (v2 schema, guardrails, search, Pareto frontier, shadow canary, append-only history, immutability hooks, Airflow)
**Requirements:** `requirements.md` (REQ-1 … REQ-42)

Conventions used below:
- `WORKER` = `workers/autoresearch`, `RUNNER` = `workers/autoresearch/ratchet_runner.py`
- Verify commands assume repo root and `python` available; server checks use `npm run typecheck` unless noted.
- Every task is independently verifiable; later phases depend on earlier ones.

---

## Phase 1 — Config schema v2 + retrieval consumer (REQ-1 … REQ-9)

- [x] 1.1 Bump `workers/autoresearch/retrieval_config.ts` to `schemaVersion: 2` and add `recencyDecayHalfLifeDays: 90` and `reranker: { enabled: false, vectorBoost: 1.0, provenanceBoost: 0.0 }` per design §2.2; add `// AUTO-MUTABLE:` marker comments naming each parameter; keep `weights` block and `retrievalWeightSum()` unchanged. Verify: `npm run typecheck` passes; file still imports cleanly from `server/lib/services/hybrid-retrieval.service.ts:13`.

- [x] 1.2 Document exclusions in the `retrieval_config.ts` header comment: `embeddingModel` excluded (REQ-5 — no model-routed `similaritySearch` / no re-embedding pipeline in `server/lib/services/embedding.service.ts`) and `chunkSize` excluded (REQ-6 — whole-entity embeddings only). Verify: header block lists both knobs with the "do not add without pipeline" rationale from design §2.1.

- [x] 1.3 Refactor `recencyScore()` in `server/lib/services/hybrid-retrieval.service.ts` (currently hardcoded buckets at lines 46–56) to `0.5 ** (days / halfLife)` clamped to `[0.25, 1.0]`, reading `halfLife` from `RETRIEVAL_CONFIG.recencyDecayHalfLifeDays` (default 90). Verify: unit-check via a quick node/tsx eval or existing test that `days=90, halfLife=90 → 0.5`; `npm run typecheck` passes (REQ-3).

- [x] 1.4 Add `resolveConfig(override?)` helper and an optional `configOverride` parameter to `retrieveWorldHybrid` in `hybrid-retrieval.service.ts`; route all weight/recency/reranker reads through `resolveConfig(override ?? RETRIEVAL_CONFIG)`. Default path must behave identically to today. Verify: `npm run typecheck`; existing navigator route still returns results with `ranking.weights` populated from the incumbent (REQ-1, REQ-23 groundwork).

- [x] 1.5 Implement the minimal deterministic reranker in `hybrid-retrieval.service.ts` per design §2.2: after the `rankedProjects` sort, apply `adjusted = _hybridScore * (1 + vectorBoost * _scores.vector) + provenanceBoost * hasProvenance` when `reranker.enabled`; `enabled=false` or default boosts must be an identity transform. Apply the same pattern to `rankedTechs` where provenance data exists. Verify: with `enabled:false` the top-`limit` ordering is unchanged; `npm run typecheck` passes (REQ-4).

- [x] 1.6 Confirm exclusions stand: grep `server/lib/services/embedding.service.ts` for any model-routing or chunking support; if none exists, ensure `retrieval_config.ts` does NOT declare `embeddingModel`/`chunkSize` (REQ-5, REQ-6). Verify: `grep -n "embeddingModel\|chunkSize" workers/autoresearch/retrieval_config.ts` returns nothing.

## Phase 2 — Guardrails, search space, candidate search (REQ-10 … REQ-22)

- [x] 2.1 Create `workers/autoresearch/guardrails.json` with `version: 1`, `p95_latency_ceiling_ms: 3000`, `provenance_floor: 0.5`, `cost_per_query_ceiling_usd: null`, `max_candidates_per_iteration: 8`, `iteration_time_budget_s: 1500`, and a `promotion` section (`noiseless_recall_delta`, `p95_noise_ms: 250`, `provenance_noise: 0.0`, `rollback_recall_drop: 0.2`) per design §3.1/§6.3. Verify: `python -c "import json; json.load(open('workers/autoresearch/guardrails.json'))"` succeeds.

- [x] 2.2 Create `workers/autoresearch/search_space.json` exactly per design §3.2: declarative parameter map for `weights.{keyword,vector,graph,recency}`, `recencyDecayHalfLifeDays` (min 7, max 3650), `reranker.enabled` (bool), `reranker.vectorBoost` ([0.5,2.0]), `reranker.provenanceBoost` ([0.0,1.0]), plus `weight_sum_band` constraint [0.8,1.2] and `strategy_defaults`. Verify: JSON parses; every key maps to a real `// AUTO-MUTABLE` anchor in `retrieval_config.ts`.

- [x] 2.3 Add anchor resolution + pre-write validation to `ratchet_runner.py`: parse `search_space.json`, locate each parameter via its declared anchor regex (weights block, top level, reranker block), and raise `RuntimeError` (fail closed) if any anchor is missing — extending the current behavior at `ratchet_runner.py:110` to all mutable keys. Verify: temporarily rename `recencyDecayHalfLifeDays` in a scratch copy and confirm the runner rejects before any file write (REQ-8, REQ-9).

- [x] 2.4 Implement `sample_candidate(rng, iteration, candidate_index)` in `ratchet_runner.py`: seeded sub-RNG via `sha256(f"{seed}:{iter}:{idx}")` per design §4.1; uniform sampling over `[min,max]` for floats, Bernoulli for bools; deterministic weight-sum-band repair (rescale into [0.8,1.2]); enforce `max_candidates_per_iteration`. Verify: `--simulate --seed 42` twice produces identical candidate parameter sequences (REQ-16, REQ-17, REQ-22).

- [x] 2.5 Implement `--strategy random|grid` (default `random`), `--candidates-per-iteration N` (default 4, capped by guardrails), `--seed`, and wall-clock early-stop against `iteration_time_budget_s` checked before each candidate. Grid strategy: cartesian product over `strategy_defaults.grid.axes`, seeded shuffle, truncate to N. Verify: `--help` lists flags; `python ratchet_runner.py --simulate --strategy grid --candidates-per-iteration 2 --iterations 1` exits 0 (REQ-16, REQ-18, REQ-41).

- [x] 2.6 Replace `mutate_config`/`_WEIGHT_RE` in `ratchet_runner.py` with `apply_candidate(candidate)` that builds the full new `retrieval_config.ts` source in memory via anchor-based regex substitution and writes once — never partial writes. Remove the scalar-only weight rescale path; constraints come from `search_space.json`. Verify: each applied candidate diffs only numeric/bool literals inside `RETRIEVAL_CONFIG`; out-of-bounds values are skipped without touching the working tree (REQ-8, REQ-37).

- [x] 2.7 Restructure the main loop (`ratchet_runner.py:216-288`): one `autoresearch/<utc>-i<i>` branch per iteration; evaluate N candidates sequentially in-place (write config → evaluate → guardrails → frontier → attribution → history); after all N, commit the promoted winner once or `git reset --hard base_commit`; keep the `finally` restoration to `orig_ref` and branch cleanup verbatim (REQ-18, REQ-38).

## Phase 3 — Pareto frontier + history v2 (REQ-19 … REQ-21, REQ-29 … REQ-33)

- [x] 3.1 Extend `load_best_score()`/`save_best_score()` in `ratchet_runner.py` to `version: 2` format per design §5.1: `incumbent` (config_hash, commit, score, objectives, promoted_at), `frontier[]`, plus top-level `score`/`commit`/`updated_at` mirrors of the incumbent for backward compatibility. Migrate the legacy `{score, commit, updated_at}` shape in memory on load. Verify: existing `best_score.json` loads without error; written file round-trips and `json["score"]` still equals incumbent score (REQ-19).

- [x] 3.2 Implement `dominates()`/`pareto_insert()` in `ratchet_runner.py` per design §5.2: objectives `{score, -p95_latency_ms, provenance_accuracy, -cost_per_query}` (drop cost dimension while `cost_per_query_usd` is null/unmeasurable); return `{"action": "added"|"dominated", "dominated_by"}`. Verify: unit-test via `python -c` importing the module — a strictly-better candidate is `added`, a worse one `dominated` with the dominator's config_hash (REQ-20).

- [x] 3.3 Implement deterministic tie-break per design §5.2/REQ-21: equal scalar `score` → lower `p95_latency_ms` → higher `provenance_accuracy` → lexicographically smaller `config_hash`; remove the `score > best_score` check at `ratchet_runner.py:229` and redefine "win" as frontier insertion + later canary promotion. Verify: code review + a `--simulate` run where a candidate ties incumbent score but has lower p95 promotes (REQ-21).

- [x] 3.4 Implement guardrail evaluation `check_guardrails(report, candidate)` in `ratchet_runner.py`: read `report.p95_latency_ms`/`provenance_accuracy`/`cost` from the latest `results/eval-<utc>.json` (parse full report, not just `SCORE=` line); reject on `p95 > ceiling` (default ≤3000), `provenance < floor`, or unmeasurable-cost knob mutation; name the violated constraint in the verdict. Verify: craft a synthetic report JSON over the ceiling and confirm `rejected-guardrail` regardless of high score (REQ-11–14).

- [x] 3.5 Implement per-case attribution `diff_per_query(candidate_report, incumbent_report)` in `ratchet_runner.py` per design §7.2: diff `per_query` arrays by `id`; `improved` iff `recall_ok` false→true or `expected_type_hits` strictly increases with `recall_ok` true; `regressed` inverse; `null→error` counts as regressed; emit `{improved, regressed, unchanged, detail}`. Verify: two synthetic `per_query` arrays produce the expected buckets; reviewable from history alone (REQ-30–32).

- [x] 3.6 Write history records v2 to `workers/autoresearch/history/<utc>-iter<i>-cand<j>.json` containing all REQ-30 fields: `version:2`, iteration/candidate_index, `config_hash`, `candidate` params, `score`, `objectives`, `previous` (object), `pareto_action`, `dominated_by`, `guardrails` (thresholds used + per-constraint verdicts — REQ-15), `attribution`, `eval_report` path, `commit`, `diff`; retain legacy top-level fields. Verify: run `--simulate --iterations 1 --candidates-per-iteration 2`; inspect both history files; confirm no pre-existing history file was modified (append-only, REQ-29, REQ-30).

- [x] 3.7 Extend `report_evidence()` payload's `autoresearch` block in `ratchet_runner.py` per design §7.4: add `paretoAction`, `guardrailVerdicts`, `improvedCases`, `regressedCases`, `configHash`, `candidateIndex`; keep HMAC signing and skip-with-warning when `WORLD_MODEL_EVIDENCE_SECRET` unset. Verify: with secret unset, run prints the skip warning and exits 0; with a mock HTTP endpoint, payload contains the new fields (REQ-33).

- [x] 3.8 Add `config_hash = sha256(canonical_json(candidate_params))` helper and store it in `best_score.json` frontier entries and history records; it is the join key for `shadow/<hash>.json` filenames and `dominated_by` references. Verify: identical candidate params → identical hash; hash appears in history + frontier entry (REQ-19, §6.1).

## Phase 4 — Shadow route + canary promotion (REQ-23 … REQ-28)

- [x] 4.1 Create `workers/autoresearch/shadow/` directory with `.gitignore` entry (`workers/autoresearch/shadow/`) covering `*.json` and `active.json`; add a README note that these are ephemeral runner artifacts (design §6.1, §8.3). Verify: `git check-ignore workers/autoresearch/shadow/test.json` returns the path; `git status` stays clean after writing a test file.

- [x] 4.2 Add `GET /api/world-model/navigator/shadow?q=…&limit=…` in `server/routes/world-model.ts` beside the existing `/navigator` GET (line ~171), guarded by `hardQueryRateLimiter`: resolve `workers/autoresearch/shadow/active.json` → `{config_hash, path}`, load `shadow/<hash>.json` (cache by file mtime), call `retrieveWorldHybrid(q, limit, override)`; return `404` when no active pointer; never fall back to incumbent silently. Verify: with no `active.json`, route returns 404; with a pointer + config file, returns retrieval results (REQ-23, REQ-27).

- [x] 4.3 Enforce the read-only guarantee (REQ-27): confirm the shadow handler imports only read services (`retrieveWorldHybrid`, `retrieveWorld`, `similaritySearch` reads, `prisma.$queryRawUnsafe` SELECTs); add a Vitest test asserting the shadow route issues no mutating prisma calls (e.g. spy on `prisma.project.create`/`update`/`$executeRaw`) and returns 404 without a pointer. Verify: `npx vitest run` on the new test file passes.

- [x] 4.4 Implement shadow lifecycle helpers in `ratchet_runner.py`: `write_shadow_config(candidate)` → `shadow/<hash>.json` + update `active.json`; `clear_shadow()` after each eval; runner sets `EVAL_NAVIGATOR_PATH=/api/world-model/navigator/shadow` (env var already honored at `evaluator.py:41`) for candidate evals and the production path for incumbent evals. Verify: manual run — set pointer, `EVAL_NAVIGATOR_PATH=.../shadow python evaluator.py` produces a report tagged to the candidate hash; pointer cleared afterwards (REQ-23, §6.2).

- [x] 4.5 Implement the A/B promotion step in `ratchet_runner.py` per design §6.3: after an iteration selects its best guardrail-passing frontier-`added` candidate, re-evaluate incumbent (production path) and candidate (shadow path) once each; compute `Δrecall_at_10`, `Δp95_ms`, `Δprovenance`; promote iff guardrails pass AND `pareto_action=="added"` AND deltas within `guardrails.json promotion.*` thresholds; record `canary` block (promoted, deltas, rule) in the history record. Verify: `--simulate` exercises both promote and `canary-rejected` paths; rejected candidates stay on frontier but `git reset --hard` discards the tree (REQ-24, REQ-25).

- [x] 4.6 Implement `--skip-canary` flag restricted to `--simulate` runs: parser rejects it without `--simulate`; the DAG never passes it. Verify: `python ratchet_runner.py --skip-canary --iterations 1` (no `--simulate`) exits non-zero with a clear error; with `--simulate` it exits 0 (REQ-28).

- [x] 4.7 Implement auto-rollback detection per design §6.4 in `ratchet_runner.py`: store incumbent per-query snapshot at promotion; on each run compare incumbent vs snapshot — if `recall_at_10` drops > `promotion.rollback_recall_drop` (0.2), write a history record with `action: "auto-rollback"`, `rolled_back_from`/`rolled_back_to`, trigger metrics, and create a `autoresearch/rollback-<utc>` branch reverting `retrieval_config.ts` for human merge (never force-push). Verify: simulate a regressed incumbent snapshot and confirm the rollback branch + history record + evidence payload are produced (REQ-26).

- [x] 4.8 Add structured shadow-request logging in the shadow route handler (design §6.4 layer 2): one log line per request with `config_hash`, `latency_ms`, `entity_count`, `mode=shadow`. Verify: hit the route twice and confirm two parseable log lines in server output; no writes occur (REQ-26 groundwork).

## Phase 5 — Immutability hooks + runner write-surface (REQ-34 … REQ-38)

- [x] 5.1 Extend `.githooks/pre-commit` to a `GUARDED` array per design §8.1: `evaluator.py|ALLOW_EVALUATOR_CHANGE`, `benchmark.json|ALLOW_BENCHMARK_CHANGE`, `guardrails.json|ALLOW_GUARDRAILS_CHANGE`, `search_space.json|ALLOW_SEARCH_SPACE_CHANGE` — explicit paths only, loop with per-file env-var check and file-naming block message. Verify: `git add workers/autoresearch/guardrails.json && git commit` is blocked without the env var and permitted with `ALLOW_GUARDRAILS_CHANGE=1` (test on a scratch commit then reset) (REQ-34, REQ-35).

- [x] 5.2 Update `.github/CODEOWNERS` adding explicit `@FeexSystems` lines for `workers/autoresearch/benchmark.json`, `guardrails.json`, `search_space.json` matching the existing `evaluator.py` entry. Verify: `grep -n "autoresearch" .github/CODEOWNERS` lists all four guarded files (REQ-36).

- [x] 5.3 Audit `ratchet_runner.py` write surface: confirm writes occur only to `retrieval_config.ts`, `best_score.json`, `history/*`, `results/*` (via evaluator), and gitignored `shadow/*`; add a code comment block listing this contract and a guard assertion that `CONFIG_PATH`-adjacent writes never target guarded files. Verify: `grep -n "write_text\|open(" ratchet_runner.py` reviewed against the §8.3 matrix; no guarded path appears (REQ-37).

- [x] 5.4 Add a regression test/script (e.g. `workers/autoresearch/test_ratchet.py` or a `scripts/` check) asserting: (a) history filenames are unique per run (`<utc>-iter<i>-cand<j>.json`), (b) no history file is opened for writing twice, (c) `--simulate` deterministic seeds reproduce identical candidate sequences. Verify: `python -m pytest workers/autoresearch/test_ratchet.py` or equivalent passes; run twice to confirm determinism (REQ-29, REQ-22).

- [x] 5.5 Verify branch lifecycle end-to-end (REQ-38): run `python workers/autoresearch/ratchet_runner.py --simulate --iterations 2 --candidates-per-iteration 2 --seed 1`; confirm `autoresearch/*-i*` branches created per iteration, win commits retained, losses reset, `git status` clean and original ref restored afterward. Verify: `git branch --list 'autoresearch/*'` and `git log --oneline -3` show expected state; `git status --porcelain` empty.

## Phase 6 — Airflow DAG + documentation (REQ-39 … REQ-42)

- [x] 6.1 Update `airflow/dags/autoresearch_world_model.py`: extend `params` to `{iterations: 3, candidates_per_iteration: 4, strategy: "random", seed: null}` and pass `--candidates-per-iteration {{ params.candidates_per_iteration }} --strategy {{ params.strategy }}` (and `--seed` when set) in `bash_command`; retain `execution_timeout=timedelta(hours=2)`, `max_active_runs=1`, `schedule="0 2 * * *"`, `retries=1`. Verify: `python -c "import ast; ast.parse(open('airflow/dags/autoresearch_world_model.py').read())"` and DAG renders in `airflow dags list`/`dag.test` if available (REQ-39).

- [x] 6.2 Implement failure-signature alerting per design §10: runner prints `[ratchet] FAIL signature=<hash>` on guardrail/config-structure `RuntimeError` (exit 1) and a distinct marker on dirty-tree refusal (exit 2); document in the DAG docstring that two consecutive identical signatures should page via existing Airflow alerting, and add `on_failure_callback` stub or note. Verify: force a dirty tree (`echo x >> tracked_file`) and confirm exit code 2 + distinct marker; restore tree (REQ-40).

- [x] 6.3 Re-validate the time budget (REQ-41): worst case `3 iter × 4 cand × (1 eval + ≤2 canary evals)` ≈ 36 evaluator invocations; confirm `iteration_time_budget_s: 1500` per iteration × 3 + overhead < 2h `execution_timeout`; document the arithmetic in the DAG docstring. Verify: `--simulate` run with `--iterations 3 --candidates-per-iteration 4` completes well under budget and exits 0 with `budget_exhausted` unset.

- [x] 6.4 Update docs per REQ-42: `AGENTS.md` (add AutoResearch flywheel section: mutable surface, guardrails, search strategy, shadow canary path, immutable-artifact list), `CLAUDE.md` if it documents the ratchet, `CHANGELOG.md` entry, and header comments in `ratchet_runner.py` + `retrieval_config.ts` describing schema v2, guardrails.json, search_space.json, canary, and rollback. Verify: `grep -n "flywheel\|guardrails.json\|search_space.json\|navigator/shadow" AGENTS.md CHANGELOG.md` returns hits (REQ-42).

## Final verification

- [x] 7.1 **Dry-run ratchet — win path:** with a running dev server (`npm run dev`, Postgres up), run `python workers/autoresearch/ratchet_runner.py --simulate --iterations 2 --candidates-per-iteration 2 --seed 7`; confirm it exercises frontier insertion, canary promotion, history v2 records, and exits 0. Then run a real (non-simulate) single-iteration dry check only if `EVAL_API_BASE` is reachable: `python workers/autoresearch/ratchet_runner.py --iterations 1 --candidates-per-iteration 1`. Verify: history files created, `best_score.json` remains valid v2, `git status` clean afterward.

- [x] 7.2 **Dry-run ratchet — revert/regression path:** run `--simulate --iterations 3 --candidates-per-iteration 2 --seed 3` and confirm at least one iteration produces `pareto_action: "dominated"` or `rejected-guardrail`/`canary-rejected` with `git reset --hard` leaving no leaked mutations; confirm `--simulate` alternation still exercises both outcomes. Verify: inspect `history/*.json` for non-`added` actions and `git branch -D` cleanup of losing branches.

- [x] 7.3 **Immutability + full-suite check:** attempt `git add workers/autoresearch/search_space.json && git commit --dry-run`-equivalent staged check to confirm the hook blocks without `ALLOW_SEARCH_SPACE_CHANGE=1`; run `npm run typecheck` and `npm test` (or targeted vitest for the shadow route); confirm `git status --porcelain --untracked-files=no` is clean on the caller's branch. Verify: all checks green; no guarded file modified.
