#!/usr/bin/env python3
"""
AutoResearch ratchet runner — nightly retrieval-config optimizer.

Git-ratchet loop (3-file contract):
  evaluator.py          IMMUTABLE score (recall@10 + provenance + p95 latency)
  retrieval_config.ts   MUTABLE target — only file the ratchet rewrites
  ratchet_runner.py     this file — branch/mutate/evaluate/commit-or-revert

Flow per iteration:
  1. refuse to run on a dirty tree (safety)
  2. branch autoresearch/<utc-timestamp> from the current HEAD
  3. perturb retrieval_config.ts within evaluator-enforced bounds
  4. run evaluator.py (or --simulate for offline dry-runs)
  5. score > best_score  → git commit + Evidence Fabric report + best_score.json
     score <= best_score → git reset --hard (regression discarded)

Usage:
  python workers/autoresearch/ratchet_runner.py --iterations 1
  python workers/autoresearch/ratchet_runner.py --simulate --iterations 2

Env:
  EVAL_API_BASE               Navigator API base (default http://localhost:8080)
  WORLD_MODEL_EVIDENCE_URL    evidence ingest endpoint
  WORLD_MODEL_EVIDENCE_SECRET HMAC secret for evidence ingest (optional;
                              evidence reporting is skipped when unset)
"""

import argparse
import hashlib
import hmac
import json
import os
import random
import re
import subprocess
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKER_DIR = Path(__file__).resolve().parent
CONFIG_PATH = WORKER_DIR / "retrieval_config.ts"
EVALUATOR_PATH = WORKER_DIR / "evaluator.py"
BEST_SCORE_PATH = WORKER_DIR / "best_score.json"
HISTORY_DIR = WORKER_DIR / "history"

WEIGHT_KEYS = ("keyword", "vector", "graph", "recency")
MAX_WEIGHT_DELTA = 0.15
MIN_WEIGHT_SUM = 0.8
MAX_WEIGHT_SUM = 1.2


def run(cmd: list[str], cwd: Path = ROOT, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, cwd=cwd, check=check, capture_output=True, text=True)


def git(*args: str, check: bool = True) -> str:
    return run(["git", *args], check=check).stdout.strip()


def tree_is_dirty() -> bool:
    # Tracked modifications only — untracked scratch files (tsc-out.txt,
    # editor temp files) must not block the nightly run.
    return bool(git("status", "--porcelain", "--untracked-files=no"))


def load_best_score() -> dict:
    if BEST_SCORE_PATH.exists():
        return json.loads(BEST_SCORE_PATH.read_text(encoding="utf-8"))
    return {"score": -1.0, "commit": None, "updated_at": None}


def save_best_score(score: float, commit: str) -> None:
    BEST_SCORE_PATH.write_text(
        json.dumps(
            {
                "score": score,
                "commit": commit,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            },
            indent=2,
        ),
        encoding="utf-8",
    )


# ── Mutation ─────────────────────────────────────────────────────────────────

_WEIGHT_RE = {
    key: re.compile(rf"({key}:\s*)([0-9]+(?:\.[0-9]+)?)") for key in WEIGHT_KEYS
}


def mutate_config(rng: random.Random) -> tuple[str, dict]:
    """Perturb retrieval_config.ts within evaluator bounds. Returns (new_src, delta).

    Only the four fusion weights are live tunables — chunk geometry and
    graph-hop depth are not parameters anywhere in the retrieval path, so
    the ratchet does not mutate them."""
    src = CONFIG_PATH.read_text(encoding="utf-8")
    delta: dict[str, object] = {}

    # ── Weights: perturb then renormalize to sum ≈ 1 ──────────────────────
    weights: dict[str, float] = {}
    for key, pattern in _WEIGHT_RE.items():
        m = pattern.search(src)
        if not m:
            raise RuntimeError(f"retrieval_config.ts: could not locate weight '{key}'")
        weights[key] = float(m.group(2))

    for key in WEIGHT_KEYS:
        weights[key] = max(0.0, min(1.0, weights[key] + rng.uniform(-MAX_WEIGHT_DELTA, MAX_WEIGHT_DELTA)))

    total = sum(weights.values())
    if not (MIN_WEIGHT_SUM <= total <= MAX_WEIGHT_SUM):
        # Rescale into the accepted band, preserving relative proportions.
        target = 1.0 if total > 0 else 1.0
        scale = target / total if total > 0 else 1.0
        weights = {k: round(min(1.0, max(0.0, v * scale)), 4) for k, v in weights.items()}

    for key, value in weights.items():
        src = _WEIGHT_RE[key].sub(lambda m, v=value: f"{m.group(1)}{v}", src, count=1)
    delta["weights"] = weights

    return src, delta


# ── Evaluation ───────────────────────────────────────────────────────────────

def run_evaluator(simulate: bool, iteration: int) -> float:
    """Return the scalar score. --simulate produces a deterministic
    alternating pattern so dry-runs exercise both ratchet paths without a
    live API: odd iterations improve, even iterations regress."""
    if simulate:
        return round(0.60 + (0.05 if iteration % 2 == 1 else -0.05), 6)

    proc = run(
        [sys.executable, str(EVALUATOR_PATH)],
        check=False,
    )
    sys.stdout.write(proc.stdout)
    sys.stderr.write(proc.stderr)
    match = re.search(r"^SCORE=([0-9.]+)$", proc.stdout, re.MULTILINE)
    if proc.returncode != 0 or not match:
        raise RuntimeError(f"evaluator failed (rc={proc.returncode})")
    return float(match.group(1))


# ── Evidence Fabric reporting ────────────────────────────────────────────────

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


# ── Main loop ────────────────────────────────────────────────────────────────

def main() -> int:
    parser = argparse.ArgumentParser(description="AutoResearch retrieval ratchet")
    parser.add_argument("--iterations", type=int, default=1)
    parser.add_argument("--simulate", action="store_true", help="offline dry-run with synthetic scores")
    parser.add_argument("--seed", type=int, default=None, help="RNG seed (simulate mode)")
    args = parser.parse_args()

    if tree_is_dirty():
        print("[ratchet] refusing to run: working tree is dirty", file=sys.stderr)
        return 2

    best = load_best_score()
    best_score = float(best["score"])
    rng = random.Random(args.seed if args.seed is not None else int(datetime.now().timestamp()))
    base_commit = git("rev-parse", "HEAD")
    # Where to return after each iteration. `--abbrev-ref HEAD` yields "HEAD"
    # on a detached checkout — fall back to the base commit sha.
    orig_ref = git("rev-parse", "--abbrev-ref", "HEAD")
    if orig_ref == "HEAD":
        orig_ref = base_commit
    # Automated commits need an identity even on checkouts without git config.
    git_name = os.environ.get("AUTORESEARCH_GIT_NAME", "autoresearch-bot")
    git_email = os.environ.get(
        "AUTORESEARCH_GIT_EMAIL", "autoresearch-bot@feexsystems.local"
    )
    print(f"[ratchet] base={base_commit[:12]} best_score={best_score} ref={orig_ref}")

    wins = 0
    regressions = 0

    for i in range(1, args.iterations + 1):
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        branch = f"autoresearch/{stamp}-i{i}"
        won = False

        git("checkout", "-b", branch, base_commit)
        try:
            new_src, delta = mutate_config(rng)
            CONFIG_PATH.write_text(new_src, encoding="utf-8")

            score = run_evaluator(args.simulate, i)
            print(f"[ratchet] iter={i} score={score:.6f} best={best_score:.6f} delta={delta}")

            if score > best_score:
                git("add", CONFIG_PATH.relative_to(ROOT).as_posix())
                git(
                    "-c", f"user.name={git_name}",
                    "-c", f"user.email={git_email}",
                    "commit", "-m",
                    f"autoresearch: retrieval score {best_score:.4f} -> {score:.4f} (iter {i})",
                )
                commit = git("rev-parse", "HEAD")
                diff = git("show", "--format=", "HEAD", "--", CONFIG_PATH.relative_to(ROOT).as_posix())

                HISTORY_DIR.mkdir(parents=True, exist_ok=True)
                hist = HISTORY_DIR / f"{stamp}-iter{i}.json"
                hist.write_text(
                    json.dumps(
                        {"iteration": i, "score": score, "previous": best_score, "delta": delta, "commit": commit, "diff": diff},
                        indent=2,
                    ),
                    encoding="utf-8",
                )

                remote = git("remote", "get-url", "origin", check=False)
                # Normalize https://host/owner/repo(.git) and git@host:owner/repo(.git)
                path = re.sub(r"\.git$", "", remote.strip())
                path = re.split(r"[:/]", path)[-2:]
                owner = path[0] if len(path) == 2 else "local"
                repo = path[-1] if path and path[-1] else "local"
                report_evidence(
                    {
                        "repository": f"{owner}/{repo}",
                        "commitSha": commit,
                        "builderId": "autoresearch",
                        "autoresearch": {
                            "iteration": i,
                            "score": score,
                            "previousScore": best_score if best_score >= 0 else None,
                            "diff": diff,
                            "branch": branch,
                        },
                    }
                )

                save_best_score(score, commit)
                best_score = score
                wins += 1
                won = True
                print(f"[ratchet] WIN iter={i} commit={commit[:12]} branch={branch} -> {hist.name}")
            else:
                git("reset", "--hard", base_commit)
                regressions += 1
                print(f"[ratchet] REGRESSION iter={i} score={score:.6f} <= {best_score:.6f} — reverted")
        finally:
            # Return to the original ref and reset to base so a mid-iteration
            # failure can never leak staged mutations onto the caller's branch.
            git("checkout", orig_ref, check=False)
            git("reset", "--hard", base_commit, check=False)
            # Winning branches are kept for review/merge; regressions are discarded.
            if not won:
                git("branch", "-D", branch, check=False)

    print(f"[ratchet] done: {wins} win(s), {regressions} regression(s), best={best_score:.6f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
