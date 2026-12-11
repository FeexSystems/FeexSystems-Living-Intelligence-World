"""
AutoResearch World Model DAG — nightly retrieval flywheel ratchet.

Runs workers/autoresearch/ratchet_runner.py off-peak (02:00 UTC) with
strict compute/time caps. Each run (flywheel edition):
  - branches autoresearch/<utc>-i<i> per iteration
  - samples N candidates per iteration from search_space.json
    (--strategy random|grid, seeded sub-RNGs)
  - evaluates each candidate through the shadow canary path
    (/api/world-model/navigator/shadow + shadow/active.json pointer)
  - applies hard guardrails (guardrails.json) before Pareto-frontier
    insertion in best_score.json v2
  - promotes winners through an A/B canary vs the incumbent, commits
    retrieval_config.ts on win, resets on loss
  - records append-only history + Evidence Fabric reports, and can
    auto-rollback on post-promotion recall regression

Failure semantics (REQ-40): the runner exits 2 with a distinct
`[ratchet] REFUSE signature=dirty-tree` marker when the checkout is dirty
(infra problem — do NOT retry blindly), and exits 1 with
`[ratchet] FAIL signature=<hash>` on guardrail/config-structure
RuntimeErrors. Two consecutive DAG runs with the SAME failure signature
indicate a stuck config/structure problem and should page via the existing
Airflow alerting (on_failure_callback below surfaces the task error; wire
it to the platform pager in the Airflow deployment).

Time budget (REQ-41): worst case = iterations(3) x candidates(4) x
(1 candidate eval + up to 2 canary evals) = ~36 evaluator invocations,
each bounded by benchmark size (5 queries) and p95 <= 3s. The runner also
enforces guardrails.iteration_time_budget_s (1500s) per iteration as an
early-stop, so 3 x 1500s = 4500s < the 2h execution_timeout with margin.

Requires on the worker: git checkout of the repo, Python 3.11+, network
access to EVAL_API_BASE, the repo checkout mounted so the dev server can
read workers/autoresearch/shadow/ for the shadow canary path, and
(optionally) WORLD_MODEL_EVIDENCE_SECRET for Evidence Fabric reporting.
"""

from datetime import datetime, timedelta

from airflow import DAG
from airflow.operators.bash import BashOperator

REPO_DIR = "/opt/feex/FeexSystems-Living-Intelligence-World"


def _alert_on_failure(context):
    """Surface runner failures to Airflow alerting.

    The runner prints `[ratchet] FAIL signature=<hash>` (exit 1,
    guardrail/config-structure) or `[ratchet] REFUSE signature=dirty-tree`
    (exit 2, dirty checkout). Two consecutive identical FAIL signatures
    indicate a stuck config/structure problem and should page — compare
    successive task logs in the platform alerting layer.
    """
    ti = context["task_instance"]
    print(f"[autoresearch] DAG task {ti.task_id} failed — check the ratchet "
          f"signature marker in logs; repeated identical signatures page.")


default_args = {
    "owner": "platform",
    "retries": 1,
    "retry_delay": timedelta(minutes=15),
}

with DAG(
    dag_id="autoresearch_world_model",
    description="Nightly AutoResearch flywheel ratchet over pgvector+graph hybrid retrieval",
    schedule="0 2 * * *",  # 02:00 UTC off-peak
    start_date=datetime(2026, 12, 1),
    catchup=False,
    max_active_runs=1,
    default_args=default_args,
    tags=["autoresearch", "world-model", "retrieval"],
) as dag:

    ratchet = BashOperator(
        task_id="ratchet_iteration",
        bash_command=(
            f"cd {REPO_DIR} && "
            "python workers/autoresearch/ratchet_runner.py"
            " --iterations {{ params.iterations }}"
            " --candidates-per-iteration {{ params.candidates_per_iteration }}"
            " --strategy {{ params.strategy }}"
            "{{ ' --seed ' ~ params.seed if params.seed is not none else '' }}"
        ),
        params={
            "iterations": 3,
            "candidates_per_iteration": 4,
            "strategy": "random",
            "seed": None,
        },
        # Hard caps: never let a runaway eval hold the slot overnight.
        # REQ-41: 3 iter x 1500s budget + canary/rollback overhead << 2h.
        execution_timeout=timedelta(hours=2),
        on_failure_callback=_alert_on_failure,
    )
