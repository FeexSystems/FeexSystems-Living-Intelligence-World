# AutoResearch Flywheel — Design

**Spec:** autoresearch-flywheel
**Status:** done
**Updated:** 2026-12-07
**Baseline:** `workers/autoresearch/` ratchet as of current `main`
**Source of truth:** `requirements.md` (42 EARS requirements, REQ-1 … REQ-42)

---

## 1. Design overview

The flywheel keeps the existing git-ratchet skeleton — clean-tree check,
`autoresearch/<timestamp>` branch, mutate → evaluate → commit-or-revert,
`finally`-block restoration — and replaces its innards:

```
for iteration in 1..iterations:
    candidates = search(strategy, search_space, seed, N)          # REQ-16..18
    for candidate in candidates:
        apply candidate → retrieval_config.ts (validated)          # REQ-8, REQ-9
        report = evaluate()                                        # evaluator.py (immutable)
        guardrail_verdict = check_guardrails(report)               # REQ-10..15
        frontier_action = pareto_insert(frontier, objectives)     # REQ-19..21
        attribution = diff_per_query(candidate, incumbent)         # REQ-30..32
        record history (append-only)                               # REQ-29, REQ-30
    best_candidate → shadow canary → A/B vs incumbent              # REQ-23..28
    promote (commit to main-line config) or discard                # REQ-24, REQ-38
```

Key structural decisions:

1. **One mutable file, versioned schema.** `retrieval_config.ts` remains the
   single mutable artifact (REQ-1). It gains a `schemaVersion: 2` field and new
   top-level sections; the runner locates parameters by marker comments, not by
   fragile positional regex alone.
2. **Guardrails and search space live in runner-owned JSON**, never in
   `evaluator.py` or `benchmark.json` (REQ-10, REQ-17).
3. **Shadow path is request-scoped, file-free for candidates.** A candidate is
   materialized to `workers/autoresearch/shadow/<config_hash>.json`; the
   shadow endpoint resolves it per request. Production `RETRIEVAL_CONFIG` is
   untouched until promotion (REQ-23, REQ-24, REQ-27).
4. **Pareto frontier extends `best_score.json` in place** with a `version: 2`
   envelope that remains readable as the legacy scalar record (REQ-19; resolves
   open question §5.1 of requirements.md).
5. **Python keeps mutating the TS file.** Justified in §9.

---

## 2. Mutable configuration surface — schema v2 (REQ-1 … REQ-9)

### 2.1 What exists today vs. what is introduced

Audit of the live retrieval path
(`server/lib/services/hybrid-retrieval.service.ts`, consumed via
`server/lib/world-model/retrieve.ts` → `server/routes/world-model.ts`
`handleNavigatorQuery`, `server/lib/services/omni-command.service.ts:197`,
`server/lib/gateway/world-model.gateway.ts:38`):

| Knob | Exists today? | v2 disposition |
|---|---|---|
| `weights.{keyword,vector,graph,recency}` | Yes — `RETRIEVAL_CONFIG.weights`, destructured at `hybrid-retrieval.service.ts:15-16`, fused at `:139` | Keep, unchanged bounds (REQ-2) |
| `recencyDecayHalfLifeDays` | **No** — `recencyScore()` hardcodes buckets at `hybrid-retrieval.service.ts:46-56` | **Introduce** (REQ-3) |
| `reranker` | **No** — no reranking anywhere in `server/` | **Introduce toggle + minimal deterministic reranker** (REQ-4) |
| `embeddingModel` | Partially — `embedding.service.ts:16-17` has `OPENAI_MODEL`/`GEMINI_MODEL` env-selected constants; `world_model_embeddings` stores a `model` column per row | **Exclude** — no re-embedding pipeline exists; `similaritySearch` does not route by model (REQ-5) |
| `chunkSize` | **No** — embeddings are whole-entity (`ensureEmbeddingTables`, `embedding.service.ts`) | **Exclude** — no chunked retrieval path (REQ-6) |

The exclusions are deliberate and documented in the config header so a future
spec can add them only with the required pipeline work (REQ-5, REQ-6).

### 2.2 `retrieval_config.ts` v2 shape

```ts
export const RETRIEVAL_CONFIG_SCHEMA_VERSION = 2;

export interface RetrievalWeights { /* unchanged */ }

export interface RerankerConfig {
  enabled: boolean;
  /** Deterministic score re-weighting applied after fusion. */
  vectorBoost: number;   // ∈ [0.5, 2.0], multiplies w_vector contribution
  provenanceBoost: number; // ∈ [0.0, 1.0], additive bonus for provenance-backed entities
}

export const RETRIEVAL_CONFIG: {
  schemaVersion: number;
  weights: RetrievalWeights;
  // AUTO-MUTABLE: recencyDecayHalfLifeDays — days for recency score to halve.
  // Bounds: [7, 3650]; default 90 preserves approximate current bucket curve.
  recencyDecayHalfLifeDays: number;
  // AUTO-MUTABLE: reranker — deterministic post-fusion re-weighting.
  reranker: RerankerConfig;
} = {
  schemaVersion: 2,
  weights: { keyword: 0.35, vector: 0.4, graph: 0.15, recency: 0.1 },
  recencyDecayHalfLifeDays: 90,
  reranker: { enabled: false, vectorBoost: 1.0, provenanceBoost: 0.0 },
};
```

`recencyScore()` is refactored (REQ-3) to
`0.5 ** (days / halfLife)` clamped to `[0.25, 1.0]` — the floor `0.25` matches
the current terminal bucket so disabling decay (`halfLife → ∞`-ish large values)
converges toward, but does not exactly equal, the old curve. **Calibration
note:** to reproduce current behavior *exactly* when `reranker.enabled=false`,
the decay function is chosen so `halfLife=90` approximates the bucket curve;
exact bucket parity is not required because the evaluator measures outcomes,
not the curve shape. A `RETRIEVAL_CONFIG_LEGACY_RECENCY` escape hatch is
**not** added — that would double the mutable surface.

The minimal deterministic reranker (REQ-4) is a pure function inside
`hybrid-retrieval.service.ts` applied to `rankedProjects` after the fusion
sort: `adjusted = _hybridScore * (1 + vectorBoost * vec) + provenanceBoost * hasProvenance`.
With `enabled=false` or default boosts it is an identity transform, so current
behavior is reproduced bit-for-bit. No cross-encoder, no extra model call —
that keeps cost flat and satisfies REQ-4's "minimal deterministic" fallback.
(Open question §5.4 asks whether this suffices for promotion; design assumes
yes for v1.)

### 2.3 Parameter location contract (REQ-7 … REQ-9)

Every mutable parameter carries a `// AUTO-MUTABLE: <name>` marker comment
naming it, matching the existing convention at
`hybrid-retrieval.service.ts:11`. The runner does **not** regex-scan arbitrary
positions; it reads a runner-owned declarative spec (§3.2) that maps each
parameter to a regex anchored on its marker or its literal key path, e.g.:

```
"weights.keyword"        → r'(keyword:\s*)([0-9.]+)' within weights block
"recencyDecayHalfLifeDays" → r'(recencyDecayHalfLifeDays:\s*)([0-9.]+)'
"reranker.enabled"       → r'(enabled:\s*)(true|false)' within reranker block
```

Validation pipeline per candidate, **before** any file write (REQ-8):

1. Parse candidate values against `search_space.json` bounds.
2. For each parameter, locate its anchor in `retrieval_config.ts`; missing
   anchor → `RuntimeError`, candidate skipped, working tree untouched
   (extends current fail-closed behavior, REQ-9).
3. Type-check the produced file mentally via the same regex substitution the
   runner already uses; no partial writes — the runner builds the full new
   source string in memory and writes once.

### 2.4 Server consumption: hot-reload vs. restart (design decision)

Today `RETRIEVAL_CONFIG` is a module-level const destructured once at
`hybrid-retrieval.service.ts:15-16` — changes require a server restart (or Vite
HMR in dev). The flywheel needs the **shadow path** to serve candidate configs
without touching the production module, and promotion commits to eventually
reach a running server.

Design:

- **Production path:** keep the static import for the incumbent config. A
  promoted `retrieval_config.ts` takes effect on the next server deploy /
  restart — identical to today. No hot-reload complexity on the canonical path.
- **Shadow path:** `retrieveWorldHybrid` gains an optional third parameter
  `configOverride?: RetrievalConfigView`. The shadow route resolves the
  candidate JSON (§6.1) into a plain object and passes it down; all fusion,
  recency, and reranker reads go through a `resolveConfig(override)` helper
  that returns `override ?? RETRIEVAL_CONFIG`. The incumbent path passes
  `undefined` and behaves exactly as today.
- **Evaluator compatibility:** `evaluator.py` is immutable and only knows
  `EVAL_NAVIGATOR_PATH` + `?q=&limit=`. Shadow evaluation therefore works by
  pointing `EVAL_NAVIGATOR_PATH=/api/world-model/navigator/shadow` for candidate
  runs; the shadow route reads the "active candidate" pointer file the runner
  writes (§6.2). No evaluator change, no new evaluator env vars.

This keeps REQ-1 (single mutable file) true for the *committed* surface while
giving the runner a side-channel for unevaluated candidates.

---

## 3. Guardrails (REQ-10 … REQ-15)

### 3.1 Where thresholds live

New runner-owned file `workers/autoresearch/guardrails.json`:

```json
{
  "version": 1,
  "p95_latency_ceiling_ms": 3000,
  "provenance_floor": 0.5,
  "cost_per_query_ceiling_usd": null,
  "max_candidates_per_iteration": 8,
  "iteration_time_budget_s": 1500
}
```

- Never in `evaluator.py` or `benchmark.json` (REQ-10).
- `p95_latency_ceiling_ms` defaults to `LATENCY_TARGET_MS` (3000) per REQ-11;
  it is a *ceiling*, independent of the evaluator's latency *score*.
- `cost_per_query_ceiling_usd: null` = unmeasurable. Per REQ-13, until cost
  accounting exists, any candidate mutating a cost-relevant knob is rejected.
  Since `embeddingModel` is excluded (§2.1), **no current knob is
  cost-relevant**, so this guardrail is recorded but vacuous; it is wired now
  so enabling `embeddingModel` later cannot bypass it.
- `guardrails.json` and `search_space.json` are human-owned, ratchet-read-only
  artifacts → added to the pre-commit immutable list (§8, REQ-35).

### 3.2 Search space declaration — `workers/autoresearch/search_space.json`

```json
{
  "version": 1,
  "strategy_defaults": { "random": {}, "grid": { "axes": ["weights.keyword", "weights.vector", "weights.graph", "weights.recency"] } },
  "parameters": {
    "weights.keyword":        { "kind": "float", "min": 0.0, "max": 1.0, "anchor": "weights_block", "steps": 0.05 },
    "weights.vector":         { "kind": "float", "min": 0.0, "max": 1.0, "anchor": "weights_block", "steps": 0.05 },
    "weights.graph":          { "kind": "float", "min": 0.0, "max": 1.0, "anchor": "weights_block", "steps": 0.05 },
    "weights.recency":        { "kind": "float", "min": 0.0, "max": 1.0, "anchor": "weights_block", "steps": 0.05 },
    "recencyDecayHalfLifeDays": { "kind": "float", "min": 7, "max": 3650, "anchor": "top_level", "steps": 15 },
    "reranker.enabled":       { "kind": "bool",  "anchor": "reranker_block" },
    "reranker.vectorBoost":   { "kind": "float", "min": 0.5, "max": 2.0, "anchor": "reranker_block", "steps": 0.25 },
    "reranker.provenanceBoost": { "kind": "float", "min": 0.0, "max": 1.0, "anchor": "reranker_block", "steps": 0.1 }
  },
  "constraints": [
    { "type": "weight_sum_band", "params": ["weights.keyword","weights.vector","weights.graph","weights.recency"], "min": 0.8, "max": 1.2 }
  ]
}
```

This is the single declarative source for REQ-17: bounds, kinds, anchors, grid
step sizes, and cross-parameter constraints (the weight-sum band from REQ-2 is
expressed as a constraint, replacing the ad-hoc rescale in `mutate_config`).

### 3.3 Enforcement flow

Per candidate, after `evaluator.py` emits its JSON report (parsed from the
latest `results/eval-<utc>.json`, not just the `SCORE=` line — the runner
already knows the report path pattern):

```
if report.p95_latency_ms > guardrails.p95_latency_ceiling_ms:
    verdict = rejected-guardrail("p95_latency_ceiling_ms", observed, ceiling)
elif report.provenance_accuracy < guardrails.provenance_floor:
    verdict = rejected-guardrail("provenance_floor", ...)
elif cost_unmeasurable and candidate_touches_cost_knob:
    verdict = rejected-guardrail("cost_per_query_ceiling_usd", ...)
else:
    verdict = pass
```

- Guardrail evaluation runs **before** the frontier/win decision (REQ-14).
- Violations reject the candidate regardless of composite `score` (REQ-11,
  REQ-12) — a guardrail-failing candidate never reaches `pareto_insert`.
- Every history record embeds a `guardrails` object: the thresholds used
  (threshold drift attribution, REQ-15) and the per-constraint verdict with the
  violated constraint named explicitly (REQ-14).

Telemetry: guardrail verdicts are per-candidate fields in `history/*.json`
and in the Evidence Fabric payload (§7.3). No new metrics backend — the
append-only history is the telemetry store, consistent with the current
design.

---

## 4. Candidate search (REQ-16 … REQ-22)

### 4.1 Strategy

`--strategy random|grid`, default `random` (REQ-16).

- **random:** uniform sampling over each parameter's `[min,max]` (bool params
  Bernoulli), then constraint repair. Weight repair: sample the four weights,
  if their sum falls outside `[0.8,1.2]`, rescale proportionally into the band
  (same math as today's `mutate_config`, generalized). Repair is deterministic
  given the sample, so RNG reproducibility is preserved.
- **grid:** cartesian product over `steps`-spaced axes, deterministically
  shuffled by the seeded RNG, truncated to `--candidates-per-iteration`. Grid is
  intended for small sweeps (e.g. recency half-life × reranker on/off); the
  full 8-dim space is infeasible, which is why it is opt-in per-axis via
  `strategy_defaults.grid.axes`.

**RNG seeding (REQ-22):** `rng = random.Random(seed)`; per-candidate streams
use `rng.getrandbits`-derived sub-seeds:
`candidate_seed = sha256(f"{seed}:{iteration}:{candidate_index}")[:8]`.
This makes `--simulate --seed N` produce identical candidate sequences across
runs and machines, and makes a single candidate reproducible in isolation.
`--simulate` additionally fabricates per-query results (§7.2) so win,
domination, and regression paths are all exercised offline.

### 4.2 Budget and parallelism

- `--iterations` (DAG param, default 3) × `--candidates-per-iteration`
  (default 4, hard-capped by `guardrails.max_candidates_per_iteration=8`)
  bounds nightly evaluator invocations (REQ-18, REQ-41).
- **Sequential evaluation only.** Candidates share one `EVAL_API_BASE`
  server and one Postgres; parallel evals would contend on the same DB and
  distort p95 latency — which is itself a scored objective. Parallelism is
  explicitly rejected for v1; if needed later, it requires per-candidate
  evaluator hosts, out of scope.
- **Early stop:** the runner checks elapsed wall-time against
  `guardrails.iteration_time_budget_s` before each candidate; on exhaustion it
  stops the search, still writes history for completed candidates, and exits
  0 with a `budget_exhausted` flag in the run summary (REQ-41). The DAG's
  2-hour `execution_timeout` remains the outer bound; 3×4 candidates × ~5
  benchmark queries × p95≤3s ≈ worst case ~3 min of eval plus git overhead —
  comfortable, but re-validated per REQ-41.

### 4.3 Branch lifecycle with N>1 candidates (REQ-18, REQ-38)

Current flow creates one `autoresearch/<utc>-i<i>` branch per iteration. With
N candidates per iteration there are two options; the design picks **one
branch per iteration, candidates evaluated in-place**:

- `git checkout -b autoresearch/<utc>-i<i>` once per iteration.
- For each candidate: write config → evaluate → guardrails → frontier.
- After all N candidates: if the iteration produced a frontier-promotion
  candidate that passes canary (§6), commit the *winning* config once;
  otherwise `git reset --hard base_commit`.
- `finally` restoration to `orig_ref` unchanged (REQ-38).

Rationale: per-candidate branches would create up to `iterations × N` branches
per night (up to 24), most discarded — branch spam. One branch per iteration
keeps the review surface identical to today while the history records carry
per-candidate detail. The committed diff is always "incumbent → promoted
config", never an intermediate candidate.

---

## 5. Pareto frontier and `best_score.json` evolution (REQ-19 … REQ-21)

### 5.1 File format — extend `best_score.json` in place

Decision (resolves requirements §5.1): **extend `best_score.json`**, do not
create `pareto_frontier.json`. Rationale: it is already the runner's
single-source-of-truth score file, already in the repo, already human-readable;
a second file creates a sync hazard (which one wins on conflict?).

New schema (versioned):

```json
{
  "version": 2,
  "incumbent": {
    "config_hash": "sha256:…",
    "commit": "24abde6…",
    "score": 0.65,
    "objectives": { "score": 0.65, "p95_latency_ms": 820.4, "provenance_accuracy": 0.71, "cost_per_query_usd": null },
    "promoted_at": "2026-12-06T15:30:48Z"
  },
  "frontier": [
    {
      "config_hash": "sha256:…",
      "iteration": 7, "candidate_index": 2,
      "commit": "abc123…",
      "objectives": { "score": 0.71, "p95_latency_ms": 910.0, "provenance_accuracy": 0.74, "cost_per_query_usd": null },
      "dominated_by": null,
      "added_at": "…"
    }
  ],
  "legacy": { "score": 0.65, "commit": "24abde6…", "updated_at": "…" }
}
```

**Backward compatibility (REQ-19):**

- `load_best_score()` accepts the legacy shape `{score, commit, updated_at}`
  (current on-disk format) and migrates it in memory to
  `incumbent` + a single-entry frontier; the `legacy` block is preserved
  verbatim on next write so old readers (none exist today, but scripts/ops
  habits do) can still find `score`/`commit` at top level via the `legacy`
  mirror. Actually — simpler and safer: keep top-level `score`/`commit`/
  `updated_at` as **mirrors of the incumbent** so any existing tooling that
  reads `best_score.json["score"]` keeps working unchanged, and add
  `version`, `frontier`, `incumbent`, `objectives` alongside. The writer emits
  both; the reader prefers v2 fields when `version==2`.
- Existing `history/*.json` records are untouched (append-only, REQ-29); the
  new fields are additive per REQ-30.

### 5.2 Dominance and insertion (REQ-20, REQ-21)

Objectives vector per candidate (REQ-19):
`{score, -p95_latency_ms, provenance_accuracy, -cost_per_query}` — maximize.
(`cost_per_query_usd: null` is treated as `-inf` worst-case only when the
cost guardrail is measurable; while unmeasurable the dimension is dropped from
dominance comparisons, documented in code.)

```
dominates(a, b): all(a.obj >= b.obj) and any(a.obj > b.obj)   # maximization
insert(candidate):
    dominators = [f for f in frontier if dominates(f.obj, candidate.obj)]
    if dominators: return {"action": "dominated", "dominated_by": dominators[0].config_hash}
    frontier = [f for f in frontier if not dominates(candidate.obj, f.obj)] + [candidate]
    return {"action": "added"}
```

- Guardrail-failed candidates never reach this function; their history action
  is `rejected-guardrail` (REQ-30).
- **Tie-break (REQ-21):** when a candidate is non-dominated but its scalar
  `score` equals the incumbent's, promotion preference order is:
  1. lower `p95_latency_ms`,
  2. higher `provenance_accuracy`,
  3. lexicographically smaller `config_hash`.
  Deterministic and documented here and in the runner docstring.
- The scalar `score > best_score` check at `ratchet_runner.py:229` is removed;
  "win" is redefined as *frontier insertion of a candidate that subsequently
  passes canary* (§6). A candidate can be frontier-`added` yet not promoted
  this run if canary fails — it remains on the frontier for future
  comparisons.

---

## 6. Canary promotion via shadow path (REQ-23 … REQ-28)

### 6.1 Shadow retrieval path (server side)

New route in `server/routes/world-model.ts` (public-read sibling of
`/navigator`, same `hardQueryRateLimiter`):

```
GET /api/world-model/navigator/shadow?q=…&limit=…
```

- Handler resolves the **active shadow config**: reads
  `workers/autoresearch/shadow/active.json` → `{ "config_hash", "path" }`,
  loads `shadow/<config_hash>.json`, caches by file mtime (same hot-reload
  pattern as §2.4, request-scoped).
- If no active shadow config → `404` (shadow is never silently incumbent).
- Calls `retrieveWorldHybrid(q, limit, shadowConfigOverride)` — the third
  parameter added in §2.4.
- **Read-only guarantee (REQ-27):** the shadow path performs the same reads as
  production (Postgres selects, embedding `similaritySearch` reads) and writes
  nothing. It must not trigger embedding writes, sync jobs, or evidence
  ingest. Enforced by code review + a test asserting no `prisma` mutating calls
  on the shadow route; the route does not import any write-path service.
- **Auth/rate-limit (open question §5.3):** reuse `hardQueryRateLimiter`. The
  route exposes no more than `/navigator` already does publicly; candidate
  configs are not secret but are unreviewed — acceptable because output is
  read-only retrieval. No auth added in v1.

Candidate config files are written by the runner to
`workers/autoresearch/shadow/<sha256>.json` — a **runner-writable, gitignored**
directory (they are ephemeral evaluation artifacts, not source; see §8 table).
`active.json` is the pointer the evaluator's fixed
`EVAL_NAVIGATOR_PATH=/api/world-model/navigator/shadow` hits.

### 6.2 Evaluation flow per candidate (revised loop)

```
1. sample candidate params (search_space.json)
2. write shadow/<hash>.json; set shadow/active.json → hash
3. EVAL_NAVIGATOR_PATH=…/navigator/shadow  python evaluator.py
   → report + per_query (results/eval-<utc>.json)
4. clear shadow/active.json
5. guardrails → frontier insert → per-case attribution → history record
```

Because `evaluator.py` is immutable and derives its URL from env vars, the
runner sets `EVAL_NAVIGATOR_PATH` per candidate invocation — no evaluator
change needed. Incumbent-baseline per-query results for attribution (§7.2)
come from the most recent `results/eval-*.json` produced against the
production path (the runner tags each eval run with the config hash it used,
stored alongside the report path in the history record).

### 6.3 A/B promotion rule (REQ-24, REQ-25)

After an iteration selects its best guardrail-passing, frontier-`added`
candidate (ties → §5.2 order), the runner runs a **promotion A/B**:

- Evaluate incumbent (production path) and candidate (shadow path) each once
  more against `benchmark.json` — 2 extra evaluator invocations per promoted
  candidate, bounded by the same time budget.
- Compute per-objective deltas: `Δrecall`, `Δprovenance`, `Δp95`, `Δcost`.
- **Promotion rule (runner-owned, `promotion.py` logic inside
  `ratchet_runner.py`, never in `evaluator.py`):**

  ```
  promote iff:
      guardrails(candidate).pass
      and pareto_action == "added"
      and Δrecall_at_10 >= -NOISE_RECALL            # default 0.0 (benchmark is deterministic-ish)
      and Δp95_ms <= P95_NOISE_MS                   # default 250 ms
      and Δprovenance >= -PROVENANCE_NOISE          # default 0.0
      and no guardrail violation on candidate report
  ```

  Thresholds live in `guardrails.json` (`promotion.*` section) so they are
  human-tunable without code changes.

- On promote: commit winning config to `retrieval_config.ts` on the iteration
  branch (existing commit path), update `best_score.json` incumbent, Evidence
  Fabric report (REQ-33).
- On reject: candidate stays on the frontier (it was non-dominated offline)
  but is not promoted; `git reset --hard` discards the working tree; history
  records `action: "canary-rejected"` with the failing delta named.

**Benchmark-size caveat (requirements §5.2):** with only 5 queries, per-case
recall deltas are coarse (0.2 steps) and "statistical significance" is not
meaningful. v1 treats the benchmark as the entire canary population — the A/B
*is* the benchmark diff, deterministic given stable infra. Statistical
canary over live traffic is deferred (§9 risks); `--skip-canary` exists only
for `--simulate` (REQ-28) — the DAG never passes it.

### 6.4 Post-promotion regression & auto-rollback (REQ-26)

Two layers:

1. **Next-run detection:** incumbent per-query results are stored each run;
   if a later run shows the incumbent regressing vs. its promotion-time
   snapshot beyond `promotion.rollback_recall_drop` (default: recall_at_10
   drop > 0.2 absolute, i.e. ≥1 benchmark case flip), the runner records a
   `rollback-candidate` history event and reverts `retrieval_config.ts` to the
   prior incumbent config on a new `autoresearch/rollback-<utc>` branch for
   human merge — the ratchet never force-pushes main.
2. **Live-traffic proxy (bounded):** the shadow route emits a structured log
   line per request (`config_hash`, `latency_ms`, `entity_count`, `mode`) to
   stdout → Airflow worker logs / existing log pipeline. A canary-window
   monitor is **not** built in v1 (no metrics backend exists); instead the
   runner's next scheduled run includes a `canary_health` section comparing
   incumbent p95/error-proxy against promotion-time values, and records
   rollback in `history/` + Evidence Fabric when thresholds trip. True
   online recall regression detection requires labeled live traffic — flagged
   as an open question (§10).

Rollback record schema = normal history record with
`action: "auto-rollback"`, `rolled_back_from`, `rolled_back_to`, trigger
metrics — satisfying REQ-26's "record in history/ and Evidence Fabric".

---

## 7. History records and provenance (REQ-29 … REQ-33)

### 7.1 Append-only contract (REQ-29)

Unchanged mechanism, restated: `history/<utc>-iter<i>-cand<j>.json` (filename
extended with candidate index to stay unique under N>1 — satisfies "or
successor" naming). The runner opens history files only via `write_text` on a
path that includes the UTC-second timestamp + iteration + candidate index;
it never lists-and-edits. A guard test asserts no `history/` file is opened
for writing twice in one run.

### 7.2 Per-case attribution (REQ-30 … REQ-32)

Candidate and incumbent `per_query` arrays (from `results/eval-<utc>.json`,
`evaluator.py:112-122`) are diffed by query `id`:

```json
"attribution": {
  "improved": ["q-postgres-tech"],
  "regressed": ["q-evidence-provenance"],
  "unchanged": ["q-projects-overview", "q-github-ecosystem", "q-navigator-grounding"],
  "detail": {
    "q-postgres-tech": {"before": {"recall_ok": false, "expected_type_hits": 0},
                        "after":  {"recall_ok": true,  "expected_type_hits": 2}}
  }
}
```

Rules (REQ-31): a case is **improved** iff `recall_ok` goes false→true OR
`expected_type_hits` strictly increases while `recall_ok` stays true;
**regressed** iff the inverse; otherwise unchanged. `error` transitions
(null→error) count as regressed. This is computable entirely from the two
stored eval reports — a reviewer answers "which queries moved the score" from
the history record alone (REQ-32).

### 7.3 Full history record v2

```json
{
  "version": 2,
  "iteration": 3, "candidate_index": 2,
  "timestamp": "…", "branch": "autoresearch/…-i3",
  "config_hash": "sha256:…",
  "candidate": { "weights": {...}, "recencyDecayHalfLifeDays": 45, "reranker": {...} },
  "score": 0.71, "objectives": { "score": 0.71, "p95_latency_ms": 910.0,
                                 "provenance_accuracy": 0.74, "cost_per_query_usd": null },
  "previous": { "score": 0.65, "config_hash": "sha256:…" },
  "pareto_action": "added|dominated|rejected-guardrail",
  "dominated_by": "sha256:… | null",
  "guardrails": {
    "thresholds": { "p95_latency_ceiling_ms": 3000, "provenance_floor": 0.5, "cost_per_query_ceiling_usd": null },
    "verdicts": [ {"constraint": "p95_latency_ceiling_ms", "pass": true, "observed": 910.0} ]
  },
  "canary": { "promoted": true, "deltas": {"recall": 0.2, "p95_ms": -120, "provenance": 0.05}, "rule": "…" } | null,
  "attribution": { "improved": [...], "regressed": [...], "unchanged": [...], "detail": {...} },
  "eval_report": "results/eval-….json",
  "commit": "…", "diff": "…"
}
```

All REQ-30 fields present; legacy fields (`iteration`, `score`, `previous`,
`commit`, `diff`) retained — `previous` becomes an object (superset; readers
keying on `previous` as scalar must tolerate, noted as compat risk §10).

### 7.4 Evidence Fabric (REQ-33)

`report_evidence` payload's `autoresearch` block extended:

```json
"autoresearch": {
  "iteration": 3, "candidateIndex": 2, "score": 0.71,
  "paretoAction": "added", "guardrailVerdicts": [...],
  "regressedCases": 1, "improvedCases": 2,
  "diff": "…", "branch": "…", "configHash": "sha256:…"
}
```

Still HMAC-signed, still skipped-with-warning when
`WORLD_MODEL_EVIDENCE_SECRET` is unset — non-blocking (REQ-33).

---

## 8. Immutability preservation (REQ-34 … REQ-38)

### 8.1 `.githooks/pre-commit` extension

Current hook guards only `evaluator.py` via `ALLOW_EVALUATOR_CHANGE=1`
(`.githooks/pre-commit:16-27`). Extended to an explicit list — no broad globs
(REQ-35):

```bash
# path|env-var pairs
declare -a GUARDED=(
  "workers/autoresearch/evaluator.py|ALLOW_EVALUATOR_CHANGE"
  "workers/autoresearch/benchmark.json|ALLOW_BENCHMARK_CHANGE"
  "workers/autoresearch/guardrails.json|ALLOW_GUARDRAILS_CHANGE"
  "workers/autoresearch/search_space.json|ALLOW_SEARCH_SPACE_CHANGE"
)
```

Each entry: if staged → require its env var =1, else block with a message
naming the file and the tuning alternative (`retrieval_config.ts`). Loop over
the array; explicit paths only.

### 8.2 CODEOWNERS

`.github/CODEOWNERS` already has `* @FeexSystems` plus an explicit
`workers/autoresearch/evaluator.py @FeexSystems` line. Add explicit lines for
`benchmark.json`, `guardrails.json`, `search_space.json` (REQ-36) — same
reviewer, same bypass path.

### 8.3 Mutable vs. immutable matrix

| Path | Mutability | Written by | Guarded by |
|---|---|---|---|
| `workers/autoresearch/retrieval_config.ts` | **Mutable** (ratchet target) | ratchet_runner (commit on promotion) | none — it IS the target |
| `workers/autoresearch/best_score.json` | Mutable (runner state) | ratchet_runner | none |
| `workers/autoresearch/history/*.json` | Append-only | ratchet_runner | convention + review |
| `workers/autoresearch/results/*.json` | Append-only eval reports | evaluator.py | convention |
| `workers/autoresearch/shadow/*.json`, `active.json` | Ephemeral, gitignored | ratchet_runner + shadow route reads | n/a (not committed) |
| `workers/autoresearch/evaluator.py` | **Immutable** | humans only (`ALLOW_EVALUATOR_CHANGE=1`) | pre-commit + CODEOWNERS |
| `workers/autoresearch/benchmark.json` | **Immutable** (versioned bumps only) | humans only (`ALLOW_BENCHMARK_CHANGE=1`) | pre-commit + CODEOWNERS |
| `workers/autoresearch/guardrails.json` | **Immutable to ratchet** | humans only (`ALLOW_GUARDRAILS_CHANGE=1`) | pre-commit + CODEOWNERS |
| `workers/autoresearch/search_space.json` | **Immutable to ratchet** | humans only (`ALLOW_SEARCH_SPACE_CHANGE=1`) | pre-commit + CODEOWNERS |
| `workers/autoresearch/ratchet_runner.py` | Human-owned orchestration | humans (normal review) | CODEOWNERS `*` |
| `server/lib/services/hybrid-retrieval.service.ts` | Human-owned; contains `// AUTO-MUTABLE` *reads* only | humans | CODEOWNERS `*` |

REQ-37 holds: the runner writes only `retrieval_config.ts`,
`best_score.json`, `history/`, `results/` (via evaluator), and gitignored
`shadow/`. It never opens guarded files for writing.

REQ-38 holds verbatim: `checkout -b` → per-iteration work → `commit` on win /
`reset --hard` on loss → `finally` restore to `orig_ref` — now wrapping the
whole N-candidate iteration.

---

## 9. Python/TS boundary — keep the pattern (justification)

`ratchet_runner.py` continues to mutate `retrieval_config.ts` textually.
Justification:

1. **The TS file is the canonical contract.** The server imports
   `RETRIEVAL_CONFIG` directly (`hybrid-retrieval.service.ts:13`); a JSON
   sidecar would create two sources of truth and a build/packaging question
   (Vite serving files outside `client/` is already unusual — the import works
   because the Express server runs through the same TS toolchain).
2. **Git-diffability is a feature.** Every promotion is a reviewable diff of
   numeric literals — exactly what CODEOWNERS review and the Evidence Fabric
   `diff` field consume. A JSON round-trip through a TS AST would produce
   noisier diffs.
3. **The mutation surface is now declarative.** v1's ad-hoc regexes generalize
   into `search_space.json` anchors; the runner still does read-transform-write
   on one file, which is simple, auditable, and fails closed (REQ-9).
4. **Alternative rejected:** generating `retrieval_config.ts` from a Python
   template would invert the dependency (TS importing generated code) and break
   the "single mutable file humans can read" property.

The cost — regex fragility — is mitigated by marker comments + fail-closed
anchors + the file being tiny and stable.

---

## 10. Orchestration changes (REQ-39 … REQ-42)

`airflow/dags/autoresearch_world_model.py`:

- `params` extended: `{iterations: 3, candidates_per_iteration: 4, strategy: "random", seed: null}`.
- `bash_command` passes them through: `--iterations {{ params.iterations }} --candidates-per-iteration {{ params.candidates_per_iteration }} --strategy {{ params.strategy }}`.
- `execution_timeout=2h`, `max_active_runs=1`, `schedule="0 2 * * *"`, clean-tree
  precondition (runner `return 2`) all retained (REQ-39).
- **Failure semantics (REQ-40):** BashOperator already fails the task on
  non-zero exit; add `on_failure_callback` (or rely on existing Airflow alert
  config) that fires when the runner exits 2 (dirty tree — infra problem) vs.
  guardrail/config-structure `RuntimeError` (exit 1). Consecutive identical
  failures: the DAG gains a `ShortCircuitOperator`/sensor check comparing the
  last two `history/` run summaries — simplest acceptable implementation is a
  `params.alert_on_repeat_failure` flag the runner sets in its stdout marker
  line `[ratchet] FAIL signature=<hash>`; Airflow-side, document that two
  consecutive same-signature failures page via existing alerting. Keep it
  lightweight — exact mechanism is an implementation detail.
- **Budget (REQ-41):** worst case `3 iter × 4 cand × (1 eval + up to 2 canary
  evals)` ≈ 36 evaluator invocations ≈ bounded by `iteration_time_budget_s`
  early-stop; 2h timeout re-validated with margin.

Docs (REQ-42): update `AGENTS.md` §AutoResearch, `CLAUDE.md`, `CHANGELOG.md`,
and the `ratchet_runner.py`/`retrieval_config.ts` header comments to describe
schema v2, guardrails, search, canary, and the immutable list.

---

## 11. Requirements → design map

| REQ | Design section |
|---|---|
| REQ-1,2 | §2.1–2.2 (single file, weights invariants preserved) |
| REQ-3 | §2.1, §2.2 (`recencyDecayHalfLifeDays` + refactored `recencyScore`) |
| REQ-4 | §2.2 (reranker toggle + deterministic reranker, identity when off) |
| REQ-5,6 | §2.1 (excluded — no embedding-model routing / no chunking; documented) |
| REQ-7 | §2.3 (`// AUTO-MUTABLE:` markers) |
| REQ-8,9 | §2.3, §3.2 (pre-write validation, fail-closed anchors) |
| REQ-10–15 | §3 (guardrails.json, enforcement order, history telemetry) |
| REQ-16–18 | §4.1–4.3 (random/grid, search_space.json, N candidates, one branch/iter) |
| REQ-19–21 | §5 (best_score.json v2, dominance, tie-breaks) |
| REQ-22 | §4.1 (seeded sub-RNG per candidate, simulate exercises all paths) |
| REQ-23–25 | §6.1–6.3 (shadow route, active.json pointer, promotion rule in runner) |
| REQ-26 | §6.4 (next-run detection + rollback branch + evidence) |
| REQ-27 | §6.1 (read-only shadow; no write-path imports) |
| REQ-28 | §6.3 (`--skip-canary` simulate-only; DAG never skips) |
| REQ-29–32 | §7.1–7.2 (append-only, v2 record, per-case diff) |
| REQ-33 | §7.4 (extended evidence payload, non-blocking) |
| REQ-34–36 | §8.1–8.2 (pre-commit list, CODEOWNERS) |
| REQ-37,38 | §8.3, §4.3 (write-surface table, branch lifecycle preserved) |
| REQ-39–41 | §10 (DAG params, failure semantics, budget early-stop) |
| REQ-42 | §10 (doc updates) |

---

## 12. Risks and open questions

1. **Canary infra cost / complexity.** The shadow path adds a second retrieval
   code path through `retrieveWorldHybrid` (config-override plumbing) and a
   file-pointer mechanism (`active.json`) that couples the Python runner to
   server filesystem layout. If the server ever runs containerized without the
   repo mounted, shadow resolution breaks — deployment must mount
   `workers/autoresearch/shadow/` or the design needs a DB/HTTP candidate
   registry instead. **Mitigation:** document the mount requirement in the DAG
   header; fallback design (candidate registry table) noted but not built.
2. **Benchmark statistical power.** 5 queries → recall granularity 0.2; A/B
   "significance" is nominal. Benchmark expansion is itself an immutable
   artifact change requiring `ALLOW_BENCHMARK_CHANGE=1` + version bump —
   recommended as a fast-follow, not bundled here.
3. **`previous` field shape change** (scalar → object) in history records may
   break ad-hoc jq queries; acceptable, documented.
4. **Recency curve parity.** `0.5**(days/halfLife)` does not reproduce the old
   buckets exactly; first v2 run may shift scores slightly. Treated as a new
   baseline — frontier starts fresh from incumbent objectives measured under
   v2, not carried over.
5. **Cost accounting absent.** `cost_per_query_usd` is `null` everywhere;
   guardrail is wired but vacuous. Real cost telemetry (embedding call counts,
   price metadata) is future work; until then cost-relevant knobs stay
   excluded (REQ-13 satisfied by exclusion).
6. **Shadow route abuse.** Public route serving unreviewed configs could be
   probed; read-only + rate-limited + no canonical writes bounds the blast
   radius. Consider an internal-only header check (`x-autoresearch-internal`)
   shared via env if probing becomes a concern.
7. **Live-traffic rollback (REQ-26) is proxy-based**, not true online recall —
   no labeled traffic exists. If the business needs real canary A/B on live
   queries, that requires an experiment platform — explicitly a non-goal
   (requirements §2.2); the batch benchmark re-check is the v1 mechanism.
