# AutoResearch Flywheel — Requirements

**Spec:** autoresearch-flywheel
**Status:** done
**Updated:** 2026-12-07
**Baseline:** `workers/autoresearch/` ratchet as of current `main`

---

## 1. Overview

The current AutoResearch ratchet (`workers/autoresearch/ratchet_runner.py`) is a
single-point, nightly hill-climber: it perturbs four fusion weights inside
`workers/autoresearch/retrieval_config.ts`, scores the checkout with the
immutable `workers/autoresearch/evaluator.py`, and commits or reverts against
`workers/autoresearch/best_score.json`. The evaluator scores against the frozen
`workers/autoresearch/benchmark.json` via the live `/api/world-model/navigator`
endpoint, which is served by
`server/lib/services/hybrid-retrieval.service.ts`.

The flywheel extends this ratchet into a broader-but-safer optimization loop:
a wider (yet still evaluator-scored) mutable surface, multi-objective hard
guardrails, population-based candidate search with a Pareto frontier, canary
promotion through a shadow retrieval path, and per-case attribution in append-only
history records. The immutability contract for `evaluator.py` and
`benchmark.json` — enforced by `.githooks/pre-commit` and `CODEOWNERS` — is
preserved and extended to any new immutable artifacts.

## 2. Scope

### 2.1 In scope

- Extending the mutable configuration surface in `retrieval_config.ts`.
- Hard multi-objective guardrails evaluated per candidate before acceptance.
- Grid/random candidate search replacing single-point perturbation.
- Pareto-frontier persistence in `best_score.json` or a successor artifact.
- Shadow/canary retrieval path with A/B recall comparison and auto-rollback.
- Per-benchmark-case improved/regressed attribution in `history/` records.
- Extension of `.githooks/pre-commit` immutable-artifact coverage.
- Changes to `ratchet_runner.py`, `airflow/dags/autoresearch_world_model.py`,
  and server-side retrieval wiring required to realize the above.

### 2.2 Non-goals

- Mutating `evaluator.py` scoring weights (`W_RECALL`, `W_PROVENANCE`,
  `W_LATENCY`) or its metric definition. Scoring changes remain human-reviewed
  via `ALLOW_EVALUATOR_CHANGE=1`.
- Mutating `benchmark.json` without a coordinated `version` bump.
- Optimizing non-retrieval surfaces (AI routing, marketing retrieval in
  `server/lib/marketing/`, Omni-Command orchestration).
- Real-time/online learning; all optimization remains batch/nightly via the
  Airflow DAG.
- Replacing the git-branch ratchet model with an external experiment platform.

### 2.3 Assumptions

- `EVAL_API_BASE` continues to point at a reachable server for evaluation;
  `--simulate` remains the offline dry-run path.
- The working tree must be clean before a run (`tree_is_dirty()` behavior is
  retained).
- PostgreSQL (`world_model_embeddings`, `world_model_projects`,
  `world_model_artifacts`) is reachable from the evaluator host.
- A shadow retrieval path can be addressed via a request-scoped config
  override or a dedicated endpoint without schema changes to canonical data.
- Costs of embedding model changes are bounded by an explicit re-embedding
  budget; model changes are only mutable if the system introduces a
  re-embedding pipeline trigger.

---

## 3. Requirements

### 3.1 Mutable configuration surface

**REQ-1.** The system SHALL keep `workers/autoresearch/retrieval_config.ts` as
the single mutable configuration file consumed by the retrieval path; all new
mutable parameters SHALL be declared inside `RETRIEVAL_CONFIG` (or a successor
export in the same file) so `server/lib/services/hybrid-retrieval.service.ts`
and its consumers read them from one location.

**REQ-2.** Each weight `keyword`, `vector`, `graph`, `recency` SHALL remain
within `[0, 1]` and the four weights SHALL renormalize to a sum within the
accepted band `[0.8, 1.2]` before runtime normalization, preserving current
invariants documented in `retrieval_config.ts`.

**REQ-3.** The system SHALL introduce a parameterized `recencyDecayHalfLife`
(days) in `RETRIEVAL_CONFIG` and SHALL refactor `recencyScore()` in
`server/lib/services/hybrid-retrieval.service.ts` (currently hardcoded day
buckets: <7→1.0, <30→0.8, <90→0.6, <365→0.4, else 0.25) to compute decay from
this half-life; the half-life SHALL be bounded to a documented range
(e.g. `[7, 3650]` days) in both the config comment and ratchet validation.

**REQ-4.** The system SHALL introduce a `reranker` toggle (e.g.
`reranker: { enabled: boolean, ... }`) in `RETRIEVAL_CONFIG` only if a reranker
implementation exists in the retrieval path; if no reranker exists, the
requirement is to introduce the toggle AND wire a minimal deterministic
reranker (e.g. score re-weighting or cross-encoder call behind a feature flag)
consumed by `retrieveWorldHybrid`, such that disabling it reproduces current
behavior exactly.

**REQ-5.** The system SHALL introduce an `embeddingModel` selector in
`RETRIEVAL_CONFIG` only if `server/lib/services/embedding.service.ts` gains the
ability to route `similaritySearch` to embeddings produced by a selectable
model AND a re-embedding pipeline exists to populate vectors for that model.
Until both exist, `embeddingModel` SHALL NOT be added to the mutable surface;
the requirement is to either implement the full chain or exclude the knob.

**REQ-6.** The system SHALL introduce `chunkSize` (or equivalent segmentation
parameter) in `RETRIEVAL_CONFIG` only if the retrieval path operates on
chunked text; `embedding.service.ts` currently embeds whole entities (projects,
technologies) rather than chunks. If chunking is introduced, the mutation MUST
be accompanied by a re-chunk/re-embed job trigger; otherwise the knob SHALL be
excluded from the mutable surface.

**REQ-7.** Any new mutable parameter SHALL carry an explicit `// AUTO-MUTABLE`
or equivalent marker comment identifying it as ratchet-controlled, matching
the convention already used in `hybrid-retrieval.service.ts` line 11.

**REQ-8.** `ratchet_runner.py` SHALL validate every mutated parameter against
its declared bounds BEFORE writing `retrieval_config.ts`; a candidate whose
mutation cannot be applied or is out-of-bounds SHALL be skipped without
touching the working tree.

**REQ-9.** `ratchet_runner.py` SHALL fail closed if `retrieval_config.ts`
structure changes such that a declared parameter cannot be located (current
`RuntimeError` behavior for missing weight keys SHALL extend to all mutable
keys).

### 3.2 Multi-objective guardrails

**REQ-10.** `ratchet_runner.py` SHALL define hard guardrail thresholds as
named constants (or a `guardrails` section in a runner-owned config file —
never in `evaluator.py` or `benchmark.json`): `p95_latency_ceiling_ms`,
`provenance_floor`, and `cost_per_query_ceiling_usd`.

**REQ-11.** A candidate SHALL be rejected regardless of composite `score` if
`report.p95_latency_ms` (already emitted by `evaluator.py` at line 148)
exceeds `p95_latency_ceiling_ms`; the default ceiling SHALL be no greater than
`LATENCY_TARGET_MS` (3000 ms) unless explicitly configured otherwise.

**REQ-12.** A candidate SHALL be rejected regardless of composite `score` if
`report.provenance_accuracy` (already emitted at line 147) falls below
`provenance_floor`.

**REQ-13.** The system SHALL introduce cost accounting for retrieval queries
(e.g. embedding API calls per query, model price metadata) such that
`cost_per_query_ceiling_usd` is measurable; until measurable, candidates that
change cost-relevant knobs (`embeddingModel`) SHALL be rejected outright.

**REQ-14.** Guardrail evaluation SHALL occur before the win/revert decision
and SHALL be recorded in the history record with the violated constraint
named explicitly.

**REQ-15.** Guardrail thresholds SHALL be logged in each history record so
threshold drift between runs is attributable.

### 3.3 Candidate search and Pareto frontier

**REQ-16.** `ratchet_runner.py` SHALL replace the single-point
`mutate_config` perturbation with a search strategy supporting at least
random-uniform sampling over the mutable parameter space; grid search MAY be
added as an alternative strategy selectable via CLI flag
(e.g. `--strategy random|grid`).

**REQ-17.** The search space SHALL be defined declaratively (parameter name →
allowed range/enum) in a runner-owned file or in `retrieval_config.ts`
metadata comments that the runner parses; the space SHALL cover every mutable
parameter introduced under §3.1.

**REQ-18.** Each iteration SHALL evaluate `N >= 1` candidates (configurable
via `--candidates-per-iteration`), where `N > 1` evaluates candidates
sequentially within the same `autoresearch/<timestamp>` branch lifecycle or
on per-candidate branches, and SHALL keep the best guardrail-passing candidate
of that iteration.

**REQ-19.** `best_score.json` (or a successor file such as
`pareto_frontier.json` while keeping `best_score.json` readable for backward
compatibility) SHALL record a Pareto frontier of non-dominated candidates over
objectives `{score, -p95_latency_ms, provenance_accuracy, -cost_per_query}`
rather than a single scalar `score`.

**REQ-20.** A candidate SHALL be added to the Pareto frontier iff no existing
frontier entry dominates it on all objectives and strictly exceeds it on at
least one; dominated candidates SHALL be discarded with a `dominated_by`
reference in the history record.

**REQ-21.** The scalar `score` comparison in the current win path (line 229,
`score > best_score`) SHALL be replaced by frontier-insertion logic; ties on
score SHALL be broken deterministically (e.g. lower p95, then lexicographic
config hash) and documented.

**REQ-22.** `--simulate` mode SHALL produce deterministic candidate sequences
(seedable via `--seed`, as today) that exercise both win and regression paths
without a live API.

### 3.4 Canary promotion

**REQ-23.** The system SHALL introduce a shadow retrieval path (e.g. a
`?retrievalConfig=<id>` query param, header, or dedicated
`/api/world-model/navigator/shadow` route) through which a candidate config can
serve retrieval without mutating the production path.

**REQ-24.** A winning candidate SHALL NOT be committed to the production
`retrieval_config.ts` until it has been promoted through the shadow path and
passed an A/B recall comparison against the incumbent config over the
`benchmark.json` query set (or a designated canary subset).

**REQ-25.** The A/B comparison SHALL report per-objective deltas (recall,
provenance, p95 latency, cost) and SHALL define an explicit promotion rule
(e.g. recall delta ≥ 0 AND p95 delta within noise threshold AND no guardrail
violation); the rule SHALL be encoded in runner-owned code, not in
`evaluator.py`.

**REQ-26.** If post-promotion shadow traffic shows a statistically significant
regression (defined threshold, e.g. recall drop > X% over Y queries), the
system SHALL auto-rollback to the previous production config and record the
rollback in `history/` and Evidence Fabric.

**REQ-27.** The shadow path SHALL be read-only with respect to canonical data:
it SHALL NOT write embeddings, artifacts, or World Model entities.

**REQ-28.** The canary stage SHALL have a bounded duration/traffic fraction
(configurable, default small) and SHALL be skippable via an explicit
`--skip-canary` flag for `--simulate` runs only; production DAG runs SHALL NOT
skip canary.

### 3.5 Win provenance and history

**REQ-29.** Each history record under `workers/autoresearch/history/` SHALL be
append-only: existing files SHALL NOT be modified or deleted by any ratchet
run, and filenames SHALL remain unique per iteration (current
`<utc>-iter<i>.json` scheme or successor).

**REQ-30.** Each history record SHALL include, in addition to current fields
(`iteration`, `score`, `previous`, `delta`, `commit`, `diff`): the candidate
config identifier, guardrail evaluation results, Pareto-frontier action
(`added`/`dominated`/`rejected-guardrail`), and the list of benchmark case IDs
that improved vs regressed.

**REQ-31.** The system SHALL compute per-case attribution by diffing the
candidate's evaluator `per_query` array (already emitted by `evaluator.py`
lines 112–122 into `results/eval-<utc>.json`) against the incumbent's stored
per-query results; a case is "improved" iff its `recall_ok`/`expected_type_hits`
strictly improves, "regressed" iff it strictly worsens.

**REQ-32.** Regression attribution SHALL be stored at case level so a reviewer
can answer "which benchmark queries caused this score change" from the history
record alone, without re-running the evaluator.

**REQ-33.** The Evidence Fabric report (`report_evidence`, currently posting
`autoresearch` metadata) SHALL be extended to include the Pareto action,
guardrail outcomes, and per-case regression counts when configured; it SHALL
remain non-blocking when `WORLD_MODEL_EVIDENCE_SECRET` is unset.

### 3.6 Immutability preservation

**REQ-34.** `.githooks/pre-commit` SHALL continue to reject staged changes to
`workers/autoresearch/evaluator.py` unless `ALLOW_EVALUATOR_CHANGE=1` is set.

**REQ-35.** `.githooks/pre-commit` SHALL be extended to also guard
`workers/autoresearch/benchmark.json` and any new immutable artifact introduced
by this spec (e.g. an immutable scoring/orchestration module), using the same
`ALLOW_*_CHANGE` env-var opt-in pattern; each guarded file SHALL be listed
explicitly, not via broad glob that could mask the mutable config.

**REQ-36.** `CODEOWNERS` SHALL list every file guarded by the pre-commit hook
with the same reviewer as `evaluator.py` today, so bypass requires the same
human review path.

**REQ-37.** `ratchet_runner.py` SHALL never write to `evaluator.py`,
`benchmark.json`, or any pre-commit-guarded file; it SHALL write only to
`retrieval_config.ts`, `best_score.json`/successor, `history/`, and
`results/`.

**REQ-38.** The `autoresearch/<timestamp>` branch/commit/reset flow
(`git checkout -b`, `git commit` on win, `git reset --hard` on loss,
`finally`-block restoration to `orig_ref`) SHALL be preserved for every
candidate evaluation so a failed run cannot leak mutations onto the caller's
branch.

### 3.7 Orchestration

**REQ-39.** `airflow/dags/autoresearch_world_model.py` SHALL be updated so its
params reflect the new search strategy (`iterations`, `candidates`,
`strategy`) while retaining `execution_timeout`, `max_active_runs=1`, the
02:00 UTC schedule, and the clean-tree precondition.

**REQ-40.** The DAG run SHALL fail (non-zero exit) if the runner exits with
the dirty-tree refusal code (currently `return 2`), and Airflow retries SHALL
NOT mask repeated guardrail/config-structure failures — consecutive identical
failures SHOULD trigger a DAG-level alert (implementation via existing
Airflow alerting is acceptable).

**REQ-41.** Total nightly evaluator invocations SHALL be bounded by
`iterations × candidates_per_iteration`; the DAG `execution_timeout` of 2
hours SHALL be re-validated against this budget, and the runner SHALL support
an early-stop when the time budget is exhausted mid-search.

**REQ-42.** Documentation (`AGENTS.md`, `CLAUDE.md`, `CHANGELOG.md`,
`workers/autoresearch/` header comments) SHALL be updated to describe the
flywheel: mutable surface, guardrails, search strategy, canary path, and the
expanded immutable-artifact list.

---

## 4. Traceability to current code

| Concern | Current anchor | Requirement |
|---|---|---|
| Mutable weights | `retrieval_config.ts` `RETRIEVAL_CONFIG.weights`; consumed at `hybrid-retrieval.service.ts:15-16,139` | REQ-1, REQ-2 |
| Recency decay | hardcoded buckets `hybrid-retrieval.service.ts:46-56` | REQ-3 |
| Reranker | does not exist in retrieval path | REQ-4 |
| Embedding model | `embedding.service.ts` `OPENAI_MODEL`/`GEMINI_MODEL` constants; embeddings stored per-entity | REQ-5 |
| Chunking | no chunking; whole-entity embeddings | REQ-6 |
| Score components | `evaluator.py:124-139` | REQ-11–13 (read existing report fields) |
| p95/provenance fields | `evaluator.py:146-149` | REQ-11, REQ-12, REQ-31 |
| Per-query detail | `evaluator.py:112-122` → `results/eval-<utc>.json` | REQ-31, REQ-32 |
| Single-point mutation | `ratchet_runner.py:96-127` `mutate_config` | REQ-16–18 |
| Scalar best | `ratchet_runner.py:69-87`, `best_score.json` | REQ-19–21 |
| Win/revert + history | `ratchet_runner.py:216-288` | REQ-29, REQ-30, REQ-38 |
| Evidence reporting | `ratchet_runner.py:153-181` | REQ-33 |
| Immutable guard | `.githooks/pre-commit` (evaluator.py only) | REQ-34–36 |
| Nightly schedule | `airflow/dags/autoresearch_world_model.py` | REQ-39–41 |

## 5. Open questions

1. Should the Pareto frontier live in `best_score.json` (schema extension) or a
   new `pareto_frontier.json`? REQ-19 permits either; decide at design time.
2. What is the acceptable noise band for A/B recall deltas in canary
   promotion (REQ-25/26)? Depends on benchmark size (currently 5 queries —
   likely too small for statistical significance; may require benchmark
   expansion, which is itself an immutable-artifact change).
3. Does the shadow path need its own rate limiting / auth, given
   `/api/world-model/navigator` is a public route?
4. Is a minimal deterministic reranker (REQ-4 fallback) acceptable, or must
   canary promotion require a real cross-encoder?
