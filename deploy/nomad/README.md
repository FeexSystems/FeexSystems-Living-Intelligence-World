# FeexSystems Nomad job specs

Deploy/validate from repo root:

```bash
nomad job validate deploy/nomad/feex-core.nomad.hcl
nomad job run      deploy/nomad/feex-core.nomad.hcl
```

| Job | Purpose |
| :--- | :--- |
| `feex-core` | Caddy edge + Express API (`group "api"`) + Bull workers + Airflow scheduler |
| `feex-redis` | Redis Sentinel HA — 1 master + 2 replicas + 3 sentinel voters (Bull queues + cache + SSE pub/sub) |
| `feex-gpu` | GPUStack inference tier + Cog child-world models (`node.meta.gpu`) |
| `feex-scaler` | GPU autoscaler — periodic batch job driving `feex-gpu` counts via Nomad Jobs API |
| `feex-postgres` | Patroni-managed Postgres 15 + pgvector primary + sync standby (see `deploy/postgres/`) |
| `feex-metrics-scraper` / `feex-nomad-events` / `feex-collector` | Observability collectors |

## Redis keyspace / eviction decision (scale-resilience Open Q9 → resolved)

**Decision: ONE Sentinel-managed instance set, logical DB separation, GLOBAL
`maxmemory-policy noeviction`, `maxmemory 1gb`.**

| Logical DB | Contents | Eviction exposure |
| :--- | :--- | :--- |
| db0 | `bull:ai-requests:*`, `bull:evidence-ingest:*` | none — `noeviction` rejects writes at cap instead of dropping acknowledged jobs (req. 32/33) |
| db1 | `bull:security-scans:*` | none (same policy) |
| db2+ / default | cache, sessions, rate-limit counters | writes rejected at cap; `CacheService`/`RateLimitService` already fail soft (in-memory fallback) |
| pub/sub | `wm:telemetry`, `wm:omni:<requestId>` | not keyspace — fire-and-forget, cannot be evicted (req. 36) |

Rationale over two physical instances: one less failure domain to operate,
and `noeviction` only bites at the 1 GB cap — documented working set is
<600 MB (see Capacity). If cache pressure ever approaches the cap, split the
cache onto a dedicated instance (documented fallback) rather than
re-enabling `allkeys-lru`, which could evict Bull job keys.

App-side config (injected via `nomadVar "feex/redis/env"`):

```
REDIS_SENTINEL_MASTER=feex-redis-master
REDIS_SENTINEL_SENTINELS=<sentinel1>:26379,<sentinel2>:26379,<sentinel3>:26379
REDIS_PASSWORD=<data-node requirepass>
REDIS_SENTINEL_PASSWORD=<optional sentinel auth>
```

Bull clients (`server/lib/bull-redis.ts`) require `maxRetriesPerRequest:
null` — do NOT point Bull at the shared cache client.

## Postgres connection path (scale-resilience §4)

`DATABASE_URL` (in `feex/core/env`) should point at the pgbouncer service,
not Postgres directly:

```
DATABASE_URL=postgres://<user>:<pass>@feex-pgbouncer.service.consul:6432/feex
```

pgbouncer pools transaction-mode connections per node; Patroni promotes a
sync standby on failure and `server_check_query` re-resolves the primary
within ~10 s — no app restart needed (`connectDatabase()` is non-fatal,
`server/lib/database.ts`). Prisma's pool drops dead connections lazily on
next checkout; no code change required. Replica read pool:
`feex_replica` database alias in `pgbouncer.ini.tmpl`. See
`deploy/postgres/RUNBOOK-HA.md`.

## GPU scaler signals (task 3.1 findings)

- **Demand signal (authoritative for scale-UP):** Bull queue depth —
  `LLEN bull:ai-requests:wait` + `ZCARD bull:ai-requests:prioritized` +
  due-delayed `ZCOUNT`, plus `BULL_EXTRA_PREFIXES` for additional queues.
  `security-scan-queue` does NOT consume GPU inference directly (it runs
  its own scanners; only `ai-requests` jobs reach GPUStack providers), so
  its depth is excluded by default — add via `BULL_EXTRA_PREFIXES` if that
  changes.
- **Utilization signal (authoritative for scale-DOWN headroom):**
  GPUStack `GET /v1/metrics` (fallback `/api/v1/usage`); returns `null`
  when the endpoint is absent → queue-depth-only mode. **[LIVE-INFRA]**
  confirm the deployed GPUStack version exposes one of these shapes;
  the scaler already handles both plus total absence.
- Precedence: depth drives scale-up; utilization only trims headroom on
  scale-down decisions. Idle timer (≥10 min, default 15) gates
  scale-to-zero.

## GPU autoscaler manual-override semantics (req. 15)

`feex-scaler` reads the `feex-gpu` job `ModifyIndex` before every action. A
manual `nomad scale` or job-spec update bumps `ModifyIndex`; the scaler then
skips acting until one full reconciliation window (2 × `SAMPLE_INTERVAL`,
default 30 s) has elapsed, after which autoscaler authority resumes. To pin
a count permanently, update the job spec `count` — the scaler treats spec
counts as the new baseline only after the same window. Operators can also
`nomad job stop feex-scaler` (periodic batch) to disable entirely.

## Capacity assumptions (req. 55–56)

| Resource | Assumption | Bound |
| :--- | :--- | :--- |
| SSE connections | ≤500 concurrent per `express-api` replica; after fan-out the DB poll relaxes to 15 s → ~33 qps worst case | per-replica |
| Bull throughput | `ai-requests` concurrency 5/worker, ≤20 jobs/min sustained, ~30 s/inference → scale-up threshold `depth > 4` | — |
| Postgres | ~10–50 commits/s webhook-burst peak; sync replication standby sized same as primary | 1 standby |
| Redis | Bull retention ~150 jobs × 2–5 KB + cache ≤512 MB → `maxmemory 1gb` | 3 nodes × 1 GB |
| GPU | max 4 replicas (`GPU_MAX_REPLICAS`), scale-to-zero after 15 min idle | hard cap in scaler |

Cost ceilings: GPU ≤4 replicas, PG 1 standby, Redis 3×1 GB — the autoscaler
cannot exceed them without a manual job-variable override.

## Rollback (per rollout step — req. 54)

See `deploy/RUNBOOK-INCIDENTS.md` (scale-resilience runbook index) for the
full per-step rollback procedures.
