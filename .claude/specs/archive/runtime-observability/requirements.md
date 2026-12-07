# Runtime Observability — Requirements (EARS)

**Status:** done
**Updated:** 2026-12-07

## 1. Overview

This specification extends FeexSystems' evidence-backed engineering intelligence platform so that **build provenance** (SBOM + in-toto/SLSA attestations) and **runtime operational truth** (Nomad deployment lifecycle, AI provider circuit-breaker transitions, Firecracker sandbox VM lifecycle) are captured in the Evidence Fabric and surfaced through the `/evidence` experience, backed by a Prometheus-compatible metrics endpoint scraped by Nomad batch jobs.

The governing principle remains: **every fact presented has traceable provenance** (timestamp, source, commit SHA where applicable). Observability output is a *read model projection* of canonical server state — it never invents or mutates canonical facts.

## 2. Scope

- Build-attestation evidence enrichment (SBOM, in-toto/SLSA provenance) via the existing ingestion path (`POST /api/world-model/evidence/build-attestation`, HMAC-SHA256 with `x-feex-evidence-signature` / `WORLD_MODEL_EVIDENCE_SECRET`).
- New runtime evidence ingestion: Nomad job/deployment lifecycle events, AI provider circuit-breaker state transitions, and Firecracker sandbox VM lifecycle events (create/destroy/fail), anchored to canonical `WorldModelEvidence` rows.
- A Prometheus-compatible `/metrics` endpoint on the Express server exposing request latency, SSE stream health, provider failover counts, and sandbox pool utilization.
- A Nomad `batch`/`periodic` job spec that scrapes `/metrics`.
- Graceful degradation and non-blocking guarantees for all of the above.

## 3. Non-Goals

- Replacing existing SSE telemetry streams (`/api/world-model/telemetry/stream`, `/api/world-model/omni-command/stream`); runtime evidence is ingested through dedicated evidence endpoints, not by mutating those streams.
- Distributed tracing (OpenTelemetry spans) or log aggregation pipelines (Loki/ELK).
- Alerting/dashboards beyond metric export (Prometheus alert rules may be added later).
- Changing authentication/session models or the public-route contract.
- Modifying the Dagger CI pipeline's build logic beyond emitting the new attestation artifacts it already nominally supports (`.dagger/src/main.ts`).

## 4. Assumptions

- `WORLD_MODEL_EVIDENCE_SECRET` is provisioned via Nomad Variables / GCP Secret Manager for both CI ingest callers and the server.
- Nomad event sources are reachable either via the Nomad API or via an event-bridge/sidecar that POSTs normalized events; the server must not depend on outbound Nomad API access at request time.
- The Firecracker sandbox manager (`server/sandbox/sandbox-manager.ts`, `server/sandbox/firecracker.ts`) exposes lifecycle hooks or can be instrumented to emit events.
- The AI circuit breaker (`server/ai/providers/circuit-breaker.ts`) and AI gateway (`server/lib/services/ai-gateway.service.ts`) expose or can expose transition hooks.
- Prometheus scraping targets are reachable only from inside the Nomad cluster network; `/metrics` may require network-level or token-level restriction but must not depend on user auth.
- Existing services `server/lib/services/monitoring.service.ts`, `server/lib/services/deployment-tracking.service.ts`, and Redis/Bull infrastructure are available but must not be hard requirements for the ingestion path to function.

## 5. Requirements

### 5.1 Build Provenance Depth

- **R1.** WHEN a build attestation is received at `POST /api/world-model/evidence/build-attestation`, the system SHALL accept and store both `slsaProvenance` (in-toto statement or predicate) and `sbom` (SPDX or CycloneDX) payloads as first-class fields of the attestation record.
- **R2.** WHEN a build attestation payload omits `slsaProvenance` or `sbom`, the system SHALL still ingest the attestation and mark the missing artifact kinds as absent rather than rejecting the request.
- **R3.** WHEN build attestation payloads are re-ingested with identical `(repository, commitSha, artifact-kind)` keys, the system SHALL upsert existing rows instead of creating duplicates (deterministic `key()` hashing per `build-attestation.service.ts`).
- **R4.** WHEN a valid SBOM or SLSA provenance document is ingested, the system SHALL create `WorldModelEvidence` rows anchored to the git commit SHA and `WorldModelArtifact` rows for each attestation artifact, each carrying `observedAt`, source (`builderId`), and commit SHA provenance.
- **R5.** IF the `x-feex-evidence-signature` header is missing, malformed, or does not verify against `WORLD_MODEL_EVIDENCE_SECRET`, THEN the system SHALL reject the request with HTTP 401 and SHALL NOT write any evidence rows.
- **R6.** IF `WORLD_MODEL_EVIDENCE_SECRET` is unset, THEN the system SHALL reject build-attestation ingestion with an explicit "not configured" error and SHALL NOT silently accept unsigned payloads.
- **R7.** WHEN an attestation payload exceeds configured size limits or fails schema validation, the system SHALL reject it with HTTP 400 and a machine-readable error identifying the offending field.
- **R8.** WHEN runtime-observability evidence ingestion endpoints are added, they SHALL reuse the same HMAC-SHA256 signature scheme and secret rather than introducing a second auth mechanism.

### 5.2 Runtime Evidence Ingestion

- **R9.** WHEN a Nomad deployment lifecycle event is received (alloc placed, alloc terminal, job registered/deregistered, deployment status change), the system SHALL record a `WorldModelEvidence` row carrying job ID, datacenter, event type, event timestamp, and the observing source.
- **R10.** WHEN a Nomad deployment event references a commit SHA or image digest (via job metadata or image tag), the system SHALL anchor the evidence row to that commit SHA when resolvable, and record the unresolved reference otherwise.
- **R11.** WHEN an AI provider circuit-breaker transitions state (`closed → open`, `open → half-open`, `half-open → closed`, or failure threshold crossings), the system SHALL record a `WorldModelEvidence` row containing provider name, from-state, to-state, failure count, and transition timestamp.
- **R12.** WHEN a Firecracker sandbox VM lifecycle event occurs (create, destroy, fail, or pool alloc/free), the system SHALL record a `WorldModelEvidence` row containing sandbox ID, event type, duration where applicable, and failure reason where applicable.
- **R13.** WHEN a runtime evidence event arrives without a resolvable commit SHA, the system SHALL still persist it with a null/unresolved SHA field rather than dropping it, so operational truth is never silently lost.
- **R14.** The system SHALL NOT require synchronous writes to succeed for the request path that emitted the event; ingestion SHALL be fire-and-forget or queued, and failures SHALL be logged without propagating to callers.
- **R15.** IF evidence ingestion storage (DB write) fails transiently, THEN the system SHALL buffer or drop-with-log per configured policy and SHALL emit a `runtime_observability_ingest_failures_total` metric increment.
- **R16.** WHEN runtime evidence is ingested, the system SHALL attach `observedAt` from the event's own timestamp when provided (clamped to a sane skew window) and SHALL fall back to server receipt time otherwise.
- **R17.** WHEN the `/evidence` surface requests project/world evidence, the system SHALL include runtime evidence rows in the same ledger ordering (`observedAt desc`) so live ops truth is visible alongside build provenance.
- **R18.** WHILE a sandbox, provider, or Nomad event source is unreachable, the system SHALL mark that source's evidence stream as stale/degraded in metrics rather than fabricating events.

### 5.3 Metrics Endpoint

- **R19.** The system SHALL expose `GET /metrics` on the Express server that returns Prometheus text exposition format (`text/plain; version=0.0.4`).
- **R20.** `/metrics` SHALL expose HTTP request latency as histogram metrics labeled by route class (e.g., `http_request_duration_seconds_bucket`) and request count.
- **R21.** `/metrics` SHALL expose SSE stream health metrics for `/api/world-model/telemetry/stream` and `/api/world-model/omni-command/stream`, including active connection count, connection duration, and disconnect/error counters.
- **R22.** `/metrics` SHALL expose AI provider failover/failover-circuit metrics labeled by provider (circuit state gauge, transitions total, failover total).
- **R23.** `/metrics` SHALL expose Firecracker sandbox pool utilization metrics (pool size, allocated VMs, pending allocs, VM lifecycle counters by outcome).
- **R24.** `/metrics` SHALL expose evidence ingestion metrics: accepted total, rejected total (by reason), ingest latency histogram, and queue depth if a queue is used.
- **R25.** `/metrics` SHALL include process/runtime metrics sufficient to detect degradation (event-loop lag or equivalent, heap usage) and SHALL include a scrape timestamp/uptime gauge.
- **R26.** WHEN `/metrics` is scraped, the system SHALL generate the exposition from in-memory aggregators with O(1)-amortized cost and SHALL NOT perform database queries per scrape.
- **R27.** IF metric aggregation state is lost (process restart), THEN `/metrics` SHALL resume exposing counters from zero and SHALL NOT error.
- **R28.** IF Prometheus scraping is configured to hit `/health/metrics`, the system SHALL either alias it to the new exposition or document the distinction; the canonical Prometheus target SHALL be `GET /metrics`.

### 5.4 Nomad Scraping Job

- **R29.** The repository SHALL include a Nomad `batch` or `periodic` job spec (alongside `deploy/nomad/feex-core.nomad.hcl` and `deploy/nomad/feex-gpu.nomad.hcl`) that runs a Prometheus-compatible scraper against the server's `/metrics` endpoint on a fixed interval (≤ 60s).
- **R30.** WHEN the scraper job runs, it SHALL push or expose scraped samples to a durable store reachable by operators (e.g., remote-write target or mounted volume) and SHALL exit cleanly after each run.
- **R31.** IF the `/metrics` endpoint is unreachable during a scrape, THEN the batch job SHALL exit non-zero or emit a failure marker and SHALL retry on its next scheduled run without manual intervention.
- **R32.** The scraper job SHALL authenticate to `/metrics` using the same mechanism the endpoint enforces (e.g., bearer token from a Nomad Variable), and SHALL NOT embed secrets in the job spec file itself.

### 5.5 Constraints and Degradation

- **R33.** The system SHALL implement observability in a provider-neutral manner: metrics labels and evidence event schemas SHALL NOT hardcode a single AI provider, Nomad version, or sandbox implementation.
- **R34.** WHILE handling any request, the system SHALL NOT block the request path on evidence ingestion, metric persistence, or event forwarding; all such work SHALL be asynchronous with bounded queues.
- **R35.** IF Redis is unavailable, THEN evidence ingestion SHALL fall back to direct DB writes or in-memory buffering per the existing cache/degradation conventions, and metric counters SHALL continue to update in memory.
- **R36.** IF the database is unavailable, THEN the system SHALL buffer evidence events up to a configured bound, drop oldest-first beyond the bound, and increment a drop metric; it SHALL NOT crash or hang request handlers.
- **R37.** IF the event source (Nomad webhook, sandbox hook, circuit-breaker hook) emits malformed payloads, THEN the system SHALL reject them with HTTP 400 (for synchronous endpoints) or drop-with-log (for async consumers) and SHALL increment a validation-failure counter.
- **R38.** The system SHALL rate-limit runtime evidence ingestion endpoints using the existing rate-limiter middleware (`hardQueryRateLimiter` or equivalent) to bound abuse.
- **R39.** WHEN runtime evidence rows are rendered by `/evidence`, the system SHALL label each row with its provenance (source system, observed timestamp, commit SHA or explicit "no commit") so users can distinguish build truth from ops truth.
- **R40.** The system SHALL NOT log secrets, HMAC signatures, or full AI request payloads in observability paths; event payloads SHALL be redacted before storage per existing encryption/redaction conventions.
- **R41.** WHEN new environment variables are introduced (e.g., metric endpoint token, ingest buffer bounds), the system SHALL document them and default to safe values when unset.
- **R42.** The system SHALL emit a structured log line for every evidence ingestion attempt (accepted or rejected) with correlation IDs, consistent with existing service logging conventions.
- **R43.** WHILE the `/metrics` endpoint is being scraped, the system SHALL NOT allow unauthenticated scrapes from non-cluster networks; network policy in Caddy/Nomad SHALL restrict exposure.
- **R44.** WHEN a circuit-breaker state transition and a corresponding provider failover occur within the same request, the system SHALL record a single correlated evidence row or pair of rows sharing a correlation ID rather than unrelated duplicates.
- **R45.** IF an event arrives with a timestamp more than a configured skew threshold (default: 5 minutes) from server time, THEN the system SHALL record both event and receipt timestamps and flag the skew in the evidence payload.

## 6. Acceptance Criteria (summary)

- Every deploy artifact has linked SBOM + SLSA provenance evidence rows retrievable via `/api/world-model/evidence/:projectId`.
- Nomad lifecycle, circuit-breaker transitions, and sandbox VM lifecycle events appear in the evidence ledger within one scrape/ingest interval.
- `GET /metrics` returns valid Prometheus exposition covering all metric families in R20–R25.
- A Nomad periodic job successfully scrapes `/metrics` and survives endpoint outages.
- Killing Redis or the DB does not break request handling; degradation is visible via metrics and evidence drop counters.
- All requirements are verifiable via Vitest unit tests (service-level) and integration tests (route-level) colocated per repo conventions.
