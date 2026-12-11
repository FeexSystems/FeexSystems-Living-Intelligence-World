# Postgres HA Runbook — Patroni + pgBackRest + pgbouncer (scale-resilience §4)

Scope: `feex-pg` Patroni cluster, 2 nodes (1 leader + 1 synchronous
standby, `count = 2` per design §4.1),
pgvector, pgBackRest stanza `feex` for WAL archive + PITR, pgbouncer
transaction pooling in front of each node.

## Topology

```
API / workers ──> pgbouncer:6432 (feex_primary) ──> node-local Postgres:5432
                    │
                    └─ replica pool feex_replica ──> pg-replica.service.consul
Patroni REST :8008 per node · DCS scope feex-pg
```

**DCS decision (task 4.2 / req. 16):** embedded etcd reachable at
`PATRONI_DCS_HOST` (default `etcd.service.consul:2379` — an-etcd-in-Nomad
sidecar or the cluster's existing etcd). Chosen over Consul-DCS because
Patroni's etcd implementation is the best-tested path and keeps the PG
fence independent of the service-discovery Consul; if the cluster already
runs a managed etcd, point `PATRONI_DCS_HOST` at it — no other change
needed.

Failover is a Patroni **switchover** (graceful) or automatic leader
loss detection (ttl 30 s, loop_wait 10 s, maximum_lag_on_failover 32 MB).
Committed transactions cannot be lost on planned switchover; unplanned
failover may lose at most the in-flight async-commit window — mitigated
by `synchronous_mode: true` + `synchronous_node_count: 1`, so the leader
blocks on the sync standby → RPO ≈ 0 for committed tx (req. 22).

## Normal operations

- **Check cluster**: `curl http://<leader>:8008/cluster` or `patronictl -c
  patroni.yml list`. Leader must show `Leader`, replicas `Sync standby`.
- **Check lag**: `/patroni` on each replica reports `lag` (bytes). Alert
  if > 64 MB sustained.
- **Backups**: pgBackRest `check`, nightly `backup --type=diff`, weekly
  `backup --type=full`. WAL archive-push happens on the leader only
  (Patroni callback keeps archive_command identical; pgBackRest targets
  the current primary via REST).
- **PITR**: `pgbackrest --stanza=feex restore --type=time
  --target="YYYY-MM-DD HH:MM:SS+00"` on a fresh node, then `patronictl
  reinit` if it should rejoin as replica.
- **pgvector**: `CREATE EXTENSION vector` once on the primary; WAL
  replicates it. Never create extensions on a replica.

## Failover drill (quarterly)

`scripts/pg-failover-drill.sh` — dry-run by default; set
`DRILL_EXECUTE=1` and the `PATRONI_*_REST` / `PGBOUNCER_TEST_DSN` envs to
actually promote a replica. Asserts <60 s cutover via pgbouncer
(`MAX_FAILOVER_SECONDS=60`). Logs `FAILOVER_DRILL` lines for audit.

## Incident: unplanned primary loss

1. Patroni detects leader loss within `ttl` (30 s), promotes the
   synchronous standby. Replicas rewind via `pg_rewind` (`use_pg_rewind:
   true`) or reinit if rewind fails.
2. Verify: `patronictl list` shows new `Leader`; pgbouncer
   `server_check_query` re-resolves within ~10 s.
3. API readiness: `/health/ready` reports `postgres: ok|degraded`
   (req. 27). During failover, expect a brief 503 window — clients retry.
4. Post-incident: run `pgbackrest check`, confirm archive continuity.

## Incident: split-brain suspicion

Patroni's DCS lock prevents two primaries. If two nodes both claim
`Leader`: immediately `patronictl pause` on all nodes, inspect etcd
session, and follow the Patroni disaster-recovery procedure before
unpausing. Never manually `pg_ctl promote` a replica.

## Replication-safety notes (req. 18)

- `deploy/postgres/postgresql.feex.conf` parameters are all
  replication-safe; the same set is mirrored in `patroni.yml`
  `postgresql.parameters`.
- `archive_mode`/`archive_command` are intentionally NOT static in the
  replica config — Patroni callbacks scope archiving to the leader.
- No `fsync=off` / `synchronous_commit=off` anywhere in this path.

## Env contract

| Var | Where | Purpose |
|-----|-------|---------|
| `DATABASE_URL` | `feex/core/env` nomadVar | `postgres://…@<pgbouncer>:6432/feex` |
| `REPLICATION_PASSWORD` | `nomad/jobs/feex-postgres` | streaming replication auth |
| `POSTGRES_PASSWORD` | `nomad/jobs/feex-postgres` | superuser auth |
| `PATRONI_DCS_HOST` | `nomad/jobs/feex-postgres` | etcd/Consul DCS endpoint |
| `pgbackrest_*` | `nomad/jobs/feex-postgres` | S3 repo credentials |
