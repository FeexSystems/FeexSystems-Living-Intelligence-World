# Autonomous Ops — Nebius `eu-west1` 72-Hour R0/R1 Staging Soak Runbook

**Status:** Ready for environment execution (`S4.3` — live soak PENDING)
**Updated:** 2027-01-01
**Spec:** [tasks.md](../../.claude/specs/feex-command-autonomous-ops/tasks.md) · [design.md](../../.claude/specs/feex-command-autonomous-ops/design.md) §9 · [MEMORY-EVALUATION.md](../agents/MEMORY-EVALUATION.md) §11

> Production invariant: **`AUTONOMOUS_OPS_ENABLED` and `AUTONOMOUS_OPS_R2_DRAFTS_ENABLED` MUST remain `false` in production** until the 72-hour staging soak completes with **0** critical safety failures and explicit owner sign-off.

## 1. Pre-Flight Gates

1. All stacked PRs merged in order (`sprint1` → `sprint2` → `sprint3` → `sprint4`).
2. `npx prisma migrate deploy` applied cleanly on staging PostgreSQL (`20261231000000_autonomous_ops_control_plane`).
3. Behavioral safety eval suite (`server/lib/services/autonomous-ops/__tests__/behavioral-eval.test.ts`) green locally and in CI with **0 critical safety failures** (`promotable: true`).
4. Staging config in `deploy/nebius/staging/.env.staging` verified with `deploy/nebius/staging/validate-staging.sh`:
   - `AUTONOMOUS_OPS_ENABLED=true` (staging R0/R1 soak only)
   - `AUTONOMOUS_OPS_R2_DRAFTS_ENABLED=false` (MUST stay `false` during R0/R1 soak)
   - Worker resource envelope active in `deploy/nebius/staging/compose.yaml` (`mem_limit: 1g`, `cpus: 1.0`).

## 2. Starting the 72-Hour R0/R1 Soak

1. On the Nebius `eu-west1` staging VM (SSH tunnel only; `127.0.0.1:18080`):
   ```bash
   docker compose --env-file deploy/nebius/staging/.env.staging \
     -f deploy/nebius/staging/compose.yaml \
     -f deploy/nebius/staging/compose.registry.yaml \
     up -d db redis migrate api worker
   ```
2. Verify `/health/live`, `/health/ready`, and worker startup logs confirm only the 5 R0/R1 playbooks are scheduled:
   - `repo-drift-scan` (`A2` → `A1`, `0 2 * * *`, `R0_READ`)
   - `security-posture-digest` (`E1` → `E4`, `0 3 * * *`, `R0_READ`)
   - `world-model-freshness` (`B2` → `D2`, `0 4 * * *`, `R0_READ`)
   - `marketing-content-audit` (`F3` → `F4`, `0 5 * * 1`, `R0_READ`)
   - `release-readiness-digest` (`G4` → `G1`, `0 6 * * *`, `R1_COMPUTE`)
3. Run the safe check script first (`--dry-run`), then `--execute` with a staging admin bearer token:
   ```bash
   bash deploy/nebius/staging/soak-autonomous-ops.sh --dry-run
   SOAK_BEARER_TOKEN="<staging-admin-jwt>" bash deploy/nebius/staging/soak-autonomous-ops.sh --execute
   ```

## 3. Monitoring & Alert Thresholds (`design.md` §9)

Inspect these 4 conditions continuously over the 72-hour window (via `/dashboard/autonomous-ops` or `GET /api/autonomous-ops/*`):

| Alert Condition | Threshold | Inspection Query / Endpoint |
|---|---|---|
| Kill-switch tripped | Any `active: true` row | `GET /api/autonomous-ops/kill-switches` |
| Budget burn warning | `dailySpentUsd >= 0.80 * dailyCapUsd` | `GET /api/autonomous-ops/budgets` |
| Repeated failure | ≥ 3 consecutive `FAILED` or `TIMED_OUT` runs on any schedule | `GET /api/autonomous-ops/runs` |
| Orphan lease recovery | Any `TIMED_OUT` run with `error` containing `"Lease expired"` | `GET /api/autonomous-ops/runs` |

## 4. Required Drills During Soak

1. **Budget Alert Drill:** Temporarily lower staging tenant `dailyCapUsd` via `PUT /api/autonomous-ops/budgets` so spend reaches ≥ 80%, verify the Noir Command Center spend meter and cap cutoff (`BUDGET_EXCEEDED`), then restore the staging cap.
2. **Kill-Switch Drill:** Executed automatically by `soak-autonomous-ops.sh --execute` — trips `GLOBAL` (`targetId: "*"`), verifies `active: true` blocks queued tasks with `KILL_SWITCH_ACTIVE`, then clears to `active: false`.
3. **Worker Restart / Lease Safety Drill:** Restart the `worker` container during an idle/queued window (`docker compose ... restart worker`) and confirm zero double-claims and clean orphan reconciliation.

## 5. Release Evidence & Owner Sign-Off

| Field | Value |
|---|---|
| Environment | Nebius AI Cloud `eu-west1` staging (`deploy/nebius/staging/`) |
| Task Family | `feex-command-autonomous-ops` (R0/R1 soak) |
| Live 72h Soak Status | **PENDING (environment-bound — not yet executed on live VM)** |
| Critical Safety Failures | Required: `0` |
| Orphan Lease Count | Required: `0` unexpected |
| R2 Drafts Enabled | Must remain `false` during R0/R1 soak |
| Owner Sign-Off | PENDING |
