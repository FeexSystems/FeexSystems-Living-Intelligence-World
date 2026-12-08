# FeexSystems — Scale-Resilience Operator Runbook Index

Single entry point for HA/scale incident response. Cross-linked from
`deploy/postgres/RUNBOOK.md`, `deploy/nomad/README.md`, and the Nomad job
spec headers. Spec: `.claude/specs/scale-resilience/`.

## Runbook map

| Area | Doc / artifact |
| :--- | :--- |
| Postgres HA (Patroni, pgbouncer, PITR) | `deploy/postgres/RUNBOOK-HA.md` |
| Postgres single-node NVMe + pgBackRest | `deploy/postgres/RUNBOOK.md` |
| Redis Sentinel topology + keyspace | `deploy/nomad/README.md` (§ Redis keyspace) |
| GPU autoscaler semantics + override | `deploy/nomad/README.md` (§ GPU autoscaler) |
| Health/readiness contract | `server/routes/health.ts` (`/health/ready` `dependencies` block) |
| Redis failover drill | `scripts/redis-failover-drill.sh` |
| PG failover drill | `scripts/pg-failover-drill.sh` |

## Incident: GPU scale events

- **Symptom:** inference requests return `503 GPU_TIER_WARMING` +
  `Retry-After: 15`; `/health/ready` shows
  `gpustack.state = warming | scaled_to_zero`.
- **Check:** `nomad job status feex-scaler -verbose` for `SCALING_EVENT`
  JSON lines (`old_count → new_count`, signals, decision).
- **Scale stuck at 0 with queued jobs:** verify `feex-gpu` job is running
  (`nomad job status feex-gpu`), scaler Nomad token still valid
  (`feex/scaler/env`), and `GPUSTACK_BASE_URL` reachable from the API.
- **Manual override:** `nomad scale -count=N feex-gpu` or job-spec `count`
  change — autoscaler yields for one reconciliation window (2 ×
  `SAMPLE_INTERVAL`, default 30 s), then resumes (req. 15). Pin permanently
  via spec `count`. Disable entirely: `nomad job stop feex-scaler`.

## Incident: Postgres failover

- **Auto-failover:** Patroni promotes the sync standby within `ttl` 30 s +
  loop; pgbouncer `server_check_query` re-resolves in ~10 s. API keeps
  serving; `/health/ready` → `degraded` then `ready` — no restart (req. 21).
- **Verify:** `curl http://<leader>:8008/cluster`; `patronictl list`.
  `postgres.role` in `/health/ready` flips `replica → primary`.
- **Lag alerting:** warn >30 s replica lag; standby becomes ineligible at
  `maximum_lag_on_failover` = 32 MB (req. 22, 28).
- **Split-brain suspicion:** `patronictl pause` everywhere, inspect DCS,
  follow Patroni DR procedure — never `pg_ctl promote` manually.
- **Full detail:** `deploy/postgres/RUNBOOK-HA.md`.

## Incident: Redis failover

- **Symptom:** `/health/ready` → `redis.status = degraded`,
  `redis.failover = true` during the Sentinel promotion window; returns
  `ready` once the new master accepts writes. `unhealthy` only if no
  master for >10 s (req. 38).
- **Impact while degraded:** Bull workers reconnect via Sentinel; in-flight
  blocking commands retry per `maxRetriesPerRequest: null` semantics.
  Cache/rate-limit fall back to memory (sticky-degraded flag on
  `/health/capabilities`).
- **SSE fan-out:** pub/sub errors drop to `poll_only` automatically;
  `telemetry_fanout.status` on `/health/ready` reflects it (req. 45).
- **Drill:** `scripts/redis-failover-drill.sh` (writes result JSON under
  `deploy/redis/drills/`).

## Debugging: SSE fan-out

- Flag: `REDIS_FANOUT=on` required on EVERY `express-api` replica; off =
  today's single-replica poll behavior (default until soak passes).
- `/health/ready` → `telemetry_fanout.status`: `pubsub` | `poll_only` |
  `down`.
- Duplicates: impossible by design — `emitIfNew` dedups on
  `world_model_events.id` across pub/sub + poll paths (req. 41–42).
- Missed events during pub/sub outage: recovered by the retained DB poll
  (≤15 s interval when fan-out healthy, 3 s otherwise) — this is why the
  poll is never removed.
- Omni-command streams route via `wm:omni:<requestId>` channels — check
  the request id matches between publisher and subscriber.

## Per-step rollback (req. 54)

| Rollout step | Rollback |
| :--- | :--- |
| Redis HA | `nomad job stop feex-redis`; restore `redis-cache` task in `feex-core` from git history; point `REDIS_URL` back at single node; redeploy `feex-core` |
| SSE fan-out | Set `REDIS_FANOUT=off` in `feex/core/env` and `nomad job restart feex-core` — behavior identical to pre-fan-out |
| GPU autoscaler | `nomad job stop feex-scaler`; set `feex-gpu` spec `count` to desired static value |
| Postgres HA | Point `DATABASE_URL` back at direct PG (`postgres://…@<pg-primary>:5432/feex`); `nomad job stop feex-postgres` after verifying no dependents; Patroni `patronictl pause` first if mid-failover |
| Multi-replica API | `nomad scale -count=1 feex-core` (group `api`); keep `update.max_parallel = 1` for drain |
| Dynamic ports | Revert `port "api" {}` to `static = 8080` only if count stays 1 — static ports conflict at count > 1 |

## Drill log

| Date | Drill | Operator | Result | Notes |
| :--- | :--- | :--- | :--- | :--- |
| — | redis-failover | — | pending [LIVE-INFRA] | `scripts/redis-failover-drill.sh` |
| — | pg-failover | — | pending [LIVE-INFRA] | `scripts/pg-failover-drill.sh` |
| — | sse-soak count≥2 | — | pending [LIVE-INFRA] | 10-min exactly-once observation |
| — | gpu scale 0→N | — | pending [LIVE-INFRA] | `SCALING_EVENT` logs |
| — | readiness degradation | — | pending [LIVE-INFRA] | `/health/ready` during each drill |
