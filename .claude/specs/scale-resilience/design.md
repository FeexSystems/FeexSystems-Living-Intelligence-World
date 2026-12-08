# Scale-Resilience — Design

**Spec:** scale-resilience
**Status:** done
**Updated:** 2026-12-07
**Owner:** Platform / SRE
**Last updated:** 2026-02-09
**Source of truth:** `.claude/specs/scale-resilience/requirements.md` (57 EARS requirements)

## 1. Overview

Today the production topology is single-instance end to end (`deploy/nomad/feex-core.nomad.hcl`: `count = 1` on every group; one Redis container with `allkeys-lru`; `deploy/nomad/feex-gpu.nomad.hcl`: one GPUStack task). This design adds four subsystems without violating the AGENTS.md invariants (evidence-first canonical data, non-blocking infra init, provider-neutral AI, 60 FPS client safeguards):

1. **GPU autoscaler** — a small custom control loop that reads Bull queue depth + GPUStack metrics and calls the Nomad Jobs API to set `feex-gpu` replica counts.
2. **PostgreSQL HA** — Patroni-managed streaming replication (primary + standby), with pgBackRest remaining the PITR floor.
3. **Redis HA** — Redis Sentinel (1 master + 1 replica minimum, ≥3 sentinels) for Bull compatibility.
4. **SSE fan-out** — Redis pub/sub bridge that turns the current per-replica DB poll into a canonical once-published-per-event broadcast, merged with the existing poll path under event-id dedup.

Plus cross-cutting readiness/degradation reporting in `server/routes/health.ts`.

**Design stance:** prefer Nomad-native mechanisms where they exist (service checks, dynamic ports, Nomad Variables, `nomad var`/Jobs API for scaling) and custom components only where the ecosystem has no fit (GPU autoscaler for a non-K8s orchestrator; Patroni has no Nomad-native equivalent). Every new component is defined as code under `deploy/` (req. 53).

## 2. Current-State Anchors

| Component | Today | File |
| :--- | :--- | :--- | 
| API replicas | `group "app" { count = 1 }`, static ports `api = 8080`, Caddy `API_UPSTREAM = "express-api.service.consul:8080"` | `deploy/nomad/feex-core.nomad.hcl:25-149` |
| Cache | single `redis:7-alpine`, `appendonly yes`, `maxmemory 512mb`, `allkeys-lru` | `feex-core.nomad.hcl:181-213` |
| GPU tier | `feex-gpu` groups `inference` + `child-models`, both `count = 1`, constrained to `node.meta.gpu = "true"` | `deploy/nomad/feex-gpu.nomad.hcl:38-165` |
| Postgres | bare-metal runbook (NVMe + pgBackRest stanza `feex`), no replication | `deploy/postgres/RUNBOOK.md`, `postgresql.feex.conf`, `pgbackrest.conf` |
| SSE stream | DB poll every 3 s against `world_model_events`, per-connection `sentIds` dedup, 25 s heartbeat, closes stream on DB error → client procedural fallback | `server/routes/world-model-telemetry-stream.ts` |
| Pub/sub | `redisPubSub` service exists (WS fan-out, origin-filtered, in-memory fallback) but is separate from the SSE route | `server/lib/services/redis-pubsub.service.ts` |
| Redis client | single `ioredis` client built from `REDIS_URL`, `lazyConnect`, `commandTimeout 3000`, `maxRetriesPerRequest 1`, retry stops after 2 attempts in dev | `server/lib/redis.ts:6-40` |
| Bull queues | `bull@4.12` (not BullMQ) — `AIQueueService` queue `ai-requests` with `removeOnComplete: 100`, `removeOnFail: 50`, `attempts: 3`, exponential backoff; processor concurrency 5 | `server/lib/services/ai-queue.service.ts:30-46,169` |
| Health | `/health`, `/health/ready`, `/health/live` probe `checkDatabaseHealth()` (`SELECT 1`) and `checkRedisHealth()` (`PING`) in parallel, no GPUStack check | `server/routes/health.ts` |
| AI gateway | `ai-gateway.service.ts` orders providers (Gemini/OpenAI/GPUStack/local) behind `breakerFor(providerId)` circuit breakers | `server/lib/services/ai-gateway.service.ts` |
| DB | Prisma, `connectDatabase()` non-fatal on failure | `server/lib/database.ts:20-27` |

## 3. GPU Autoscaler

### 3.1 Component choice — custom scaler service

**Decision: build a dedicated `feex-gpu-scaler` service** (small Node/Go binary, ~300 LOC) deployed as a Nomad **periodic batch job** or a singleton system job.

Alternatives considered:

| Option | Verdict |
| :--- | :--- |
| **Nomad-native autoscaler** | Does not exist. Nomad has no built-in HPA; the community Nomad Autoscaler (`hashicorp/nomad-autoscaler` ecosystem) is K8s-oriented and dead upstream. Rejected. |
| **KEDA / HPA** | Kubernetes-only; N/A to Nomad. Rejected (req. explicitly anticipates this). |
| **External autoscaler (e.g., run-house/autoscaler-cloud)** | Vendor/managed service; conflicts with self-hosted, cost-bounded posture (req. 56). Rejected. |
| **Custom scaler → Nomad Jobs API** | Fits: `feex-gpu` is already a Nomad job; scaling = `POST /v1/job/feex-gpu/scale` with `{Count, Target:{Group,Task}}`. ~300 LOC, auditable, runs as code. **Chosen.** |

### 3.2 Placement and lifecycle

- **Job spec:** `deploy/nomad/feex-scaler.nomad.hcl` — `type = "system"`, `periodic` is *not* used; a system job gives one scaler per eligible node. To avoid split-brain scale calls, the scaler runs with a leader-election-lite: it only acts when it wins a Redis lock key `feex:scaler:leader` (SET NX PX with TTL ≈ 2× sample interval). This reuses the HA Redis deployment (§5) — acceptable because the lock is advisory and scaler restarts are cheap.
- **Alternative placement (simpler, documented fallback):** a `type = "batch"` periodic job every 60 s on the `general` node class. Batch has no leader problem and is easier to audit in `nomad job history`. **Recommended default is the periodic batch job**; the system-job + Redis lock variant is documented for sub-30 s sample intervals (req. 4 allows 5–60 s).
- The scaler holds a Nomad ACL token scoped to `job scale` on `feex-gpu` only, injected via Nomad Variables (`feex/scaler/env`).

### 3.3 Signals

| Signal | Source | How |
| :--- | :--- | :--- |
| Bull queue depth | Redis | `LLEN bull:ai-requests:wait` + `bull:ai-requests:prioritized` zcard + delayed count, via the same ioredis config pattern as `server/lib/redis.ts`. Also watches `security-scan-queue` if that queue targets GPU inference (verify — see Open Questions). |
| GPUStack utilization | GPUStack HTTP API | `GET /v1/metrics` or `/api/v1/usage` on the `gpustack` Nomad service (service-discovery address). Fallback: GPUStack exposes OpenAI-compatible `/v1/models` only — if no metrics endpoint exists in the deployed GPUStack version, the scaler runs queue-depth-only and the deployment doc records the precedence rule as "queue depth only" (req. 3 satisfied by documented rule). |

**Precedence rule (documented in `deploy/nomad/README.md`):** queue depth is authoritative for *scale-up* (jobs waiting ⇒ capacity needed regardless of instantaneous utilization); GPUStack utilization is authoritative for *scale-down* (a replica is only counted as needed while utilization OR queue depth is above threshold). Weighting: `desired = ceil(pending_jobs / jobs_per_replica)` clamped by utilization headroom.

### 3.4 Algorithm

```
every SAMPLE_INTERVAL (default 15s, configurable 5–60s):
  acquire leader lock (or run unconditionally if batch mode)
  depth      = bull_queue_depth()         # waiting + prioritized + delayed-due
  util       = gpustack_utilization()     # 0..1, or null if endpoint absent
  current    = nomad job status feex-gpu group.inference Count
  desired    = compute_desired(depth, util, current)   # §3.5
  desired    = clamp(desired, min=0, max=MAX_REPLICAS=4)
  if desired > current and scale_up_rate_ok():
      nomad scale feex-gpu -count desired -target-group inference -target-task gpustack
      log SCALING_EVENT {ts, job, old, new, signals{depth,util}, actor:"autoscaler"}
  if desired < current:
      if below scale-down threshold continuously for IDLE_PERIOD (≥10min default):
          nomad scale ... desired (or 0)
          log SCALING_EVENT {..., actor:"autoscaler"}
```

- **`jobs_per_replica`:** configurable, default 2 (matches Bull concurrency 5 ÷ assumed ~2.5 in-flight per GPU worker — tune in live validation).
- **Scale-up rate limit (req. 9):** at most `min(2*current, current+2)` new replicas per interval.
- **Scale-to-zero (req. 7):** idle timer resets on any signal above threshold; default idle 15 min (≥10 min floor). While at 0, Bull jobs accumulate in Redis — nothing is dropped.
- **Bounds (req. 6, 56):** `min=0`, `max=4` default via job variable `gpu_max_replicas`; hard cap enforced in scaler regardless of signals.
- **Failed scale:** if the Nomad API call fails or the new count can't be placed (insufficient `node.meta.gpu` nodes), log `SCALE_FAILED` with reason and retry next interval with exponential backoff capped at 5 intervals; alert via structured log (req. 13).
- **Manual override (req. 15):** before each action the scaler reads the job's current `Status`/`ModifyIndex`; a `nomad scale` or spec update bumps `ModifyIndex`, which the scaler records as `last_manual_modify_index` and skips acting until one full reconciliation window (2 intervals) has elapsed, then resumes authority. Documented in runbook.

### 3.5 Scale-from-zero behavior (req. 10–12)

- When count = 0, `gpustack` service has no healthy allocations. `ai-gateway.service.ts` already treats provider failure via `breakerFor("gpustack")`; add a **distinct circuit state `warming`**: when GPUStack endpoint is absent AND Bull queue depth > 0, the breaker opens with reason `gpu-tier-scaled-to-zero` and callers receive `503 + Retry-After: 15` + error code `GPU_TIER_WARMING` rather than hanging. The Bull path already queues jobs, so queued `process-ai-request` jobs simply wait — FIFO order preserved by Bull's default wait-list semantics (req. 12). Priority is documented as Bull priority asc (high=1 first), matching `getPriorityValue`.
- First healthy replica: Nomad service check on `/v1/models` (30 s interval) gates traffic; Bull workers in `express-api`/`bullmq-workers` resume consuming automatically.

### 3.6 Observability (req. 5, 13, 14)

- Every decision emits one structured JSON log line (`SCALING_EVENT` / `SCALE_DECISION`) with `timestamp, job, group, old_count, new_count, signals {queue_depth, gpustack_util, current_replicas}, decision, actor`. Batch job logs land in `nomad job status -verbose` / alloc logs.
- Current replica count + per-replica health surfaced via existing Nomad service checks; `/health/ready` gains a `gpu` dependency block (§7) reporting `scaled_to_zero | warming | healthy | degraded`.
- Optional: scaler exposes `GET /metrics` (Prometheus text) when run as system job; batch mode logs only. Document which mode is deployed.

## 4. PostgreSQL High Availability

### 4.1 Topology decision — Patroni over raw streaming replication

**Decision: Patroni 3.x + etcd (or Consul) DCS, primary + 1 synchronous standby, deployed as two Nomad jobs.**

| Option | Verdict |
| :--- | :--- |
| Raw streaming replication + custom failover script | Reimplementing leader election, STONITH, rewind — error-prone. Rejected. |
| repmgr | Viable but less maintained than Patroni; weaker REST API for health. Rejected. |
| **Patroni** | Battle-tested, REST API (`GET /primary`, `GET /replica?lag=…`), raft/etcd DCS, handles pg_rewind, TLS, and pgBackRest `archive_command` coordination. **Chosen** (req. 16 "or equivalent consensus-based failover controller"). |

Concrete layout:

```
deploy/postgres/
  patroni.yml                 # Patroni config template (scope: feex-pg)
  etcd.nomad.hcl              # small etcd cluster job OR reuse existing Consul (see Open Q)
  feex-postgres.nomad.hcl     # Patroni primary/replica pods, count=2, per-DC constraint
  RUNBOOK.md                  # updated: streaming failover runbook added (§4.4)
```

- Two Nomad **allocations** in one `feex-postgres` job (count = 2), each running `patroni` container wrapping Postgres 15 + pgvector + pgBackRest. `patroni.yml`: `synchronous_mode: true`, `synchronous_node_count: 1`, `maximum_lag_on_failover: 33554432` (32 MB ≈ <60 s at expected write rate — tune in live validation), `ttl: 30`, `loop_wait: 10`.
- **Data volumes:** `host` volumes at `/nvme/pgdata` per node (existing layout) — requires ≥2 PG-capable nodes; `count=2` with `constraint` on a `node.meta.postgres = "true"` meta label. If only one PG-capable node exists today, the standby runs on the second node with the volume on that node's NVMe — **live-infra dependency**, see §8.
- **pgvector + tuning (req. 18):** standby replays identical postgresql.conf; `postgresql.feex.conf` parameters are all replication-safe (verify `synchronous_commit`, remove any `fsync=off`-class dev settings — none present). pgvector `CREATE EXTENSION` replicates via WAL — no standby-side action.
- **pgBackRest (req. 19):** `archive_command` runs on whichever node is leader — Patroni's `postgresql.parameters` includes `archive_command`/`archive_mode` managed via `patroni` callbacks; stanza `feex` `pg1-path` points at the Patroni PGDATA. Only the **primary** archives (Patroni enforces `archive_command` only on leader via `archive_mode=on` + `restore_command` on replicas; pgBackRest `check` runs against primary's REST endpoint). After failover, the new primary resumes archiving — WAL archive gap on old primary is covered by replica WAL replay. `pgbackrest --stanza=feex check` MUST be re-run post-failover (runbook step).
- **Secrets:** pgBackRest S3 creds + Patroni DCS token via `nomadVar "feex/postgres/env"` — same pattern as existing templates.

### 4.2 App connection handling (req. 20–21)

- **Connection string:** `DATABASE_URL` points at Patroni's REST-API-driven endpoint, NOT a fixed host. Two options:
  - **(a) Patroni `patronictl`-free HAProxy/`pgbouncer` in front:** a `pgbouncer` Nomad task (transaction pooling, `server_check_query`, `server_listen_addr`) whose `server` list is a **single DNS name** resolved via Caddy/Consul template that watches Patroni REST `/cluster` and rewrites the upstream to the current leader. This is the chosen approach — it gives req. 20 "reconnects without manual DNS edits" and absorbs failover at the pooler.
  - **(b) Prisma multi-host:** Prisma supports comma-separated hosts with failover for Postgres, but only for read replicas semantics and no write-failover — insufficient alone. Documented as fallback.
- **Express behavior (req. 21):** Prisma's pool drops dead connections on error; add `connection_limit` + Prisma `$connect` retry already non-fatal (`connectDatabase` logs warn, doesn't throw). During failover window in-flight queries may throw `P1001`/`57P01` — routes return 5xx but process stays up; next request hits pgbouncer → new primary. **No restart required.** A `pg_advisory`-style reconnect is unnecessary — Prisma reconnects lazily per query.
- **Service discovery:** `express-api`'s `DATABASE_URL` env switches from `<pg-host>` to `pgbouncer.service.consul:6432` (or Nomad alloc DNS). Health check for PG inside `/health/ready` queries `SELECT pg_is_in_recovery()` via the pooler; `pg_isready` Nomad check targets the pgbouncer HTTP/TCP check, and Patroni REST `/primary` health is a separate check on the `feex-postgres` job itself.

### 4.3 RPO/RTO (req. 22–24)

- **Sync replication** chosen: RPO ≈ 0 committed-transaction loss on standby promotion (bounded by `maximum_lag_on_failover`; failover is *refused* by Patroni if lag exceeds it, falling back to async-promote with logged warning → documented degraded mode). RPO target ≤60 s satisfied with margin.
- **RTO ≤5 min budget:** detection (`ttl 30s` + Patroni loop) ~30–60 s; promotion ~5–10 s; pgbouncer server re-resolution ~10 s (Consul watch interval); Prisma reconnect on next query immediate; Nomad service check flip ~15 s. Total ~1.5–2 min typical, 5 min worst case. Documented in runbook.
- **PITR floor unchanged:** `pgBackRest` stanza `feex` remains for logical corruption/total loss. Runbook explicitly partitions failure classes (§4.4).

### 4.4 Runbook additions (req. 25–28)

New `deploy/postgres/RUNBOOK-HA.md` (linked from `RUNBOOK.md` header) covering:

1. **Failover trigger criteria:** Patroni auto-failover (primary unhealthy > ttl) vs manual `patronictl failover` vs PITR restore.
2. **Manual failover procedure:** `patronictl -c patroni.yml failover --candidate <replica>` → verify `/primary` REST → `pgbackrest --stanza=feex check` → confirm pgbouncer re-resolution → smoke `SELECT 1` + World Model read.
3. **Promotion verification:** `SELECT pg_is_in_recovery()` = false on new primary; `pg_stat_replication` shows standby streaming.
4. **Replica rejoin/rebuild:** failed node rejoins via `pg_rewind` (Patroni automatic when `use_pg_rewind: true` + wal_log_hints); full rebuild = `patronictl reinit <member>`.
5. **pgBackRest re-validation:** stanza check + `info` archive continuity across failover boundary.
6. **Which failures map where:** node loss → streaming failover; logical corruption/WAL damage → PITR restore; total cluster loss → PITR restore to fresh NVMe.
7. **Lag observability:** Patroni REST exposes `/replica?lag=` and `/metrics` (Prometheus); alert threshold documented (lag > 30 s warns, > `maximum_lag_on_failover` marks standby ineligible — req. 28). Scrape via existing monitoring stack or Nomad periodic check; `/health/ready` reports `postgres.replica_lag_seconds` degraded field.

**Dry-run requirement (req. 26):** scripted `scripts/pg-failover-drill.sh` kills the primary alloc (`nomad alloc stop`), times promotion→first successful `SELECT`, writes result JSON to `deploy/postgres/drills/`. Run ≥1×/release; recorded in runbook log table.

## 5. Redis High Availability for Bull

### 5.1 Topology decision — Sentinel, not Cluster

**Decision: Redis Sentinel — 1 master + 1 replica + 3 sentinels** (minimum viable HA; 1 replica chosen over 2 for cost bound req. 56; replica count configurable).

| Option | Verdict |
| :--- | :--- |
| **Redis Cluster** | Bull 4.x does not officially support Cluster; key-prefix hashing across hash slots breaks `BRPOPLPUSH`/Lua scripts Bull relies on for atomic job moves. BullMQ added partial Cluster support but this repo uses `bull@4.12.2` (`ai-queue.service.ts:1`). Multi-key ops (`MULTI`, Lua) fail `CROSSSLOT`. **Rejected** — req. 30/31 anticipated this. |
| **Sentinel** | Bull explicitly supports Sentinel via `redis: { sentinelMasterName, sentinels: [...] }` or `ioredis` `sentinel` options; blocking commands re-issue against promoted master transparently (ioredis resubscribes). **Chosen.** |

### 5.2 Nomad design

New file `deploy/nomad/feex-redis.nomad.hcl` (replaces the `data` group `redis-cache` task in `feex-core.nomad.hcl` — the old task is removed in the same change to avoid dual masters):

```
job "feex-redis"
  group "sentinel" { count = 3 }   # node.class=general, spread via constraint/affinity
    task "redis-sentinel" { image = redis:7-alpine; args = sentinel.conf }
  group "data" { count = 2 }
    task "redis-master"  { image = redis:7-alpine; args = redis-master.conf }   # preferred via service weight
    task "redis-replica" { image = redis:7-alpine; args = redis-replica.conf }
```

- Simpler alternative kept in doc: **3 identical `redis` tasks each running both `redis-server` + `redis-sentinel`** (sentinel monitors peers). Sentinel needs ≥3 voters for quorum — use 3 data nodes each with a sentinel sidecar, master+replica roles assigned by sentinel failover not by static config. **This "3-node sentinel" layout is recommended** (self-healing quorum, no separate sentinel tier): each node runs `redis-server` (one elected master by sentinel, others replicas via `replicaof` managed by sentinel) + `redis-sentinel` monitoring the other two. Nomad `count = 3`, `constraint` spread across failure domains.
- **Config split (req. 32):** two logical DBs on the same instance set:
  - `db 0` → Bull queues + sessions (noeviction: change `maxmemory-policy` to `noeviction` for queue keys)
  - `db 1` → cache/query-cache (allkeys-lru OK)
  - pub/sub channels for SSE fan-out use **sharded-free plain channels** — pub/sub messages are not persisted and cannot evict; still isolated by channel prefix `wm:telemetry` (§6).
  - Implement via two `ioredis` connections with `db` option OR separate Redis instances if memory pressure demands — decision: same instance, `db` separation + `noeviction` globally (cache eviction loss is acceptable; queue loss is not). `maxmemory` raised to 1 gb with documented bound (req. 56).
- **AOF (req. 33):** `appendeverysec yes`, `appendfsync everysec` (≤1 s loss window), `auto-aof-rewrite-percentage 100`. RDB snapshot kept as secondary. `appendonly yes` already set in current spec — preserved.
- **Service discovery:** a Nomad service `redis-sentinel` exposing the sentinel port; app connects to **any sentinel address** and discovers master — `REDIS_URL`/env changes from `redis://host:6379` to sentinel config: `REDIS_SENTINEL_MASTER=mymaster`, `REDIS_SENTINEL_SENTINELS=host1:26379,host2:26379,host3:26379`. `server/lib/redis.ts` `createRedisClient` gains a sentinel branch (ioredis `new Redis({sentinels, name, role:'master'})`) while keeping the single-node path for dev/`docker-compose.yml` unchanged.

### 5.3 Bull client changes (req. 30–31)

- `ai-queue.service.ts` `new Bull('ai-requests', { redis: ... })`: Bull 4 accepts `createClient` factory — supply `() => new Redis(sentinelOpts)` per Bull docs for Sentinel; for plain URL mode unchanged. Blocking commands (`BRPOPLPUSH` used internally by Bull's `Queue.prototype.process`) work over ioredis sentinel connections — ioredis re-issues on reconnect. `maxRetriesPerRequest: null` is **required** for Bull blocking clients — current `server/lib/redis.ts` sets `maxRetriesPerRequest: 1` which Bull docs warn breaks under failover; Bull gets its own client factory so this doesn't leak into cache client.
- `security-scan-queue.service.ts` and any other Bull queues get the same factory (shared helper `server/lib/bull-redis.ts`).
- **Job survival (req. 34–35):** on master failover, acknowledged jobs in `wait`/`delayed`/`prioritized` are in AOF → replica; in-flight `active` jobs on dead workers are recovered by Bull stalled-job checker (`stalledInterval` default 30 s) on surviving workers. `removeOnComplete:100`/`removeOnFail:50` retained; document that completed-job history is capped (post-failover reconciliation limited to last 50 failures — req. 35 satisfied, increase `removeOnFail` to 200 recommended).
- **Blocking-command caveat documented:** ioredis sentinel `role:'master'` for writes; Bull needs master for `add` and workers block-read from master too (Bull reads from master by design) — sentinel `role` for the blocking client is `master`; replica reads not used.

### 5.4 Observability (req. 36–38)

- Sentinel emits `+switch-master`, `+slave-reconf-done` events to its log; Nomad alloc logs capture them (req. 37). App-side: ioredis `'reconnecting'`/`'error'` events logged (credentials already redacted pattern in `redis.ts:30`).
- `/health/ready` Redis block reports: `healthy | degraded(failover_in_progress) | unhealthy` — determined by sentinel `role`/`master_link_status` + a `WAIT`/write probe with short timeout. During failover window (~seconds) report `degraded` not `unhealthy` so Nomad doesn't flap allocations; only `unhealthy` if no master reachable for >10 s (req. 38).
- Pub/sub isolation: SSE fan-out channel `wm:telemetry` + omni `wm:omni:<requestId>` use the same Redis but pub/sub has no keyspace eviction interaction; document channel-prefix convention (req. 36).

## 6. SSE Fan-Out Under Multi-Replica API

### 6.1 Design — hybrid pub/sub + DB-poll merge

The current implementation (`world-model-telemetry-stream.ts`) polls `world_model_events` every 3 s per connection. With N replicas, every replica polls the same table — wasteful but not incorrect *per connection* (each connection has its own `sentIds`). The actual problems at N>1: (a) DB poll load multiplies, (b) events arrive up to 3 s late, (c) no cross-replica coordination needed for correctness today since dedup is per-connection — **but** the spec mandates a canonical publish-once fan-out (req. 39) to bound DB load and latency.

**Chosen design: Redis pub/sub bridge + retained DB poll as backstop.**

```
world_model_events INSERT (webhook/sync writer)
        │
        ├─(existing)─► DB row committed  ── canonical source of truth
        │
        └─(new)─────► publisher hook NOTIFYs Redis PUBLISH wm:telemetry <eventRowJSON>
                              │
              ┌───────────────┼───────────────┐
              ▼               ▼               ▼
        replica A         replica B       replica C
        SSE client 1      SSE client 2    (no clients → drop)
              │               │
              └─ per-connection sentIds dedup on event.id (req. 42)
              └─ poll path still runs every 3s as catch-up/backstop (req. 45)
```

- **Publisher:** wherever `world_model_events` rows are inserted today (webhook receiver `server/routes/world-model.ts` / sync services), add `redisPubSub.publish('wm:telemetry', row)` *after* commit — fire-and-forget (req. 45). The payload is the same row → evidence invariant preserved (req. 40). Alternatively a Postgres `LISTEN/NOTIFY` trigger publishes to a NOTIFY channel that one designated path forwards to Redis — chosen only if insert sites are too scattered; **decision: application-level publish at the known insert sites** (fewer moving parts; enumerate sites during implementation — see Open Questions).
- **Subscriber:** each `express-api` replica holds one ioredis **subscriber connection** (separate from the publisher client — ioredis subscribes dedicate the connection). On `message` on `wm:telemetry`, look up local SSE client registry `Map<connectionId, handler>` and push the frame. Connections register/unregister on `req.on('close')`.
- **Dedup (req. 41–42):** per-connection `sentIds` already exists; extend it to record ids seen via *either* path. Pub/sub path and poll path both funnel through `emitIfNew(row)` which checks `sentIds` before write → exactly-once per connection by `world_model_events.id`, including across the transition where a replica's subscriber reconnects mid-stream.
- **Tail-prime (req. 43):** on connect, run the existing `pollOnce()` prime exactly once (marks recent ids in `sentIds`); pub/sub messages arriving during prime are deduped by id — no double-emit, no replay of pre-connect events.
- **Heartbeat (req. 46):** unchanged — per-connection `setInterval` on the holding replica; never published.
- **Redis failure degradation (req. 45, 49):** if pub/sub publish/subscribe errors, the route logs once and continues on poll-only mode — identical to today's behavior; `/health/ready` reports `telemetry_fanout: degraded`. On Redis *hard* failure the existing catch closes the stream → client procedural fallback (AGENTS.md-sanctioned). In-flight unpublished events during a pub/sub outage are recovered by the poll path within ≤3 s + merge dedup — **this is why the poll path is retained rather than replaced**.
- **`redis-pubsub.service.ts` reuse:** the existing service is WS-oriented (origin-filtered broadcast). The SSE bridge needs *no* origin filter (every replica should receive every event) — implement a thin dedicated `worldModelEventBus` in `server/lib/world-model/` rather than contorting the WS service; document the relationship.

### 6.2 Omni-command stream (req. 44)

`/api/world-model/omni-command/stream` is **request-scoped** (reasoning trace for one command), not broadcast. Design: publish trace frames to channel `wm:omni:<requestId>`; the replica that *received* the POST holds the SSE connection and subscribes to that channel; the executing replica (same process today — omni executes in-request) publishes frames as they occur. If execution ever moves off-replica (queue), the request-id channel routes correctly. Since today execution is synchronous in the same process, the change is: wrap `send()` to also `publish` when `REDIS_FANOUT=on`, and subscribe on connect — cheap insurance for future worker offload, satisfies req. 44's "same fan-out mechanism" with documented request-id routing.

### 6.3 Edge / deploy behavior (req. 47–48)

- **Caddy:** `API_UPSTREAM` must resolve to *all* `express-api` allocations. Nomad DNS returns all healthy alloc IPs for `express-api.service.consul`-style names only under Consul; under pure-Nomad provider, use Caddy's `dynamic upstreams` via `reverse_proxy` with `lb_policy` — practical approach: point `API_UPSTREAM` at a **Consul prepared-query/DNS** if Consul is deployed alongside Nomad (verify cluster topology — Open Question), else run a tiny `caddy` `dynamic` config reloaded by Nomad template watching `nomad service` allocations. **Live-infra validation required** — flag explicitly.
- **Ports (req. 48):** `count`-aware: change `port "api" { static = 8080 }` to `port "api" {}` (dynamic) — Caddy discovers via service discovery, not static port; `static` ports conflict at count>1 on the same node and even across nodes are wasteful. `http`/`https` stay static on the single `caddy-edge` task.
- **Rolling deploys:** Nomad default `update { max_parallel = 1 }` drains one alloc at a time; SSE connections on the drained alloc die → client reconnects (existing client retry) → lands on healthy replica → re-primes tail (≤12 events). Document: no connection migration; at-least-once-across-reconnect with dedup on client side is client's existing contract. Acceptable per req. 47 ("SHALL NOT terminate solely because replica is drained" — interpret as: drain shouldn't *target* SSE conns; in practice Nomad kills the alloc. Mitigation: `update { stagger, min_healthy_time, healthy_deadline }` + document reconnect expectation; true connection draining requires a preStop hook — out of scope, note as limitation).

## 7. Health / Readiness / Degradation (req. 49–52)

`server/routes/health.ts` changes:

- **`/health/ready` response** gains per-dependency detail:
  ```json
  { "status": "ready|degraded|not_ready",
    "dependencies": {
      "postgres":  { "status": "healthy|degraded|unhealthy", "role": "primary|replica|unknown", "replica_lag_seconds": null },
      "redis":     { "status": "...", "mode": "sentinel|standalone", "failover": false },
      "gpustack":  { "status": "...", "state": "healthy|warming|scaled_to_zero|unreachable" },
      "telemetry_fanout": { "status": "pubsub|poll_only|down" }
    } }
  ```
- **Readiness semantics:** `ready` = postgres writable-path OK (via pgbouncer `SELECT 1` + `pg_is_in_recovery()=false` reachable) AND redis master reachable AND (gpustack healthy OR scaled_to_zero treated as *degraded-but-ready* — API can serve non-AI routes; GPU warming is a degraded dependency, not unreadiness). Redis failover window → `degraded` (200 with degraded flag? or 503?). **Decision:** keep HTTP 200 for `degraded`, 503 only for `not_ready` — prevents Nomad flapping during sub-minute failovers (req. 38, 51). Nomad check `path=/health/ready` tolerates 200; add a second check path `/health/ready?strict=1` returning 503 on degraded for operators who want strict mode. Document.
- **Timeout budget:** each probe wrapped in `Promise.race` with 2 s timeout (existing checks are quick but Prisma first-connect can stall); `/health/live` stays dependency-free (req. 51).
- **Non-blocking init (req. 52):** `server/index.ts` startup unchanged — `connectDatabase()` already non-fatal; new sentinel/pubsub clients created lazily with `lazyConnect` (existing pattern). GPUStack probe cached 10 s, never awaited at boot.
- **Evidence-first (req. 49):** fan-out carries DB-row payloads only; on total Redis+DB loss the stream closes → client procedural fallback — already labeled `simulated:false`→fallback path is client's clearly-labeled procedural feed (existing contract, `world-model-telemetry-stream.ts:14`). Degraded states emit `degraded:true` annotation in health JSON, never fabricated events.
- **Provider neutrality (req. 50):** autoscaler talks to Nomad + Redis + GPUStack metrics endpoint only; `aiService`/`ai-gateway` provider ordering untouched; `warming` state is provider-agnostic (any provider reporting "tier at zero" maps to same breaker state).

## 8. Deployment / Rollout Order

1. `feex-redis.nomad.hcl` + `server/lib/redis.ts` sentinel branch + bull client factory → deploy Redis HA first (queue durability is prerequisite for everything else).
2. `feex-postgres.nomad.hcl` + pgbouncer + `DATABASE_URL` cutover → PG HA (longest lead time: needs 2nd PG node + NVMe).
3. `worldModelEventBus` + telemetry-stream changes → enable `REDIS_FANOUT=on` → scale `express-api` count to 2.
4. `feex-scaler.nomad.hcl` + GPUStack metrics check → autoscaler last (it depends on Bull depth in HA Redis and GPUStack service discovery being stable).
5. Caddy upstream discovery fix lands with step 3 (required for count>1).

Each step has a rollback: revert Nomad job count/spec, `REDIS_FANOUT=off`, `DATABASE_URL` back to direct PG, disable scaler (`nomad job stop feex-scaler` or scale job periodic to never) — req. 54 documented per-step in runbook.

## 9. Requirement → Design Map

| Req | Design element |
| --- | --- |
| 1–5 (signals) | §3.3 scaler: Bull `LLEN`/`ZCARD` + GPUStack `/v1/metrics`; §3.6 structured `SCALING_EVENT` logs + Nomad checks |
| 6–9 (bounds) | §3.4 algorithm: min 0 / max 4, idle ≥10 min, rate limit `min(2×, +2)`, precedence rule documented |
| 10–12 (scale-from-zero) | §3.5 `GPU_TIER_WARMING` breaker state, `503+Retry-After`, Bull FIFO/priority order |
| 13–15 (observability/manual) | §3.4 `ModifyIndex` manual-override window; §3.6 logs |
| 16–21 (PG HA) | §4.1 Patroni primary+sync standby; §4.2 pgbouncer + lazy Prisma reconnect |
| 22–24 (RPO/RTO) | §4.1 sync replication, `maximum_lag_on_failover`; §4.3 budget table; pgBackRest retained |
| 25–28 (runbook) | §4.4 `RUNBOOK-HA.md` + `pg-failover-drill.sh` + lag metrics via Patroni REST |
| 29–33 (Redis HA) | §5.1 Sentinel choice rationale; §5.2 3-node sentinel job, db0/db1 split, AOF everysec |
| 34–36 (job survival) | §5.3 Bull stalled recovery, retention settings, channel isolation |
| 37–38 (Redis obs) | §5.4 sentinel event logs, degraded-vs-unhealthy readiness |
| 39–43 (fan-out) | §6.1 publish-once + per-connection `sentIds` dedup + retained poll backstop |
| 44 (omni stream) | §6.2 request-id channel `wm:omni:<requestId>` |
| 45–46 (pub/sub semantics) | §6.1 fire-and-forget + poll merge; per-connection heartbeats |
| 47–48 (edge) | §6.3 dynamic ports, Caddy multi-upstream (live-validation flagged) |
| 49–52 (cross-cutting) | §7 degraded-but-200 readiness, per-dependency status, lazy clients |
| 53–57 (ops) | §8 rollout order, §4.4/§5.4 runbooks, capacity assumptions below |

## 10. Capacity Assumptions (req. 55–56)

- **SSE connections:** target ≤500 concurrent per replica; each connection = 1 ioredis subscriber share (one subscriber conn per replica, demuxed locally) + ~3 s poll query per connection today → **after fan-out, poll interval can rise to 15 s** since pub/sub is primary path; poll retained as backstop only when pub/sub healthy. DB load: 500 conns × poll/15 s ≈ 33 qps worst case — fine for PG.
- **Bull throughput:** `ai-requests` concurrency 5/worker; assume ≤20 jobs/min sustained → 1 GPU replica handles ~2 jobs/min at 30 s inference → scale-up threshold `depth > 4`.
- **PG write rate:** webhook bursts ~10–50 commits/s peak; sync replication handles trivially; standby sized same as primary per req. 56 cost note (could use smaller standby — document option, default same-size for failover fidelity).
- **Redis memory:** Bull job payloads ~2–5 KB × retention (150 jobs) ≈ <1 MB working set + cache ≤512 MB → `maxmemory 1gb`, `noeviction` on db0, `allkeys-lru` on db1.
- **Cost bounds:** GPU max 4 replicas × ~1 GPU each; PG standby 1×; Redis 3× ~1 GB — documented ceilings; autoscaler cannot exceed without manual job-var override.

## 11. Live-Infra Validation Required vs Code-Complete

**Code-complete in repo (implementable + unit-testable now):**
- `server/lib/redis.ts` sentinel branch + `server/lib/bull-redis.ts` factory
- `ai-queue.service.ts` / `security-scan-queue.service.ts` client factory swap
- `worldModelEventBus` + `world-model-telemetry-stream.ts` fan-out + dedup merge
- `omni-command` stream publish wrapper
- `health.ts` per-dependency degraded reporting + timeouts
- `ai-gateway` `warming` breaker state + `GPU_TIER_WARMING` error contract
- Nomad job specs: `feex-redis.nomad.hcl`, `feex-postgres.nomad.hcl`, `feex-scaler.nomad.hcl`, `feex-core.nomad.hcl` edits (dynamic ports, remove `data` group)
- `deploy/postgres/patroni.yml`, `RUNBOOK-HA.md`, `scripts/pg-failover-drill.sh`, `scripts/redis-failover-drill.sh`
- `docker-compose.yml` local-dev equivalents (sentinel via `redis-sentinel` service or documented single-node dev mode)

**Requires live infrastructure (cannot be verified in this repo):**
- GPUStack metrics endpoint existence/shape (`/v1/metrics` vs `/api/v1/usage`) — determines whether scaler is dual-signal or queue-only
- Whether a second PG-capable node with NVMe exists (constraint `node.meta.postgres`)
- Whether Consul runs alongside Nomad (determines Caddy upstream discovery mechanism — Nomad-native DNS vs Consul catalog)
- Actual Bull blocking-command behavior across a real sentinel failover (needs the scripted drill)
- Patroni DCS choice: embedded etcd-in-Nomad vs existing Consul — depends on cluster inventory
- SSE connection counts / soak test (10-min, count≥2) per acceptance criteria

## 12. Risks / Open Questions

1. **Bull + Sentinel blocking commands:** ioredis sentinel clients re-issue `BRPOPLPUSH` on reconnect, but Bull's `stalledInterval` checker and `Queue.prototype.whenCurrentJobsFinished` have edge cases during failover — **must be validated by `redis-failover-drill.sh`** before declaring req. 34 met.
2. **Caddy upstream discovery:** pure-Nomad service discovery doesn't give Caddy a DNS name that returns all alloc IPs the way Consul does. Options: (a) Consul already present → use it; (b) Caddy `dynamic` config + Nomad template; (c) run a lightweight `fabio`/`traefik`-style LB. **Blocking decision for req. 47.**
3. **GPUStack metrics availability:** if the deployed GPUStack version lacks a metrics API, scaler runs queue-depth-only — req. 3 satisfied via documented precedence but req. 2's "when available" clause means we should file/verify GPUStack version.
4. **`security-scan-queue` GPU dependency:** does the security scanner consume GPU inference? If yes its queue depth should feed the scaler too — verify queue→provider mapping.
5. **Postgres insert-site enumeration for pub/sub publish:** need to grep all `world_model_events` INSERT sites (webhook route, sync services, evidence notarization) to place publishers — implementation task, listed in §6.1.
6. **Patroni REST exposure:** pgbouncer needs Patroni `/cluster` watch — expose Patroni REST on a Nomad service port with ACL; alternatively use `patronictl`-free Consul-template. Detail for implementation.
7. **`static` port removal risk:** changing `port "api"` from static to dynamic affects any hardcoded `localhost:8080` dev/prod references — grep before change.
8. **Sentinel quorum during rolling deploys:** 3-node sentinel with `count=3` + Nomad `max_parallel=1` updates keeps quorum; document `min_healthy_time` to avoid sentinel split-brain during deploys.
9. **`maxmemory-policy` conflict:** current single Redis uses `allkeys-lru` globally; switching to `noeviction` for db0 means cache db1 also becomes noeviction unless we split instances — **reconsider: two Redis instances (cache + queue) may be cleaner than db split.** Open question for implementation; both satisfy req. 32.
