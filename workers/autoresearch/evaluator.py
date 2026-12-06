#!/usr/bin/env python3
"""
AutoResearch evaluator — IMMUTABLE scoring function.

Computes a scalar retrieval-quality score for the current checkout:

    score = 0.50 * recall_at_10
          + 0.30 * provenance_accuracy
          + 0.20 * latency_score

  recall_at_10        — fraction of benchmark queries whose top-10
                        Navigator results contain an entity of the expected
                        type (and >= minResults hits overall).
  provenance_accuracy — fraction of returned projects/artifacts carrying a
                        verifiable source reference (sourceRef/commitSha/
                        repository URL), measured over all benchmark queries.
  latency_score      — 1 - clamp(p95_latency_ms / LATENCY_TARGET_MS, 0, 1)

The last stdout line is `SCORE=<float>` for ratchet_runner.py to parse.
A full JSON report is written to workers/autoresearch/results/<utc>.json.

This file is write-protected: see .githooks/pre-commit and CODEOWNERS.
Do NOT tune the metric here — tune retrieval_config.ts instead.
"""

import json
import os
import statistics
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BENCHMARK_PATH = Path(__file__).with_name("benchmark.json")
RESULTS_DIR = Path(__file__).with_name("results")

API_BASE = os.environ.get("EVAL_API_BASE", "http://localhost:8080").rstrip("/")
NAVIGATOR_PATH = os.environ.get("EVAL_NAVIGATOR_PATH", "/api/world-model/navigator")
RECALL_K = int(os.environ.get("EVAL_RECALL_K", "10"))
LATENCY_TARGET_MS = float(os.environ.get("EVAL_LATENCY_TARGET_MS", "3000"))
HTTP_TIMEOUT_S = float(os.environ.get("EVAL_HTTP_TIMEOUT_S", "30"))

W_RECALL = 0.50
W_PROVENANCE = 0.30
W_LATENCY = 0.20


def fetch_navigator(query: str) -> tuple[dict | None, float]:
    """GET the Navigator endpoint; returns (payload, elapsed_ms)."""
    url = f"{API_BASE}{NAVIGATOR_PATH}?{urllib.parse.urlencode({'q': query, 'limit': RECALL_K})}"
    start = time.monotonic()
    try:
        with urllib.request.urlopen(url, timeout=HTTP_TIMEOUT_S) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        elapsed_ms = (time.monotonic() - start) * 1000.0
        return payload, elapsed_ms
    except Exception as exc:  # noqa: BLE001 — evaluator must never crash the ratchet
        elapsed_ms = (time.monotonic() - start) * 1000.0
        return {"error": str(exc)}, elapsed_ms


def result_entities(payload: dict) -> list[dict]:
    """Flatten Navigator payload into candidate result entities."""
    data = payload.get("data", payload)
    entities: list[dict] = []
    for key in ("projects", "technologies", "artifacts"):
        items = data.get(key) or []
        for item in items[:RECALL_K]:
            if isinstance(item, dict):
                entities.append({"type": key.rstrip("s"), **item})
    return entities


def has_provenance(entity: dict) -> bool:
    """An entity is provenance-backed if it carries a source reference."""
    for field in ("sourceRef", "commitSha", "sha", "repository", "sourceUrl", "url"):
        value = entity.get(field)
        if isinstance(value, str) and value.strip():
            return True
    return False


def evaluate() -> dict:
    benchmark = json.loads(BENCHMARK_PATH.read_text(encoding="utf-8"))
    queries = benchmark["queries"]

    recall_hits = 0
    provenance_hits = 0
    provenance_total = 0
    latencies: list[float] = []
    per_query: list[dict] = []

    for q in queries:
        payload, elapsed_ms = fetch_navigator(q["query"])
        latencies.append(elapsed_ms)

        entities = result_entities(payload or {})
        expected = q["expectEntityType"]
        min_results = q.get("minResults", 1)

        type_hits = [e for e in entities if e.get("type") == expected]
        recall_ok = len(entities) >= min_results and len(type_hits) > 0
        recall_hits += int(recall_ok)

        prov = [e for e in entities if has_provenance(e)]
        provenance_hits += len(prov)
        provenance_total += len(entities)

        per_query.append(
            {
                "id": q["id"],
                "query": q["query"],
                "latency_ms": round(elapsed_ms, 1),
                "entities": len(entities),
                "expected_type_hits": len(type_hits),
                "recall_ok": recall_ok,
                "error": (payload or {}).get("error"),
            }
        )

    recall_at_10 = recall_hits / len(queries) if queries else 0.0
    provenance_accuracy = (
        provenance_hits / provenance_total if provenance_total else 0.0
    )
    p95 = (
        statistics.quantiles(latencies, n=20)[18]
        if len(latencies) >= 20
        else (max(latencies) if latencies else 0.0)
    )
    latency_score = max(0.0, 1.0 - min(1.0, p95 / LATENCY_TARGET_MS))

    score = (
        W_RECALL * recall_at_10
        + W_PROVENANCE * provenance_accuracy
        + W_LATENCY * latency_score
    )

    return {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "api_base": API_BASE,
        "benchmark_version": benchmark.get("version"),
        "queries": len(queries),
        "recall_at_10": round(recall_at_10, 4),
        "provenance_accuracy": round(provenance_accuracy, 4),
        "p95_latency_ms": round(p95, 1),
        "latency_score": round(latency_score, 4),
        "score": round(score, 6),
        "per_query": per_query,
    }


def main() -> int:
    report = evaluate()

    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out_path = RESULTS_DIR / f"eval-{stamp}.json"
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print(json.dumps({k: report[k] for k in ("score", "recall_at_10", "provenance_accuracy", "p95_latency_ms")}))
    print(f"REPORT={out_path}")
    print(f"SCORE={report['score']:.6f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
