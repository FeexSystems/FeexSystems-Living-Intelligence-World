# Scale-Resilience — Requirements

**Spec:** scale-resilience
**Status:** done
**Updated:** 2026-12-07
**Owner:** Platform / SRE
**Last updated:** 2026-02-09

## 1. Overview

The FeexSystems production stack is deployed on Nomad (`deploy/nomad/feex-core.nomad.hcl`, `feex-gpu.nomad.hcl`) with a single-instance topology: one Express process, one Redis instance, one PostgreSQL instance (pgBackRest archiving only — no replication), and one GPUStack task. This spec defines the requirements needed to make the platform resilient to node loss, bursty AI inference load, and horizontal scaling of the API tier, while preserving the evidence-first and provider-neutral principles stated in `AGENTS.md`.

## 2. Scope

In scope:

- GPU tier autoscaling driven by Bull queue depth and/or GPUStack utilization, including scale-to-zero and bounded replica counts.
- PostgreSQL high availability: streaming replication or Patroni-based failover, RPO/RTO targets, and a tested failover runbook complementing the existing pgBackRest PITR procedure (`deploy/postgres/RUNBOOK.md`).
- Redis high availability for Bull queues (Sentinel or Cluster) under multi-node Nomad deployment, such that queued jobs survive node loss.
- Server-Sent Events fan-out for `/api/world-model/telemetry/stream` and `/api/world-model/omni-command/stream` when `feex-core` runs more than one replica, via Redis pub/sub (or equivalent) so clients never observe duplicated or dropped canonical events.
- Health/readiness semantics under degraded dependencies, consistent with the non-blocking infrastructure initialization principle.

Out of scope:

- The World Model metrics/telemetry ingestion pipeline itself (separate spec).
- Client-side SSE reconnection UX beyond what is needed to preserve correctness.
- Multi-region / multi-datacenter failover.
- Changes to the World Model canonical data contract, evidence ledger schema, or the provider-neutral `aiService` abstraction interface.
- Replacing pgBackRest archiving; PITR remains the disaster-recovery floor.
- Nomad cluster bootstrap/HA of the orchestrator itself.

## 3. Assumptions

- Nomad 1.x runs a multi-node cluster with at least one node per failure domain required by each HA group.
- Postgres 15+ with pgvector is the only relational store; `world_model_events` is the canonical SSE event source (see `server/routes/world-model-telemetry-stream.ts`).
- Bull/BullMQ queues use the `ioredis` client already in the server; jobs are idempotent or retry-safe where required by this spec.
- `feex-core` group "app" is currently `count = 1`; scaling `express-api` replicas is a permitted deployment change once SSE fan-out exists.
- GPU nodes carry `node.meta.gpu = "true"` and NVIDIA container runtime per `feex-gpu.nomad.hcl`.
- The Caddy edge already flushes SSE (`flush_interval -1`); no edge change is assumed beyond adding Redis-backed upstream discovery if needed.
- Secrets continue to come from Nomad Variables; no credential handling changes are required by this spec.

## 4. Requirements — GPU Autoscaling

The system SHALL scale the `feex-gpu` Nomad job in response to inference demand.

### 4.1 Demand signal

1. The system SHALL introduce an autoscaling mechanism that can observe Bull queue depth for AI inference job classes.
2. The system SHALL introduce an autoscaling mechanism that can observe GPUStack worker utilization (queued/running requests or equivalent GPUStack metrics) when queue depth alone is insufficient.
3. When both queue depth and GPUStack utilization are available, the scaler SHALL evaluate them using a documented, configurable weighting or precedence rule.
4. The autoscaler SHALL sample demand signals at an interval configurable between 5 and 60 seconds, with the production default recorded in deployment documentation.
5. The system SHALL introduce a metrics or state export (e.g., Nomad job status, Prometheus endpoint, or scaler logs) sufficient for operators to determine the current replica count and the signal values that drove the last scaling decision.

### 4.2 Scaling bounds and transitions

6. The `feex-gpu` job SHALL be configurable with a minimum replica count of 0 and a maximum replica count bounded by an operator-set limit (default maximum SHALL NOT exceed 4 unless explicitly overridden).
7. The system SHALL scale GPU workers to zero only after the demand signal has been continuously below the scale-down threshold for a configurable idle period, defaulting to no less than 10 minutes.
8. The system SHALL scale GPU workers up when pending Bull inference jobs exceed a configurable threshold OR GPUStack reported utilization exceeds a configurable threshold, whichever fires first under the rule in requirement 3.
9. Scale-up events SHALL be rate-limited so the system cannot request more than a configurable number of new replicas per scaling interval (default: at most double current replicas or +2 per interval, whichever is smaller).
10. While GPU workers are scaling from zero, the AI service SHALL queue or reject inference requests with an explicit, retryable error rather than blocking indefinitely or silently dropping the request.
11. The `aiService` circuit breaker SHALL treat "GPU tier at zero / warming up" as a distinct degraded state from "provider down," and SHALL surface this distinction in health/observability output.
12. On scale-from-zero, queued Bull jobs SHALL be processed in FIFO (or priority-documented) order once the first replica becomes healthy.

### 4.3 Observability

13. Every scaling event (scale-up, scale-down, scale-to-zero, failed scale) SHALL emit a structured log entry containing: timestamp, job name, old count, new count, triggering signal values, and actor (autoscaler vs. manual).
14. The system SHALL expose current GPU replica count and per-replica health status through the Nomad service checks and `/health/ready` degraded-dependency reporting.
15. A manual `nomad scale` or job-spec count change SHALL override the autoscaler until the next reconciliation window, after which the autoscaler SHALL resume authority; this behavior SHALL be documented.

## 5. Requirements — PostgreSQL High Availability

The system SHALL eliminate single-node Postgres as the only availability mechanism for the World Model, complementing (not replacing) pgBackRest PITR.

### 5.1 Replication and failover topology

16. The system SHALL deploy PostgreSQL in a high-availability topology using either streaming replication with a managed failover agent or Patroni (or an equivalent consensus-based failover controller); the chosen option SHALL be recorded in `deploy/postgres/` documentation.
17. The HA topology SHALL maintain at least one synchronous or asynchronous standby replica with automatic promotion on primary failure.
18. The standby SHALL be verified to support the `pgvector` extension and the existing `postgresql.feex.conf` tuning parameters; any parameters incompatible with replication SHALL be documented.
19. The system SHALL configure replication such that `archive_mode`/`archive_command` (pgBackRest stanza `feex`) continues to function on whichever node is primary after failover.
20. Failover SHALL update service discovery (Nomad service check target, `DATABASE_URL` resolution, or Caddy/upstream equivalent) so the Express API reconnects without manual DNS edits.
21. The Express server SHALL establish new DB connections automatically after failover; in-flight requests during the failover window MAY fail but the process SHALL NOT crash or require restart solely due to the primary change.

### 5.2 RPO/RTO

22. The system SHALL target an RPO of no more than 60 seconds of committed-transaction loss for synchronous replication mode, and SHALL document the RPO for asynchronous mode if asynchronous replication is chosen instead.
23. The system SHALL target an RTO of no more than 5 minutes from primary failure detection to the API successfully serving World Model reads/writes against the promoted standby.
24. pgBackRest PITR SHALL remain available as the disaster-recovery path for logical corruption or total-cluster loss; the failover runbook SHALL state explicitly which failures are covered by streaming failover vs. PITR restore.

### 5.3 Runbook and testing

25. The system SHALL ship an updated `deploy/postgres/RUNBOOK.md` (or a new HA runbook linked from it) covering: failover trigger criteria, manual failover procedure, promotion verification, replica rejoin/rebuild, and post-failover pgBackRest stanza re-validation.
26. The failover procedure SHALL be executed as a documented dry run against a staging or scratch environment at least once per release cycle, with results recorded (date, operator, observed RTO).
27. The health check used by Nomad/Express (`pg_isready` or equivalent) SHALL be pointed at the current primary through service discovery, not a hardcoded host.
28. Replica lag SHALL be observable (metric or log) and alerting thresholds SHALL be documented; sustained lag beyond the RPO-implied bound SHALL mark the standby unhealthy for promotion purposes.

## 6. Requirements — Redis High Availability for Bull Queues

The system SHALL provide Redis HA so Bull queue jobs survive loss of a single Redis node under multi-node Nomad deployment.

### 6.1 Topology

29. The system SHALL replace the single `redis-cache` task with either a Redis Sentinel deployment (1 master + ≥2 replicas + ≥3 sentinels) or a Redis Cluster (≥3 masters, ≥3 replicas total) suitable for Bull's blocking-connection requirements; the choice SHALL be recorded in deployment documentation with rationale.
30. All `ioredis` clients in the Express server and BullMQ workers SHALL be configured with failover support matching the chosen topology (Sentinel discovery or cluster mode), including correct handling of Bull's blocking commands (`BRPOPLPUSH`/`BZPOPMIN` equivalents) across failover.
31. If Redis Cluster is chosen, Bull queue key-prefix hashing SHALL be verified compatible; if Sentinel is chosen, the master-replica promotion SHALL be tested to confirm Bull workers resume consuming without job loss or duplication beyond documented retry semantics.
32. The `maxmemory`/`allkeys-lru` policy SHALL be re-evaluated for HA: evicting Bull job keys is not acceptable, so cache and queue data SHALL be separated into distinct Redis logical databases, instances, or keyspaces with an eviction policy that never drops queue state.
33. Queue job persistence SHALL rely on Redis AOF (`appendonly yes`) and, where the topology permits, replica persistence; RDB-only operation SHALL NOT be used for queue durability.

### 6.2 Job survival semantics

34. When the Redis master fails, in-flight Bull jobs SHALL either complete on the promoted replica or be re-queued per Bull's stalled-job recovery; no job SHALL be permanently lost while its data was acknowledged by Redis.
35. The system SHALL document the maximum acceptable job-loss window and ensure Bull's `removeOnComplete`/`removeOnFail` retention settings preserve enough history for operators to reconcile post-failover.
36. SSE pub/sub fan-out channels (requirement 39–43) MAY share the HA Redis deployment but SHALL be isolated from queue keyspaces so pub/sub traffic cannot evict queue state.

### 6.3 Observability

37. Redis failover events (promotion, replica resync) SHALL be logged with timestamps by whichever component detects them (Sentinel log, Nomad event, or app log).
38. `/health/ready` SHALL report degraded (not failed) when Redis is in failover/resync, and SHALL return to ready only when a writable master is confirmed reachable through the configured discovery mechanism.

## 7. Requirements — SSE Fan-Out Under Multi-Replica API

The system SHALL make SSE streams correct when `express-api` runs more than one replica behind the edge/load balancer.

### 7.1 Canonical event distribution

39. The system SHALL introduce a Redis pub/sub (or equivalent durable fan-out) channel through which canonical `WorldModelEvent` emissions are published once and delivered to every API replica holding SSE clients.
40. The telemetry stream (`server/routes/world-model-telemetry-stream.ts`) SHALL emit an event to a connected client only when that event originates from the canonical `world_model_events` ledger — i.e., the pub/sub payload SHALL be derived from the same DB row, preserving the evidence-first invariant.
41. When multiple API replicas each poll the DB today (current implementation), the system SHALL ensure a client connected to replica A does not miss an event that replica B also sees, and vice versa; the dedup contract SHALL be defined by event `id`.
42. A client SHALL NOT receive the same `world_model_events.id` twice on a single connection, including across poll/fan-out boundary transitions.
43. Events emitted while no SSE client is connected SHALL NOT be replayed as duplicates when a client later connects; the existing tail-prime behavior (most recent events on connect) SHALL be preserved exactly once per connection.
44. The omni-command stream (`/api/world-model/omni-command/stream`) SHALL use the same fan-out mechanism so reasoning-trace events produced on one replica reach clients connected to any replica; per-request streams SHALL be routed by a connection-affinity or request-id mechanism if the omni stream is request-scoped rather than broadcast.
45. If Redis pub/sub is used, the system SHALL document that pub/sub is fire-and-forget: on Redis failover, in-flight unpublished events are recovered via the DB poll path, and the two paths SHALL be merged without duplication using the event-id dedup rule in requirement 42.
46. Heartbeat (`: keepalive`) frames SHALL be emitted per-connection by the replica holding that connection; heartbeats SHALL NOT be broadcast through pub/sub.

### 7.2 Edge and connection distribution

47. The edge (Caddy) SHALL distribute SSE connections across API replicas without buffering (`flush_interval -1` already configured) and SHALL NOT terminate a long-lived SSE connection solely because an upstream replica is drained during a rolling deploy; connection migration on deploy SHALL be documented (clients reconnect and re-prime via the tail mechanism).
48. Nomad service checks for `express-api` SHALL continue to use `/health/ready` and `/health/live`; adding replicas SHALL NOT require static port allocation conflicts (use dynamic ports or `count`-aware port blocks).

## 8. Requirements — General / Cross-Cutting

49. The system SHALL preserve the evidence-first principle: no autoscaler, failover, or fan-out mechanism SHALL synthesize, fabricate, or mutate canonical World Model facts; degraded telemetry MAY be labeled as degraded/procedural per existing client fallback contracts.
50. The system SHALL preserve provider neutrality: GPU autoscaling and AI tier changes SHALL NOT hardcode a single model provider; `aiService` provider selection and circuit-breaker behavior SHALL remain provider-agnostic.
51. `/health` and `/health/ready` endpoints SHALL return within the existing timeout budget (no hanging) when Postgres, Redis, or GPUStack are degraded; each dependency SHALL be reported independently (e.g., per-dependency status field or equivalent) rather than collapsing to a single boolean.
52. Infrastructure initialization (DB, Redis, GPUStack connectivity) SHALL remain non-blocking per `AGENTS.md`: server startup SHALL NOT wait indefinitely for any dependency introduced by this spec, and readiness SHALL reflect dependency state asynchronously.
53. All new infrastructure components (autoscaler, Sentinel/Cluster, Patroni or replicas) SHALL be defined as code in `deploy/` (Nomad job specs, configs, runbooks) — no manual-only steps for steady-state operation.
54. Every HA/failover/autoscaling configuration SHALL have a documented rollback procedure: reverting `feex-core`/`feex-gpu` job counts, disabling the autoscaler, and restoring single-node Redis/Postgres service discovery.
55. The system SHALL document capacity assumptions: expected SSE connection counts per replica, Bull queue throughput, and Postgres write rate — so replica counts and Redis sizing are justified, not guessed.
56. Cost controls SHALL bound total spend: GPU scale-to-zero idle state, Postgres standby sizing, and Redis replica memory SHALL each have documented maximums; the autoscaler SHALL NOT scale beyond them without manual override.
57. The system SHALL introduce (or verify) a single operator runbook index entry covering: GPU scale events, Postgres failover, Redis failover, and SSE fan-out debugging, cross-linked from `deploy/postgres/RUNBOOK.md` and `deploy/nomad/` headers.

## 9. Acceptance Criteria (summary)

- Killing the Redis master results in Bull workers resuming consumption on the promoted node with zero acknowledged-job loss beyond documented retry semantics, verified by a scripted failover test.
- Killing the Postgres primary results in API recovery within the RTO target (≤5 min) against the promoted standby, verified by a scripted failover dry run with recorded timings.
- With `express-api` at `count ≥ 2`, a client on each replica receives every `world_model_events` row exactly once during a burst of webhook-driven events; no duplicates observed over a 10-minute soak.
- GPU replicas scale to zero after the configured idle period and scale back up on the next queued inference job, with scale events visible in logs and Nomad job status.
- `/health/ready` returns promptly (not hanging) during each of the three failure drills above and reports the degraded dependency.
