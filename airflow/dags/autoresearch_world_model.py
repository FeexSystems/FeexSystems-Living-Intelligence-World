"""
AutoResearch World Model DAG — nightly retrieval ratchet.

Runs workers/autoresearch/ratchet_runner.py off-peak (02:00 UTC) with
strict compute/time caps. Each run:
  - branches autoresearch/<timestamp>
  - mutates workers/autoresearch/retrieval_config.ts
  - scores via evaluator.py against the live Navigator endpoint
  - commits wins to git + Evidence Fabric, reverts regressions

Requires on the worker: git checkout of the repo, Python 3.11+, network
access to EVAL_API_BASE, and (optionally) WORLD_MODEL_EVIDENCE_SECRET for
Evidence Fabric reporting.
"""

from datetime import datetime, timedelta

from airflow import DAG
from airflow.operators.bash import BashOperator

REPO_DIR = "/opt/feex/FeexSystems-Living-Intelligence-World"

default_args = {
    "owner": "platform",
    "retries": 1,
    "retry_delay": timedelta(minutes=15),
}

with DAG(
    dag_id="autoresearch_world_model",
    description="Nightly AutoResearch ratchet over pgvector+graph hybrid retrieval",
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
            "python workers/autoresearch/ratchet_runner.py --iterations {{ params.iterations }}"
        ),
        params={"iterations": 3},
        # Hard caps: never let a runaway eval hold the slot overnight.
        execution_timeout=timedelta(hours=2),
    )
