#!/usr/bin/env python3
"""
AutoResearch flywheel ratchet runner — nightly retrieval-config optimizer.

Git-ratchet loop (flywheel edition, see .claude/specs/autoresearch-flywheel/):

  IMMUTABLE (human-owned, pre-commit + CODEOWNERS guarded):
    evaluator.py          score + per-query report (never edited by the ratchet)
    benchmark.json        frozen query set
    guardrails.json       hard guardrail + promotion thresholds (ratchet-read-only)
    search_space.json     declarative mutable-parameter space (ratchet-read-only)

  MUTABLE / runner-owned:
    retrieval_config.ts   schema v2 — the ONLY file promotion commits rewrite
    best_score.json       v2 Pareto frontier + incumbent (gitignored state)
    history/*.json        append-only per-candidate records (gitignored)
    results/*.json        evaluator reports (gitignored, written by evaluator.py)
    shadow/*.json         ephemeral candidate configs + active.json pointer
                          (gitignored; consumed by /api/world-model/navigator/shadow)

Flow per iteration (one autoresearch/<utc>-i<i> branch per iteration):
  1. sample N candidates from search_space.json (seeded sub-RNGs)
  2. per candidate: validate bounds + anchors -> shadow config -> evaluate
     via the shadow navigator path -> guardrails -> Pareto insert ->
     per-case attribution -> buffered history record
  3. select best guardrail-passing frontier-"added" candidate (tie-break:
     score desc, p95 asc, provenance desc, config_hash asc)
  4. canary A/B vs incumbent (production/shadow path) -> promote or reject
  5. promote: write retrieval_config.ts once, commit on the iteration
     branch, update incumbent + frontier in best_score.json v2
     reject:  git reset --hard base_commit, candidate stays on frontier
  6. finally: restore orig_ref, reset to base, drop losing branches

Auto-rollback: at run start the incumbent's promotion-time recall snapshot is
compared against a fresh incumbent eval; a drop beyond
guardrails.promotion.rollback_recall_drop produces an
autoresearch/rollback-<utc> branch + history record (never force-push).

Usage:
  python workers/autoresearch/ratchet_runner.py --iterations 1
  python workers/autoresearch/ratchet_runner.py --simulate --iterations 2 --seed 42
  python workers/autoresearch/ratchet_runner.py --simulate --strategy grid \
      --candidates-per-iteration 2 --iterations 1

Env:
  EVAL_API_BASE               Navigator API base (default http://localhost:8080)
  EVAL_NAVIGATOR_PATH         overridden per-eval for shadow canary runs
  WORLD_MODEL_EVIDENCE_URL    evidence ingest endpoint
  WORLD_MODEL_EVIDENCE_SECRET HMAC secret for evidence ingest (optional;
                              evidence reporting is skipped when unset)
"""

import argparse
import hashlib
import hmac
import itertools
import json
import os
import random
import re
import subprocess
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKER_DIR = Path(__file__).resolve().parent
CONFIG_PATH = WORKER_DIR / "retrieval_config.ts"
EVALUATOR_PATH = WORKER_DIR / "evaluator.py"
BENCHMARK_PATH = WORKER_DIR / "benchmark.json"
GUARDRAILS_PATH = WORKER_DIR / "guardrails.json"
SEARCH_SPACE_PATH = WORKER_DIR / "search_space.json"
BEST_SCORE_PATH = WORKER_DIR / "best_score.json"
HISTORY_DIR = WORKER_DIR / "history"
SHADOW_DIR = WORKER_DIR / "shadow"
ACTIVE_SHADOW_PATH = SHADOW_DIR / "active.json"
SHADOW_NAVIGATOR_PATH = "/api/world-model/navigator/shadow"

WEIGHT_KEYS = ("keyword", "vector", "graph", "recency")
CONFIG_RELPATH = CONFIG_PATH.relative_to(ROOT).as_posix()

# ── Write-surface contract (REQ-37, design §8.3) ────────────────────────────
# The runner may write ONLY to:
#   workers/autoresearch/retrieval_config.ts   (promotion commits)
#   workers/autoresearch/best_score.json       (v2 frontier state; gitignored)
#   workers/autoresearch/history/*.json        (append-only records; gitignored)
#   workers/autoresearch/results/*.json        (via evaluator.py subprocess only)
#   workers/autoresearch/shadow/*.json         (gitignored canary artifacts)
# It must NEVER write to any pre-commit-guarded file.
GUARDED_FILES = (
    "workers/autoresearch/evaluator.py",
    "workers/autoresearch/benchmark.json",
    "workers/autoresearch/guardrails.json",
    "workers/autoresearch/search_space.json",
)
RUNNER_WRITE_PATHS = (
    CONFIG_PATH,
    BEST_SCORE_PATH,
    HISTORY_DIR,
    SHADOW_DIR,
    WORKER_DIR / "results",
)


def assert_write_surface_safe() -> None:
    """Guard assertion: no runner write target may coincide with a
    pre-commit-guarded path. Called once at startup (REQ-37)."""
    for target in RUNNER_WRITE_PATHS:
        rel = target.relative_to(ROOT).as_posix().rstrip("/")
        for guarded in GUARDED_FILES:
            if rel == guarded:
                raise RuntimeError(
                    f"write-surface violation: runner path '{rel}' is guarded")

# Knobs that would change per-query cost IF cost accounting existed. None do
# today (embeddingModel/chunkSize are excluded from the mutable surface), so
# the cost guardrail is wired but vacuous — see design §3.1 / REQ-13.
COST_RELEVANT_PARAMS = frozenset({"embeddingModel", "chunkSize"})


# ── Git / process helpers ────────────────────────────────────────────────────

def run(cmd: list[str], cwd: Path = ROOT, check: bool = True,
        env: dict | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, cwd=cwd, check=check, capture_output=True,
                          text=True, env=env)


def git(*args: str, check: bool = True) -> str:
    return run(["git", *args], check=check).stdout.strip()


def tree_is_dirty() -> bool:
    # Tracked modifications only — untracked scratch files (tsc-out.txt,
    # editor temp files) must not block the nightly run.
    return bool(git("status", "--porcelain", "--untracked-files=no"))


def load_json(path: Path, default):
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return default


def load_guardrails() -> dict:
    g = load_json(GUARDRAILS_PATH, None)
    if not isinstance(g, dict) or "p95_latency_ceiling_ms" not in g:
        raise RuntimeError("guardrails.json missing or malformed")
    return g


def load_search_space() -> dict:
    s = load_json(SEARCH_SPACE_PATH, None)
    if not isinstance(s, dict) or not isinstance(s.get("parameters"), dict):
        raise RuntimeError("search_space.json missing or malformed")
    return s


# ── best_score.json v2 — Pareto frontier + incumbent ─────────────────────────

def _empty_incumbent() -> dict:
    return {
        "config_hash": None,
        "commit": None,
        "score": -1.0,
        "objectives": None,
        "config": None,               # flat candidate params of incumbent
        "per_query": None,            # incumbent per-query snapshot (attribution + rollback)
        "promotion_recall_at_10": None,
        "promoted_at": None,
        "previous": None,             # prior incumbent snapshot (rollback target)
    }


def load_best_score() -> dict:
    """Load best_score.json, migrating the legacy {score, commit, updated_at}
    shape in memory to the v2 envelope (REQ-19 backward compat)."""
    raw = load_json(BEST_SCORE_PATH, None)
    if raw is None:
        raw = {"score": -1.0, "commit": None, "updated_at": None}

    if isinstance(raw, dict) and (raw.get("version") == 2 or "incumbent" in raw or "frontier" in raw):
        incumbent = dict(raw.get("incumbent") or _empty_incumbent())
        frontier = list(raw.get("frontier") or [])
        state = {
            "version": 2,
            "incumbent": incumbent,
            "frontier": frontier,
        }
        if "legacy" in raw:
            state["legacy"] = raw["legacy"]
    else:
        # Legacy migration: scalar score becomes the incumbent; a single
        # frontier entry records it (objectives unknown until first eval).
        legacy = {
            "score": float(raw.get("score", -1.0)),
            "commit": raw.get("commit"),
            "updated_at": raw.get("updated_at"),
        }
        incumbent = _empty_incumbent()
        incumbent.update(
            {
                "commit": legacy["commit"],
                "score": legacy["score"],
                "promoted_at": legacy["updated_at"],
            }
        )
        frontier = [
            {
                "config_hash": None,
                "kind": "incumbent",
                "commit": legacy["commit"],
                "objectives": None,
                "added_at": legacy["updated_at"],
            }
        ]
        state = {
            "version": 2,
            "incumbent": incumbent,
            "frontier": frontier,
            "legacy": legacy,
        }

    # Top-level mirrors keep legacy readers (best_score.json["score"]) working.
    state["score"] = state["incumbent"].get("score", -1.0)
    state["commit"] = state["incumbent"].get("commit")
    state["updated_at"] = datetime.now(timezone.utc).isoformat()
    return state


def save_best_score(state: dict) -> None:
    incumbent = state["incumbent"]
    out = {
        "version": 2,
        "incumbent": incumbent,
        "frontier": state["frontier"],
        # Backward-compat mirrors of the incumbent (REQ-19).
        "score": incumbent.get("score", -1.0),
        "commit": incumbent.get("commit"),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if "legacy" in state:
        out["legacy"] = state["legacy"]
    BEST_SCORE_PATH.write_text(json.dumps(out, indent=2), encoding="utf-8")


# ── Pareto frontier (REQ-19 … REQ-21) ────────────────────────────────────────

def objectives_of(report: dict) -> dict:
    return {
        "score": report.get("score"),
        "p95_latency_ms": report.get("p95_latency_ms"),
        "provenance_accuracy": report.get("provenance_accuracy"),
        # Cost accounting does not exist yet — always null/unmeasurable.
        "cost_per_query_usd": None,
    }


def _objective_vector(obj: dict, cost_measurable: bool) -> tuple | None:
    """Maximization vector: (score, -p95, provenance[, -cost]). The cost
    dimension is dropped while cost_per_query_ceiling_usd is null
    (design §5.2)."""
    if not obj:
        return None
    score = obj.get("score")
    p95 = obj.get("p95_latency_ms")
    prov = obj.get("provenance_accuracy")
    if score is None or p95 is None or prov is None:
        return None
    vec = [float(score), -float(p95), float(prov)]
    if cost_measurable:
        cost = obj.get("cost_per_query_usd")
        vec.append(-float(cost) if cost is not None else 0.0)
    return tuple(vec)


def dominates(a_obj: dict, b_obj: dict, cost_measurable: bool) -> bool:
    """True iff a dominates b: >= on every objective and > on at least one."""
    va = _objective_vector(a_obj, cost_measurable)
    vb = _objective_vector(b_obj, cost_measurable)
    if va is None or vb is None:
        return False
    ge = all(x >= y for x, y in zip(va, vb))
    gt = any(x > y for x, y in zip(va, vb))
    return ge and gt


def _same_objectives(a_obj: dict, b_obj: dict) -> bool:
    return all(
        a_obj.get(k) == b_obj.get(k)
        for k in ("score", "p95_latency_ms", "provenance_accuracy", "cost_per_query_usd")
    )


def pareto_insert(frontier: list, entry: dict, cost_measurable: bool) -> dict:
    """Insert a frontier candidate. Returns {"action": "added"|"dominated",
    "dominated_by": <config_hash|null>}. Incumbent-flagged entries never
    leave the frontier and cannot be dominated-removed (they are reference
    points, not search candidates)."""
    obj = entry.get("objectives")
    # Any entry with measurable objectives may dominate — including the
    # incumbent reference point (a candidate worse than the incumbent on all
    # objectives is "dominated", not "added").
    dominators = [
        f for f in frontier
        if dominates(f.get("objectives"), obj, cost_measurable)
    ]
    if dominators:
        return {"action": "dominated", "dominated_by": dominators[0].get("config_hash")}

    kept = []
    for f in frontier:
        if f.get("incumbent") or not f.get("objectives"):
            kept.append(f)
            continue
        if dominates(obj, f["objectives"], cost_measurable):
            continue  # candidate strictly dominates this entry -> drop it
        if _same_objectives(f["objectives"], obj):
            # Deterministic tie-break (REQ-21): identical objectives keep the
            # lexicographically smaller config_hash.
            if (f.get("config_hash") or "") <= (entry.get("config_hash") or ""):
                kept.append(f)
            continue
        kept.append(f)
    kept.append(entry)
    frontier[:] = kept
    return {"action": "added", "dominated_by": None}


def candidate_sort_key(rec: dict):
    """Best-first ordering for canary selection: score desc, p95 asc,
    provenance desc, config_hash asc (design §5.2 tie-break)."""
    obj = rec.get("objectives") or {}
    return (
        -(obj.get("score") if obj.get("score") is not None else -1e9),
        obj.get("p95_latency_ms") if obj.get("p95_latency_ms") is not None else 1e18,
        -(obj.get("provenance_accuracy") if obj.get("provenance_accuracy") is not None else -1e9),
        rec.get("config_hash") or "",
    )


# ── Search space: anchors, sampling, constraints (REQ-8, REQ-9, REQ-16..18) ──

def _find_literal_block(src: str, key: str):
    """Locate `key: { ... }` literal block (first occurrence — the type
    annotations use `key: Type;` so they never match)."""
    m = re.search(rf"\b{key}\s*:\s*\{{", src)
    if not m:
        return None
    start = src.index("{", m.start())
    depth = 0
    for j in range(start, len(src)):
        if src[j] == "{":
            depth += 1
        elif src[j] == "}":
            depth -= 1
            if depth == 0:
                return start, j + 1
    return None


def _anchor_region(src: str, anchor: str):
    """Return (region_text, offset) that a parameter's leaf key is searched
    in. weights_block/reranker_block scope to the literal object; top_level
    scopes to the whole file."""
    if anchor == "top_level":
        return src, 0
    key = {"weights_block": "weights", "reranker_block": "reranker"}.get(anchor)
    if key is None:
        raise RuntimeError(f"unknown anchor '{anchor}' in search_space.json")
    span = _find_literal_block(src, key)
    if span is None:
        return None
    return src[span[0]:span[1]], span[0]


def _leaf_pattern(name: str, kind: str) -> re.Pattern:
    leaf = name.split(".")[-1]
    if kind == "bool":
        return re.compile(rf"({re.escape(leaf)}\s*:\s*)(true|false)")
    return re.compile(rf"({re.escape(leaf)}\s*:\s*)([0-9]+(?:\.[0-9]+)?)")


def locate_param(src: str, name: str, spec: dict):
    """Find the current literal for `name` inside its declared anchor region.
    Returns an re.Match over the region text, or None (fail-closed signal)."""
    region = _anchor_region(src, spec.get("anchor", "top_level"))
    if region is None:
        return None
    text, _offset = region
    return _leaf_pattern(name, spec.get("kind", "float")).search(text)


def validate_anchors(src: str, space: dict) -> None:
    """REQ-9: fail closed if ANY declared mutable parameter cannot be located
    in retrieval_config.ts — before any file is touched."""
    missing = [
        name for name, spec in space["parameters"].items()
        if locate_param(src, name, spec) is None
    ]
    if missing:
        raise RuntimeError(
            "retrieval_config.ts structure changed — could not locate "
            f"mutable parameter(s): {', '.join(missing)}"
        )


def read_current_params(src: str, space: dict) -> dict:
    """Parse the current value of every declared parameter (flat dotted keys)."""
    params = {}
    for name, spec in space["parameters"].items():
        m = locate_param(src, name, spec)
        if m is None:
            raise RuntimeError(f"could not locate parameter '{name}'")
        raw = m.group(2)
        params[name] = raw == "true" if spec.get("kind") == "bool" else float(raw)
    return params


def _fmt_value(value) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float):
        s = f"{value:.6f}".rstrip("0").rstrip(".")
        return s if s not in ("", "-0") else "0"
    return str(value)


def _param_in_bounds(name: str, value, spec: dict) -> bool:
    if spec.get("kind") == "bool":
        return isinstance(value, bool)
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    lo, hi = spec.get("min"), spec.get("max")
    if lo is not None and value < lo:
        return False
    if hi is not None and value > hi:
        return False
    return True


def weight_sum_band_constraints(space: dict) -> list:
    return [c for c in space.get("constraints", []) if c.get("type") == "weight_sum_band"]


def _weight_sum_ok(candidate: dict, band) -> bool:
    total = sum(float(candidate.get(p, 0.0) or 0.0) for p in band["params"])
    return band["min"] <= total <= band["max"]


def repair_constraints(candidate: dict, space: dict) -> dict:
    """Deterministic constraint repair: rescale the weight group
    proportionally into the declared band (replaces the old ad-hoc rescale)."""
    cand = dict(candidate)
    for band in weight_sum_band_constraints(space):
        params = band["params"]
        weights = {p: float(cand.get(p, 0.0) or 0.0) for p in params}
        total = sum(weights.values())
        lo, hi = float(band["min"]), float(band["max"])
        if total <= 0:
            for p in params:
                cand[p] = round(1.0 / len(params), 6)
            continue
        if lo <= total <= hi:
            continue
        # Rescale toward sum = 1.0 clamped inside the band.
        target = min(max(1.0, lo), hi)
        scale = target / total
        for p, v in weights.items():
            cand[p] = round(min(1.0, max(0.0, v * scale)), 6)
    return cand


def build_candidate_source(src: str, candidate: dict, space: dict) -> str:
    """Build the full new retrieval_config.ts source in memory via
    anchor-scoped substitution. Never writes — caller writes once.
    Raises RuntimeError on any unlocatable anchor (fail closed, REQ-9)."""
    # Pre-validate every anchor the candidate touches AND every declared
    # parameter (structure check), before producing output.
    validate_anchors(src, space)

    edits = []  # (absolute_start, absolute_end, replacement)
    for name, value in candidate.items():
        spec = space["parameters"].get(name)
        if spec is None:
            raise RuntimeError(f"candidate parameter '{name}' not in search_space.json")
        if not _param_in_bounds(name, value, spec):
            raise ValueError(f"candidate value out of bounds: {name}={value!r}")
        region = _anchor_region(src, spec.get("anchor", "top_level"))
        if region is None:
            raise RuntimeError(f"anchor region missing for '{name}'")
        text, offset = region
        m = _leaf_pattern(name, spec.get("kind", "float")).search(text)
        if m is None:
            raise RuntimeError(f"could not locate '{name}' in retrieval_config.ts")
        # group(2) is the value literal inside the region text.
        vstart = m.start(2) + offset
        vend = m.end(2) + offset
        edits.append((vstart, vend, _fmt_value(value)))

    # Apply edits back-to-front so offsets stay valid; regions never overlap
    # for distinct parameters, but sorting keeps this robust regardless.
    out = src
    for start, end, repl in sorted(edits, key=lambda e: e[0], reverse=True):
        out = out[:start] + repl + out[end:]
    return out


def apply_candidate(candidate: dict, space: dict) -> str:
    """Write the candidate config into retrieval_config.ts — single write,
    never partial (REQ-8, REQ-37). Returns the new source."""
    src = CONFIG_PATH.read_text(encoding="utf-8")
    new_src = build_candidate_source(src, candidate, space)
    CONFIG_PATH.write_text(new_src, encoding="utf-8")
    return new_src


def candidate_to_config(candidate: dict) -> dict:
    """Flat dotted params -> nested shadow-config object consumed by
    resolveConfig() in hybrid-retrieval.service.ts."""
    cfg = {"schemaVersion": 2, "weights": {}, "reranker": {}}
    for name, value in candidate.items():
        if name.startswith("weights."):
            cfg["weights"][name.split(".", 1)[1]] = value
        elif name.startswith("reranker."):
            cfg["reranker"][name.split(".", 1)[1]] = value
        else:
            cfg[name] = value
    return cfg


def config_hash(candidate: dict) -> str:
    """sha256 over the canonical nested config — join key for shadow files,
    frontier entries, dominated_by refs, and history records."""
    canonical = json.dumps(candidate_to_config(candidate), sort_keys=True,
                           separators=(",", ":"))
    return "sha256:" + hashlib.sha256(canonical.encode("utf-8")).hexdigest()


# ── Candidate sampling (REQ-16, REQ-17, REQ-22) ──────────────────────────────

def _candidate_seed(master_seed: int, iteration: int, candidate_index: int) -> int:
    digest = hashlib.sha256(
        f"{master_seed}:{iteration}:{candidate_index}".encode("utf-8")
    ).hexdigest()
    return int(digest[:16], 16)


def _step_count(lo: float, hi: float, step: float) -> int:
    "`floor`-based grid size — guarantees lo + n*step <= hi (no overshoot)."
    return max(0, int((hi - lo) / step + 1e-9))


def _grid_values(spec: dict) -> list:
    kind = spec.get("kind", "float")
    if kind == "bool":
        return [False, True]
    lo, hi, step = float(spec["min"]), float(spec["max"]), spec.get("steps")
    if step:
        n = _step_count(lo, hi, step)
        values = [round(lo + i * step, 6) for i in range(n + 1)]
        if values[-1] > hi:
            values[-1] = hi
        return values
    return [lo, hi]


def _sample_float(spec: dict, rng: random.Random):
    lo, hi = float(spec["min"]), float(spec["max"])
    step = spec.get("steps")
    if step:
        n = _step_count(lo, hi, step)
        return round(min(hi, lo + rng.randrange(n + 1) * step), 6)
    return round(rng.uniform(lo, hi), 6)


def _sample_param(name: str, spec: dict, rng: random.Random):
    if spec.get("kind") == "bool":
        return rng.random() < 0.5
    return _sample_float(spec, rng)


def sample_candidate(master_seed: int, iteration: int, candidate_index: int,
                     strategy: str, space: dict) -> dict:
    """Deterministic per-candidate sampler (random strategy). Each candidate
    gets its own sub-RNG seeded by sha256(seed:iter:idx) so --simulate --seed N
    reproduces identical sequences across runs and machines (REQ-22).
    Grid candidates are materialized by generate_candidates() instead."""
    if strategy != "random":
        raise ValueError(f"sample_candidate only supports 'random', got '{strategy}'")
    rng = random.Random(_candidate_seed(master_seed, iteration, candidate_index))
    params = space["parameters"]
    cand = {name: _sample_param(name, spec, rng) for name, spec in params.items()}
    return repair_constraints(cand, space)


def generate_candidates(master_seed: int, iteration: int, n: int,
                        strategy: str, space: dict, guardrails: dict) -> list:
    """Produce up to n candidates for one iteration, capped by
    guardrails.max_candidates_per_iteration (REQ-18, REQ-41)."""
    cap = int(guardrails.get("max_candidates_per_iteration", n))
    count = max(1, min(n, cap))
    if strategy == "grid":
        # Materialize the shuffled grid once per iteration, then slice.
        axes = space.get("strategy_defaults", {}).get("grid", {}).get("axes", [])
        axis_values = []
        params = space["parameters"]
        for axis in axes:
            spec = params.get(axis)
            if spec is None:
                raise RuntimeError(f"grid axis '{axis}' not in search_space.json")
            axis_values.append((axis, _grid_values(spec)))
        combos = []
        for combo_idx, combo in enumerate(
                itertools.product(*[vals for _, vals in axis_values])):
            cand = {axis: v for (axis, _), v in zip(axis_values, combo)}
            # Non-axis parameters: deterministic random fill from a per-slot
            # sub-RNG so the sequence is reproducible for a given seed.
            seed_rng = random.Random(
                _candidate_seed(master_seed, iteration, 10_000 + combo_idx))
            for name, spec in params.items():
                if name not in cand:
                    cand[name] = _sample_param(name, spec, seed_rng)
            if all(_weight_sum_ok(cand, b) for b in weight_sum_band_constraints(space)):
                combos.append(cand)
        order = list(range(len(combos)))
        random.Random(_candidate_seed(master_seed, iteration, -1)).shuffle(order)
        return [combos[i] for i in order[:count]]

    return [
        sample_candidate(master_seed, iteration, j, "random", space)
        for j in range(count)
    ]


# ── Evaluation ───────────────────────────────────────────────────────────────

def _sim_frac(seed_material: str, salt: str = "") -> float:
    digest = hashlib.sha256(f"{seed_material}:{salt}".encode("utf-8")).hexdigest()
    return int(digest[:16], 16) / float(0xFFFFFFFFFFFFFFFF)


def _benchmark_query_ids() -> list:
    bench = load_json(BENCHMARK_PATH, {"queries": []})
    return [q.get("id", f"q-{i}") for i, q in enumerate(bench.get("queries", []))]


def simulate_report(seed_material: str) -> dict:
    """Deterministic fabricated evaluator report for --simulate runs.
    Exercises win, dominated, guardrail-rejected, and regressed paths
    without a live API (REQ-22)."""
    qids = _benchmark_query_ids() or ["q-sim-0"]
    f_recall = _sim_frac(seed_material, "recall")
    f_prov = _sim_frac(seed_material, "prov")
    f_p95 = _sim_frac(seed_material, "p95")

    recall_target = 0.35 + 0.55 * f_recall          # 0.35 .. 0.90
    provenance = round(0.45 + 0.5 * f_prov, 4)      # 0.45 .. 0.95 (floor=0.5)
    p95 = round(200.0 + 3200.0 * f_p95, 1)          # 200 .. 3400 (ceil=3000)

    per_query = []
    hits = 0
    for qid in qids:
        ok = _sim_frac(seed_material, f"q:{qid}") < recall_target
        hits += int(ok)
        err = "simulated-error" if _sim_frac(seed_material, f"err:{qid}") > 0.985 else None
        per_query.append({
            "id": qid,
            "query": qid,
            "latency_ms": round(50.0 + 400.0 * _sim_frac(seed_material, f"lat:{qid}"), 1),
            "entities": 3 if ok else 0,
            "expected_type_hits": 2 if ok else 0,
            "recall_ok": ok and err is None,
            "error": err,
        })
    recall_at_10 = hits / len(qids)
    latency_score = max(0.0, 1.0 - min(1.0, p95 / 3000.0))
    score = round(0.50 * recall_at_10 + 0.30 * provenance + 0.20 * latency_score, 6)
    return {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "api_base": "simulate",
        "benchmark_version": 1,
        "queries": len(qids),
        "recall_at_10": round(recall_at_10, 4),
        "provenance_accuracy": provenance,
        "p95_latency_ms": p95,
        "latency_score": round(latency_score, 4),
        "score": score,
        "per_query": per_query,
    }


def run_evaluator_real(navigator_path: str | None = None) -> tuple[float, dict, str]:
    """Invoke the immutable evaluator.py against the live API. Returns
    (score, full_report, report_path)."""
    env = os.environ.copy()
    if navigator_path:
        env["EVAL_NAVIGATOR_PATH"] = navigator_path
    proc = run([sys.executable, str(EVALUATOR_PATH)], check=False, env=env)
    sys.stdout.write(proc.stdout)
    sys.stderr.write(proc.stderr)
    match = re.search(r"^SCORE=([0-9.]+)$", proc.stdout, re.MULTILINE)
    report_match = re.search(r"^REPORT=(.+)$", proc.stdout, re.MULTILINE)
    if proc.returncode != 0 or not match:
        raise RuntimeError(f"evaluator failed (rc={proc.returncode})")
    report_path = report_match.group(1).strip() if report_match else ""
    report = {}
    if report_path and Path(report_path).exists():
        report = json.loads(Path(report_path).read_text(encoding="utf-8"))
    return float(match.group(1)), report, report_path


def evaluate(tag: str, simulate: bool, seed: int,
             navigator_path: str | None = None) -> tuple[float, dict, str]:
    """Unified eval entry point. `tag` makes simulate reports deterministic
    per candidate/config."""
    if simulate:
        report = simulate_report(f"{seed}:{tag}")
        return report["score"], report, f"simulate:{tag}"
    return run_evaluator_real(navigator_path)


# ── Shadow canary config files (gitignored, request-scoped) ─────────────────

def write_shadow_config(candidate: dict) -> str:
    """Materialize a candidate as shadow/<config_hash>.json and point
    shadow/active.json at it. Returns the config_hash."""
    SHADOW_DIR.mkdir(parents=True, exist_ok=True)
    chash = config_hash(candidate)
    cfg_path = SHADOW_DIR / f"{chash.replace(':', '_')}.json"
    cfg_path.write_text(
        json.dumps(candidate_to_config(candidate), indent=2), encoding="utf-8")
    ACTIVE_SHADOW_PATH.write_text(
        json.dumps({"config_hash": chash, "path": cfg_path.name}),
        encoding="utf-8")
    return chash


def clear_shadow() -> None:
    try:
        ACTIVE_SHADOW_PATH.unlink(missing_ok=True)
    except OSError:
        pass


# ── Guardrails (REQ-10 … REQ-15) ─────────────────────────────────────────────

def check_guardrails(report: dict, candidate: dict, guardrails: dict) -> dict:
    """Evaluate hard guardrails BEFORE the frontier/win decision.
    Returns {"pass": bool, "verdicts": [...], "violations": [...]}."""
    thresholds = {
        "p95_latency_ceiling_ms": guardrails.get("p95_latency_ceiling_ms"),
        "provenance_floor": guardrails.get("provenance_floor"),
        "cost_per_query_ceiling_usd": guardrails.get("cost_per_query_ceiling_usd"),
    }
    verdicts = []
    violations = []

    p95 = report.get("p95_latency_ms")
    ceiling = thresholds["p95_latency_ceiling_ms"]
    p95_ok = p95 is not None and ceiling is not None and float(p95) <= float(ceiling)
    verdicts.append({
        "constraint": "p95_latency_ceiling_ms",
        "pass": p95_ok,
        "observed": p95,
        "threshold": ceiling,
    })
    if not p95_ok:
        violations.append("p95_latency_ceiling_ms")

    prov = report.get("provenance_accuracy")
    floor = thresholds["provenance_floor"]
    prov_ok = prov is not None and floor is not None and float(prov) >= float(floor)
    verdicts.append({
        "constraint": "provenance_floor",
        "pass": prov_ok,
        "observed": prov,
        "threshold": floor,
    })
    if not prov_ok:
        violations.append("provenance_floor")

    cost_ceiling = thresholds["cost_per_query_ceiling_usd"]
    touched_cost = any(k in COST_RELEVANT_PARAMS for k in candidate)
    # REQ-13: while cost is unmeasurable (ceiling null), any candidate that
    # mutates a cost-relevant knob is rejected outright.
    cost_ok = not (cost_ceiling is None and touched_cost)
    verdicts.append({
        "constraint": "cost_per_query_ceiling_usd",
        "pass": cost_ok,
        "observed": None,
        "threshold": cost_ceiling,
        "note": "unmeasurable" if cost_ceiling is None else "measurable",
    })
    if not cost_ok:
        violations.append("cost_per_query_ceiling_usd")

    return {
        "pass": not violations,
        "thresholds": thresholds,
        "verdicts": verdicts,
        "violations": violations,
    }


# ── Per-case attribution (REQ-30 … REQ-32) ───────────────────────────────────

def _case_state(pq: dict) -> tuple:
    recall_ok = bool(pq.get("recall_ok"))
    hits = pq.get("expected_type_hits")
    hits = int(hits) if isinstance(hits, (int, float)) else 0
    return recall_ok, hits


def diff_per_query(candidate_report: dict, incumbent_report: dict | None) -> dict:
    """Diff per_query arrays by id. improved: recall_ok false->true or
    expected_type_hits strictly up while recall_ok stays true; regressed:
    inverse; null->error counts as regressed (REQ-31)."""
    cand = {p.get("id"): p for p in (candidate_report or {}).get("per_query", [])}
    inc = {p.get("id"): p for p in (incumbent_report or {}).get("per_query", [])} \
        if incumbent_report else {}

    improved, regressed, unchanged, detail = [], [], [], {}
    for qid, cp in cand.items():
        ip = inc.get(qid)
        if ip is None:
            # No baseline case — cannot claim improvement or regression.
            unchanged.append(qid)
            continue
        c_err = cp.get("error")
        i_err = ip.get("error")
        c_state = _case_state(cp)
        i_state = _case_state(ip)
        delta = {"before": {"recall_ok": i_state[0], "expected_type_hits": i_state[1],
                            "error": i_err},
                 "after": {"recall_ok": c_state[0], "expected_type_hits": c_state[1],
                           "error": c_err}}

        if i_err is None and c_err is not None:
            regressed.append(qid)
            detail[qid] = delta
            continue
        if i_state == c_state:
            unchanged.append(qid)
            continue
        c_recall, c_hits = c_state
        i_recall, i_hits = i_state
        improved_case = (not i_recall and c_recall) or (i_recall and c_recall and c_hits > i_hits)
        regressed_case = (i_recall and not c_recall) or (i_recall and c_recall and c_hits < i_hits)
        if improved_case and not regressed_case:
            improved.append(qid)
        elif regressed_case and not improved_case:
            regressed.append(qid)
        else:
            unchanged.append(qid)
        detail[qid] = delta
    return {
        "improved": sorted(improved),
        "regressed": sorted(regressed),
        "unchanged": sorted(unchanged),
        "detail": detail,
        "baseline": "incumbent" if inc else "none",
    }


# ── Canary A/B promotion rule (REQ-24 … REQ-28) ──────────────────────────────

def _report_metrics(report: dict) -> dict:
    return {
        "score": report.get("score"),
        "recall_at_10": report.get("recall_at_10"),
        "provenance_accuracy": report.get("provenance_accuracy"),
        "p95_latency_ms": report.get("p95_latency_ms"),
    }


def promotion_rule(candidate_report: dict, incumbent_report: dict,
                   candidate_guardrails: dict, pareto_action: str,
                   guardrails: dict) -> dict:
    """Runner-owned promotion rule (never in evaluator.py) — design §6.3."""
    promo = guardrails.get("promotion", {})
    recall_noise = float(promo.get("noiseless_recall_delta", 0.0))
    p95_noise = float(promo.get("p95_noise_ms", 250))
    prov_noise = float(promo.get("provenance_noise", 0.0))

    cand = _report_metrics(candidate_report)
    inc = _report_metrics(incumbent_report)

    def _delta(key):
        c, i = cand.get(key), inc.get(key)
        if c is None or i is None:
            return None
        return round(float(c) - float(i), 6)

    deltas = {
        "recall": _delta("recall_at_10"),
        "p95_ms": _delta("p95_latency_ms"),
        "provenance": _delta("provenance_accuracy"),
        "score": _delta("score"),
    }
    reasons = []
    if pareto_action != "added":
        reasons.append(f"pareto_action={pareto_action}")
    if not candidate_guardrails.get("pass"):
        reasons.append("guardrail_violation")
    if deltas["recall"] is None or deltas["recall"] < -recall_noise:
        reasons.append(f"recall_delta {deltas['recall']} < -{recall_noise}")
    if deltas["p95_ms"] is None or deltas["p95_ms"] > p95_noise:
        reasons.append(f"p95_delta {deltas['p95_ms']} > {p95_noise}")
    if deltas["provenance"] is None or deltas["provenance"] < -prov_noise:
        reasons.append(f"provenance_delta {deltas['provenance']} < -{prov_noise}")

    promote = not reasons
    rule = (
        "guardrails.pass AND pareto_action=='added' AND "
        f"dRecall >= -{recall_noise} AND dP95 <= {p95_noise} AND "
        f"dProvenance >= -{prov_noise}"
    )
    return {"promoted": promote, "deltas": deltas, "rule": rule,
            "reasons": reasons}


# ── Evidence Fabric reporting (REQ-33) ───────────────────────────────────────

def report_evidence(payload: dict) -> bool:
    """POST a ratchet record to the World Model evidence endpoint (HMAC-signed).
    Returns False (with a warning) when not configured — never blocks the ratchet."""
    url = os.environ.get(
        "WORLD_MODEL_EVIDENCE_URL",
        "http://localhost:8080/api/world-model/evidence/build-attestation",
    )
    secret = os.environ.get("WORLD_MODEL_EVIDENCE_SECRET", "")
    if not secret:
        print("[ratchet] WORLD_MODEL_EVIDENCE_SECRET unset — skipping evidence report")
        return False

    body = json.dumps(payload).encode("utf-8")
    signature = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "x-feex-evidence-signature": signature,
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return 200 <= resp.status < 300
    except Exception as exc:  # noqa: BLE001
        print(f"[ratchet] evidence report failed (non-fatal): {exc}")
        return False


def _evidence_repo() -> tuple[str, str]:
    remote = git("remote", "get-url", "origin", check=False)
    path = re.sub(r"\.git$", "", remote.strip())
    parts = re.split(r"[:/]", path)[-2:]
    owner = parts[0] if len(parts) == 2 else "local"
    repo = parts[-1] if parts and parts[-1] else "local"
    return owner, repo


def report_run_evidence(iteration: int, rec: dict, branch: str, commit: str,
                        diff: str, score: float, prev_score) -> None:
    """Extended autoresearch block (design §7.4 / REQ-33)."""
    owner, repo = _evidence_repo()
    attribution = rec.get("attribution") or {}
    report_evidence({
        "repository": f"{owner}/{repo}",
        "commitSha": commit,
        "builderId": "autoresearch",
        "autoresearch": {
            "iteration": iteration,
            "candidateIndex": rec.get("candidate_index"),
            "score": score,
            "previousScore": prev_score if prev_score is not None and prev_score >= 0 else None,
            "paretoAction": rec.get("pareto_action"),
            "guardrailVerdicts": (rec.get("guardrails") or {}).get("verdicts"),
            "improvedCases": len(attribution.get("improved", [])),
            "regressedCases": len(attribution.get("regressed", [])),
            "configHash": rec.get("config_hash"),
            "diff": diff,
            "branch": branch,
        },
    })


# ── History records (append-only, REQ-29 … REQ-32) ───────────────────────────

def write_history_record(stamp: str, iteration: int, candidate_index: int,
                         rec: dict) -> Path:
    HISTORY_DIR.mkdir(parents=True, exist_ok=True)
    hist = HISTORY_DIR / f"{stamp}-iter{iteration}-cand{candidate_index}.json"
    hist.write_text(json.dumps(rec, indent=2), encoding="utf-8")
    return hist


# ── Auto-rollback (REQ-26, design §6.4) ─────────────────────────────────────

def check_auto_rollback(state: dict, simulate: bool, seed: int,
                        guardrails: dict, base_commit: str,
                        git_name: str, git_email: str, stamp: str) -> dict | None:
    """Compare the incumbent's promotion-time recall snapshot against a fresh
    incumbent eval. On regression beyond promotion.rollback_recall_drop,
    create autoresearch/rollback-<utc> reverting retrieval_config.ts to the
    stored previous incumbent config. Never force-pushes."""
    incumbent = state["incumbent"]
    promo_recall = incumbent.get("promotion_recall_at_10")
    rollback_target = incumbent.get("previous")
    if promo_recall is None or rollback_target is None:
        return None

    drop_threshold = float(
        guardrails.get("promotion", {}).get("rollback_recall_drop", 0.2))

    # Fresh incumbent measurement: production path when no stored config,
    # shadow path with the incumbent's own params otherwise.
    inc_cfg = incumbent.get("config")
    if inc_cfg:
        tag = "rollback-check"
        if simulate:
            _, report, _ = evaluate(tag, True, seed)
        else:
            write_shadow_config(inc_cfg)
            try:
                _, report, _ = evaluate(tag, False, seed, SHADOW_NAVIGATOR_PATH)
            finally:
                clear_shadow()
    else:
        _, report, _ = evaluate("rollback-check", simulate, seed)

    current_recall = (report or {}).get("recall_at_10")
    if current_recall is None:
        return {"checked": True, "rolled_back": False,
                "reason": "incumbent recall unmeasurable"}
    if float(promo_recall) - float(current_recall) <= drop_threshold:
        return {"checked": True, "rolled_back": False,
                "promotion_recall": promo_recall, "current_recall": current_recall}

    # Regression detected — build rollback branch restoring previous config.
    branch = f"autoresearch/rollback-{stamp}"
    rolled = {"checked": True, "rolled_back": True, "branch": branch,
              "promotion_recall": promo_recall, "current_recall": current_recall,
              "trigger": f"recall_at_10 drop {float(promo_recall) - float(current_recall):.4f} > {drop_threshold}"}
    try:
        git("checkout", "-b", branch, base_commit)
        prev_cfg = rollback_target.get("config")
        if prev_cfg:
            apply_candidate(prev_cfg, load_search_space())
        else:
            # No stored params — restore the file from the commit before the
            # promotion commit.
            prom_commit = incumbent.get("commit")
            if prom_commit:
                src = git("show", f"{prom_commit}^:{CONFIG_RELPATH}", check=False)
                if src:
                    CONFIG_PATH.write_text(src + "\n", encoding="utf-8")
        git("add", CONFIG_RELPATH)
        git("-c", f"user.name={git_name}", "-c", f"user.email={git_email}",
            "commit", "-m",
            f"autoresearch: auto-rollback recall {promo_recall} -> {current_recall}")
        commit = git("rev-parse", "HEAD")
        rolled["commit"] = commit

        # History record (append-only).
        HISTORY_DIR.mkdir(parents=True, exist_ok=True)
        rec = {
            "version": 2,
            "action": "auto-rollback",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "branch": branch,
            "iteration": 0,
            "candidate_index": None,
            "rolled_back_from": incumbent.get("config_hash"),
            "rolled_back_to": rollback_target.get("config_hash"),
            "trigger": rolled["trigger"],
            "promotion_recall_at_10": promo_recall,
            "current_recall_at_10": current_recall,
            "commit": commit,
        }
        hist = HISTORY_DIR / f"{stamp}-auto-rollback.json"
        hist.write_text(json.dumps(rec, indent=2), encoding="utf-8")
        rolled["history"] = hist.name

        owner, repo = _evidence_repo()
        report_evidence({
            "repository": f"{owner}/{repo}",
            "commitSha": commit,
            "builderId": "autoresearch",
            "autoresearch": {
                "action": "auto-rollback",
                "rolledBackFrom": incumbent.get("config_hash"),
                "rolledBackTo": rollback_target.get("config_hash"),
                "trigger": rolled["trigger"],
                "branch": branch,
            },
        })

        # Restore incumbent state to the rollback target.
        state["incumbent"] = dict(rollback_target)
        state["incumbent"]["previous"] = None
        save_best_score(state)
    except Exception as exc:  # noqa: BLE001 — rollback failure must not kill the run
        print(f"[ratchet] auto-rollback failed (non-fatal): {exc}")
        rolled["rolled_back"] = False
        rolled["error"] = str(exc)
        try:
            git("checkout", "-q", "-", check=False)
        except Exception:
            pass
    return rolled


# ── Main loop ────────────────────────────────────────────────────────────────

def main() -> int:
    parser = argparse.ArgumentParser(
        description="AutoResearch flywheel retrieval ratchet")
    parser.add_argument("--iterations", type=int, default=1)
    parser.add_argument("--simulate", action="store_true",
                        help="offline dry-run with synthetic reports")
    parser.add_argument("--seed", type=int, default=None,
                        help="RNG seed (deterministic candidate sequences)")
    parser.add_argument("--strategy", choices=["random", "grid"], default="random",
                        help="candidate search strategy (REQ-16)")
    parser.add_argument("--candidates-per-iteration", type=int, default=4,
                        help="N candidates evaluated per iteration (REQ-18)")
    parser.add_argument("--skip-canary", action="store_true",
                        help="skip the A/B canary — ONLY valid with --simulate (REQ-28)")
    args = parser.parse_args()

    if args.skip_canary and not args.simulate:
        parser.error("--skip-canary is only permitted with --simulate (REQ-28)")

    if tree_is_dirty():
        print("[ratchet] REFUSE signature=dirty-tree — working tree is dirty",
              file=sys.stderr)
        return 2

    guardrails = load_guardrails()
    space = load_search_space()
    assert_write_surface_safe()
    state = load_best_score()
    incumbent = state["incumbent"]
    frontier = state["frontier"]
    cost_measurable = guardrails.get("cost_per_query_ceiling_usd") is not None
    budget_s = float(guardrails.get("iteration_time_budget_s", 1500))

    # Structural fail-closed check before anything is evaluated or written.
    validate_anchors(CONFIG_PATH.read_text(encoding="utf-8"), space)

    seed = args.seed if args.seed is not None else int(datetime.now().timestamp())
    base_commit = git("rev-parse", "HEAD")
    orig_ref = git("rev-parse", "--abbrev-ref", "HEAD")
    if orig_ref == "HEAD":
        orig_ref = base_commit
    git_name = os.environ.get("AUTORESEARCH_GIT_NAME", "autoresearch-bot")
    git_email = os.environ.get(
        "AUTORESEARCH_GIT_EMAIL", "autoresearch-bot@feexsystems.local")

    print(f"[ratchet] base={base_commit[:12]} "
          f"incumbent_score={incumbent.get('score')} ref={orig_ref} "
          f"strategy={args.strategy} seed={seed}")

    # Auto-rollback check (REQ-26) before the search begins.
    run_stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    rollback = check_auto_rollback(state, args.simulate, seed, guardrails,
                                   base_commit, git_name, git_email, run_stamp)
    if rollback and rollback.get("rolled_back"):
        print(f"[ratchet] AUTO-ROLLBACK -> {rollback['branch']} "
              f"({rollback.get('trigger')})")
    incumbent = state["incumbent"]

    wins = 0
    regressions = 0
    budget_exhausted = False

    for i in range(1, args.iterations + 1):
        iter_start = time.monotonic()
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        branch = f"autoresearch/{stamp}-i{i}"
        records: list[dict] = []
        won = False
        promoted_rec = None
        commit = None
        diff = ""

        candidates = generate_candidates(
            seed, i, args.candidates_per_iteration, args.strategy, space, guardrails)
        print(f"[ratchet] iter={i} candidates={len(candidates)} branch={branch}")

        git("checkout", "-b", branch, base_commit)
        try:
            # ── Evaluate all N candidates (shadow path; working tree clean) ──
            for j, candidate in enumerate(candidates):
                if time.monotonic() - iter_start > budget_s:
                    budget_exhausted = True
                    print(f"[ratchet] iter={i} time budget "
                          f"({budget_s}s) exhausted after {j} candidate(s)")
                    break

                chash = config_hash(candidate)
                rec = {
                    "version": 2,
                    "iteration": i,
                    "candidate_index": j,
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "branch": branch,
                    "config_hash": chash,
                    "candidate": candidate_to_config(candidate),
                    "candidate_params": candidate,
                    "guardrails": None,
                    "pareto_action": None,
                    "dominated_by": None,
                    "canary": None,
                    "attribution": None,
                    "eval_report": None,
                    "commit": None,
                    "diff": "",
                }

                # Bounds re-check (defense in depth; sampling already clamps).
                out_of_bounds = [
                    n for n, v in candidate.items()
                    if not _param_in_bounds(n, v, space["parameters"].get(n, {}))
                ]
                if out_of_bounds:
                    rec["pareto_action"] = "rejected-bounds"
                    rec["action"] = "rejected-bounds"
                    records.append(rec)
                    print(f"[ratchet] iter={i} cand={j} rejected-bounds {out_of_bounds}")
                    continue

                # Shadow eval: candidate config via /navigator/shadow so the
                # production path and working tree are never touched (REQ-23).
                tag = f"i{i}-c{j}-{chash[:19]}"
                if args.simulate:
                    score, report, report_path = evaluate(tag, True, seed)
                else:
                    write_shadow_config(candidate)
                    try:
                        score, report, report_path = evaluate(
                            tag, False, seed, SHADOW_NAVIGATOR_PATH)
                    finally:
                        clear_shadow()
                rec["score"] = report.get("score", score)
                rec["objectives"] = objectives_of(report)
                rec["eval_report"] = report_path

                # Guardrails BEFORE frontier (REQ-14).
                g = check_guardrails(report, candidate, guardrails)
                rec["guardrails"] = g
                if not g["pass"]:
                    rec["pareto_action"] = "rejected-guardrail"
                    rec["action"] = "rejected-guardrail"
                    records.append(rec)
                    print(f"[ratchet] iter={i} cand={j} REJECTED-GUARDRAIL "
                          f"{g['violations']} score={rec['score']}")
                    continue

                # Pareto insertion (REQ-19..21).
                entry = {
                    "config_hash": chash,
                    "iteration": i,
                    "candidate_index": j,
                    "commit": None,
                    "objectives": rec["objectives"],
                    "dominated_by": None,
                    "added_at": datetime.now(timezone.utc).isoformat(),
                }
                pins = pareto_insert(frontier, entry, cost_measurable)
                rec["pareto_action"] = pins["action"]
                rec["dominated_by"] = pins["dominated_by"]
                rec["action"] = pins["action"]

                # Per-case attribution vs incumbent snapshot (REQ-30..32).
                # incumbent["per_query"] is stored as a bare list; normalize
                # to a report-shaped dict for diff_per_query.
                inc_pq = incumbent.get("per_query")
                if isinstance(inc_pq, list):
                    inc_pq = {"per_query": inc_pq}
                if inc_pq is None and args.simulate:
                    _, inc_sim, _ = evaluate("incumbent", True, seed)
                    inc_pq = {"per_query": inc_sim.get("per_query", [])}
                rec["attribution"] = diff_per_query(report, inc_pq)

                records.append(rec)
                print(f"[ratchet] iter={i} cand={j} score={rec['score']:.4f} "
                      f"p95={rec['objectives']['p95_latency_ms']} "
                      f"prov={rec['objectives']['provenance_accuracy']} "
                      f"pareto={pins['action']}")

            # ── Select iteration winner: best guardrail-passing,
            #    frontier-"added" candidate (REQ-18, tie-break §5.2) ──
            eligible = [r for r in records
                        if r.get("pareto_action") == "added"
                        and (r.get("guardrails") or {}).get("pass")]
            eligible.sort(key=candidate_sort_key)
            best_rec = eligible[0] if eligible else None

            # ── Canary A/B vs incumbent (REQ-24, REQ-25) ──
            canary = None
            incumbent_pq_snapshot = None
            if best_rec is not None:
                if args.skip_canary:
                    canary = {"promoted": True, "deltas": None,
                              "rule": "skipped (--simulate --skip-canary)",
                              "reasons": []}
                    print(f"[ratchet] iter={i} canary SKIPPED (simulate)")
                else:
                    # Fresh incumbent + candidate evals for the A/B.
                    inc_cfg = incumbent.get("config")
                    if args.simulate:
                        _, inc_report, _ = evaluate("canary-incumbent", True, seed)
                        _, cand_report, _ = evaluate(
                            f"canary-{best_rec['config_hash']}", True, seed)
                    else:
                        if inc_cfg:
                            write_shadow_config(inc_cfg)
                            try:
                                _, inc_report, _ = evaluate(
                                    "canary-incumbent", False, seed,
                                    SHADOW_NAVIGATOR_PATH)
                            finally:
                                clear_shadow()
                        else:
                            _, inc_report, _ = evaluate(
                                "canary-incumbent", False, seed)
                        cand = best_rec["candidate_params"]
                        write_shadow_config(cand)
                        try:
                            _, cand_report, _ = evaluate(
                                f"canary-{best_rec['config_hash']}", False, seed,
                                SHADOW_NAVIGATOR_PATH)
                        finally:
                            clear_shadow()
                    cand_g = check_guardrails(cand_report, best_rec["candidate_params"], guardrails)
                    canary = promotion_rule(
                        cand_report, inc_report, cand_g,
                        best_rec["pareto_action"], guardrails)
                    canary["incumbent_report"] = _report_metrics(inc_report)
                    canary["candidate_report"] = _report_metrics(cand_report)
                    # The promoted config's own per-query results + recall
                    # become the new incumbent's promotion-time snapshot
                    # (attribution baseline + auto-rollback reference).
                    incumbent_pq_snapshot = cand_report.get("per_query")
                    canary["_candidate_recall_at_10"] = cand_report.get("recall_at_10")
                    best_rec["canary"] = {
                        "promoted": canary["promoted"],
                        "deltas": canary["deltas"],
                        "rule": canary["rule"],
                        "reasons": canary["reasons"],
                    }
                    if not canary["promoted"]:
                        best_rec["action"] = "canary-rejected"
                    print(f"[ratchet] iter={i} canary promoted={canary['promoted']} "
                          f"deltas={canary['deltas']} reasons={canary['reasons']}")

            # ── Promote or discard ──
            if best_rec is not None and (canary is None or canary["promoted"]):
                # Write winning config once and commit on the iteration branch.
                apply_candidate(best_rec["candidate_params"], space)
                git("add", CONFIG_RELPATH)
                git("-c", f"user.name={git_name}", "-c", f"user.email={git_email}",
                    "commit", "-m",
                    f"autoresearch: retrieval flywheel promotion iter {i} "
                    f"(score {best_rec['score']:.4f})")
                commit = git("rev-parse", "HEAD")
                diff = git("show", "--format=", "HEAD", "--", CONFIG_RELPATH)
                best_rec["commit"] = commit
                best_rec["diff"] = diff
                won = True
                wins += 1
                prev_score = incumbent.get("score")

                # Update incumbent; stash prior incumbent as rollback target.
                prev_incumbent = dict(incumbent)
                new_incumbent = {
                    "config_hash": best_rec["config_hash"],
                    "commit": commit,
                    "score": best_rec["score"],
                    "objectives": best_rec["objectives"],
                    "config": best_rec["candidate_params"],
                    "per_query": incumbent_pq_snapshot,
                    "promotion_recall_at_10": (
                        (canary or {}).get("_candidate_recall_at_10")
                        if canary else None),
                    "promoted_at": datetime.now(timezone.utc).isoformat(),
                    "previous": {
                        "config_hash": prev_incumbent.get("config_hash"),
                        "commit": prev_incumbent.get("commit"),
                        "score": prev_incumbent.get("score"),
                        "objectives": prev_incumbent.get("objectives"),
                        "config": prev_incumbent.get("config"),
                        "per_query": prev_incumbent.get("per_query"),
                        "promotion_recall_at_10": prev_incumbent.get(
                            "promotion_recall_at_10"),
                    },
                }
                state["incumbent"] = new_incumbent
                incumbent = new_incumbent
                promoted_rec = best_rec
                best_rec["_prev_score"] = prev_score
                print(f"[ratchet] WIN iter={i} commit={commit[:12]} "
                      f"branch={branch} hash={best_rec['config_hash'][:19]}")
            else:
                regressions += 1
                reason = "canary-rejected" if best_rec is not None else "no-eligible-candidate"
                print(f"[ratchet] iter={i} no promotion ({reason}) — tree reset")
        finally:
            # Return to the original ref and reset to base so a mid-iteration
            # failure can never leak staged mutations onto the caller's branch.
            git("checkout", orig_ref, check=False)
            git("reset", "--hard", base_commit, check=False)
            if not won:
                git("branch", "-D", branch, check=False)

        # ── Write append-only history records for this iteration ──
        for rec in records:
            if rec is promoted_rec:
                rec["commit"] = commit
                rec["diff"] = diff
            hist = write_history_record(stamp, i, rec["candidate_index"], rec)
            if rec is promoted_rec:
                report_run_evidence(
                    i, rec, branch, commit or "", diff,
                    rec.get("score"), rec.get("_prev_score"))
                print(f"[ratchet] history -> {hist.name}")

        save_best_score(state)

    print(f"[ratchet] done: {wins} promotion(s), {regressions} non-promotion "
          f"iteration(s), incumbent_score={state['incumbent'].get('score')}, "
          f"budget_exhausted={budget_exhausted}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except RuntimeError as exc:
        digest = hashlib.sha256(f"RuntimeError:{exc}".encode()).hexdigest()[:12]
        print(f"[ratchet] FAIL signature={digest} — {exc}", file=sys.stderr)
        sys.exit(1)
