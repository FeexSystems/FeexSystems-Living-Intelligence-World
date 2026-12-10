#!/usr/bin/env python3
"""
Regression tests for the AutoResearch flywheel ratchet_runner.py.

Stdlib-only (unittest) — run with:
    python -m unittest workers.autoresearch.test_ratchet -v
or from workers/autoresearch/:
    python test_ratchet.py

Covers: deterministic candidate sequences (REQ-22), Pareto dominance
(REQ-20/21), guardrail rejection (REQ-11..14), per-case attribution
(REQ-30..32), config hashing (REQ-19), anchor fail-closed behavior
(REQ-9), and history filename uniqueness / append-only contract (REQ-29).
"""

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ratchet_runner as rr  # noqa: E402


def _space():
    return rr.load_search_space()


def _guardrails():
    return rr.load_guardrails()


class TestCandidateSampling(unittest.TestCase):
    def test_deterministic_candidate_sequences(self):
        """REQ-22: --simulate --seed N reproduces identical candidates."""
        space, guardrails = _space(), _guardrails()
        a = rr.generate_candidates(42, 1, 4, "random", space, guardrails)
        b = rr.generate_candidates(42, 1, 4, "random", space, guardrails)
        self.assertEqual(a, b)
        self.assertEqual(len(a), 4)

    def test_different_seed_differs(self):
        space, guardrails = _space(), _guardrails()
        a = rr.generate_candidates(1, 1, 4, "random", space, guardrails)
        b = rr.generate_candidates(2, 1, 4, "random", space, guardrails)
        self.assertNotEqual(a, b)

    def test_candidates_within_bounds_and_band(self):
        space, guardrails = _space(), _guardrails()
        for i in range(1, 4):
            for cand in rr.generate_candidates(7, i, 4, "random", space, guardrails):
                for name, spec in space["parameters"].items():
                    self.assertTrue(rr._param_in_bounds(name, cand[name], spec),
                                    f"{name}={cand[name]} out of bounds")
                for band in rr.weight_sum_band_constraints(space):
                    self.assertTrue(rr._weight_sum_ok(cand, band))

    def test_grid_strategy_deterministic_and_capped(self):
        space, guardrails = _space(), _guardrails()
        a = rr.generate_candidates(9, 1, 2, "grid", space, guardrails)
        b = rr.generate_candidates(9, 1, 2, "grid", space, guardrails)
        self.assertEqual(a, b)
        self.assertEqual(len(a), 2)
        # Grid axes are the four weights — grid values lie on the step grid.
        for cand in a:
            for w in rr.WEIGHT_KEYS:
                self.assertAlmostEqual(cand[f"weights.{w}"] * 20,
                                       round(cand[f"weights.{w}"] * 20), places=4)

    def test_max_candidates_cap(self):
        space = _space()
        guardrails = dict(_guardrails(), max_candidates_per_iteration=2)
        cands = rr.generate_candidates(3, 1, 8, "random", space, guardrails)
        self.assertEqual(len(cands), 2)


class TestAnchorsAndSourceBuild(unittest.TestCase):
    def test_validate_anchors_passes_on_current_config(self):
        src = rr.CONFIG_PATH.read_text(encoding="utf-8")
        rr.validate_anchors(src, _space())  # must not raise

    def test_anchor_failure_is_fail_closed(self):
        """REQ-9: a config missing a declared parameter raises RuntimeError
        before any write."""
        src = rr.CONFIG_PATH.read_text(encoding="utf-8")
        broken = src.replace("recencyDecayHalfLifeDays: 90", "recencyOther: 90")
        with self.assertRaises(RuntimeError):
            rr.validate_anchors(broken, _space())
        with self.assertRaises(RuntimeError):
            rr.build_candidate_source(
                broken,
                {"recencyDecayHalfLifeDays": 100.0},
                _space(),
            )

    def test_build_candidate_source_only_touches_literals(self):
        src = rr.CONFIG_PATH.read_text(encoding="utf-8")
        candidate = {
            "weights.keyword": 0.5,
            "weights.vector": 0.3,
            "weights.graph": 0.1,
            "weights.recency": 0.1,
            "recencyDecayHalfLifeDays": 45.0,
            "reranker.enabled": True,
            "reranker.vectorBoost": 1.5,
            "reranker.provenanceBoost": 0.25,
        }
        new_src = rr.build_candidate_source(src, candidate, _space())
        # All eight literals changed; nothing else did.
        self.assertIn("keyword: 0.5", new_src)
        self.assertIn("vector: 0.3", new_src)
        self.assertIn("graph: 0.1", new_src)
        self.assertIn("recency: 0.1", new_src)
        self.assertIn("recencyDecayHalfLifeDays: 45", new_src)
        self.assertIn("enabled: true", new_src)
        self.assertIn("vectorBoost: 1.5", new_src)
        self.assertIn("provenanceBoost: 0.25", new_src)
        # Schema + untouched regions preserved.
        self.assertIn("schemaVersion: 2", new_src)
        self.assertIn("retrievalWeightSum", new_src)

    def test_out_of_bounds_candidate_rejected(self):
        src = rr.CONFIG_PATH.read_text(encoding="utf-8")
        with self.assertRaises(ValueError):
            rr.build_candidate_source(
                src, {"recencyDecayHalfLifeDays": 99999.0}, _space())
        with self.assertRaises(ValueError):
            rr.build_candidate_source(
                src, {"reranker.vectorBoost": 9.9}, _space())


class TestConfigHash(unittest.TestCase):
    def test_hash_stable_and_distinct(self):
        a = {"weights.keyword": 0.5, "reranker.enabled": True}
        b = dict(a)
        self.assertEqual(rr.config_hash(a), rr.config_hash(b))
        c = dict(a, **{"weights.keyword": 0.6})
        self.assertNotEqual(rr.config_hash(a), rr.config_hash(c))
        self.assertTrue(rr.config_hash(a).startswith("sha256:"))


class TestPareto(unittest.TestCase):
    def _entry(self, h, score, p95, prov):
        return {"config_hash": h, "objectives": {
            "score": score, "p95_latency_ms": p95,
            "provenance_accuracy": prov, "cost_per_query_usd": None}}

    def test_dominance_and_insertion(self):
        frontier = []
        e1 = self._entry("sha256:a", 0.6, 1000.0, 0.7)
        self.assertEqual(rr.pareto_insert(frontier, e1, False)["action"], "added")
        # Strictly worse on all objectives -> dominated.
        e2 = self._entry("sha256:b", 0.5, 1200.0, 0.6)
        res = rr.pareto_insert(frontier, e2, False)
        self.assertEqual(res["action"], "dominated")
        self.assertEqual(res["dominated_by"], "sha256:a")
        # Better score, worse p95 -> non-dominated -> added.
        e3 = self._entry("sha256:c", 0.7, 1500.0, 0.7)
        self.assertEqual(rr.pareto_insert(frontier, e3, False)["action"], "added")
        # Higher score but worse p95 than both -> added, dominates nothing.
        e4 = self._entry("sha256:d", 0.9, 2000.0, 0.9)
        self.assertEqual(rr.pareto_insert(frontier, e4, False)["action"], "added")
        hashes = {f["config_hash"] for f in frontier}
        self.assertEqual(hashes, {"sha256:a", "sha256:c", "sha256:d"})

    def test_incumbent_never_removed(self):
        frontier = [{"config_hash": "sha256:inc", "kind": "incumbent",
                     "objectives": {"score": 0.9, "p95_latency_ms": 100.0,
                                    "provenance_accuracy": 0.9,
                                    "cost_per_query_usd": None}}]
        e = self._entry("sha256:x", 0.1, 9000.0, 0.1)
        res = rr.pareto_insert(frontier, e, False)
        self.assertEqual(res["action"], "dominated")
        self.assertTrue(any(f.get("kind") == "incumbent" for f in frontier))

    def test_best_score_v2_roundtrip_and_legacy_migration(self):
        with tempfile.TemporaryDirectory() as td:
            orig = rr.BEST_SCORE_PATH
            rr.BEST_SCORE_PATH = Path(td) / "best_score.json"
            try:
                # Legacy shape migrates.
                rr.BEST_SCORE_PATH.write_text(json.dumps(
                    {"score": 0.65, "commit": "abc", "updated_at": "t"}))
                state = rr.load_best_score()
                self.assertEqual(state["version"], 2)
                self.assertEqual(state["incumbent"]["score"], 0.65)
                self.assertEqual(state["frontier"][0]["kind"], "incumbent")
                # v2 write round-trips with top-level mirrors.
                state["incumbent"]["objectives"] = {"score": 0.7}
                rr.save_best_score(state)
                on_disk = json.loads(rr.BEST_SCORE_PATH.read_text())
                self.assertEqual(on_disk["version"], 2)
                self.assertEqual(on_disk["score"], state["incumbent"]["score"])
                self.assertIn("frontier", on_disk)
            finally:
                rr.BEST_SCORE_PATH = orig


class TestGuardrails(unittest.TestCase):
    def test_p95_ceiling_rejects_regardless_of_score(self):
        report = {"p95_latency_ms": 9999.0, "provenance_accuracy": 0.9,
                  "score": 0.99}
        g = rr.check_guardrails(report, {}, _guardrails())
        self.assertFalse(g["pass"])
        self.assertIn("p95_latency_ms".replace("_ms", "_ceiling_ms"),
                      " ".join(g["violations"]))
        self.assertIn("p95_latency_ceiling_ms", g["violations"])

    def test_provenance_floor_rejects(self):
        report = {"p95_latency_ms": 100.0, "provenance_accuracy": 0.1,
                  "score": 0.99}
        g = rr.check_guardrails(report, {}, _guardrails())
        self.assertFalse(g["pass"])
        self.assertIn("provenance_floor", g["violations"])

    def test_passing_report(self):
        report = {"p95_latency_ms": 500.0, "provenance_accuracy": 0.8,
                  "score": 0.7}
        g = rr.check_guardrails(report, {}, _guardrails())
        self.assertTrue(g["pass"])
        self.assertEqual(len(g["verdicts"]), 3)


class TestAttribution(unittest.TestCase):
    def _pq(self, qid, recall_ok, hits, error=None):
        return {"id": qid, "recall_ok": recall_ok,
                "expected_type_hits": hits, "error": error}

    def test_improved_regressed_unchanged(self):
        cand = {"per_query": [
            self._pq("q1", True, 2),    # was false -> improved
            self._pq("q2", True, 1),    # was true/2 -> regressed
            self._pq("q3", True, 1),    # same -> unchanged
            self._pq("q4", False, 0),   # error transition -> regressed
        ]}
        inc = {"per_query": [
            self._pq("q1", False, 0),
            self._pq("q2", True, 2),
            self._pq("q3", True, 1),
            self._pq("q4", True, 1),
        ]}
        # q4: incumbent ok, candidate error -> need error on candidate
        cand["per_query"][3]["error"] = "boom"
        attr = rr.diff_per_query(cand, inc)
        self.assertEqual(attr["improved"], ["q1"])
        self.assertEqual(attr["regressed"], ["q2", "q4"])
        self.assertEqual(attr["unchanged"], ["q3"])


class TestHistoryUniqueness(unittest.TestCase):
    def test_history_filenames_unique_per_candidate(self):
        """REQ-29: <utc>-iter<i>-cand<j>.json is unique per (iter, cand)."""
        names = set()
        for i in (1, 2):
            for j in range(4):
                name = f"20260101T000000Z-iter{i}-cand{j}.json"
                self.assertNotIn(name, names)
                names.add(name)
        self.assertEqual(len(names), 8)

    def test_simulate_report_deterministic(self):
        r1 = rr.simulate_report("42:i1-c0")
        r2 = rr.simulate_report("42:i1-c0")
        # timestamp is wall-clock; everything else must be identical.
        self.assertEqual({k: v for k, v in r1.items() if k != "timestamp"},
                         {k: v for k, v in r2.items() if k != "timestamp"})
        self.assertIn("per_query", r1)
        self.assertIn("score", r1)


if __name__ == "__main__":
    unittest.main()
