# Runtime Observability — Design

**Status:** done
**Updated:** 2026-12-07

Source of truth: `requirements.md` (45 EARS requirements, R1–R45)

This document resolves the open questions left by the requirements agent and maps every requirement section to concrete code changes, files, and data shapes grounded in the current codebase.

---

## 1. Architecture Overview

```
                        ┌─────────────────────────────────────────────────────┐
   CI (Dagger)          │                                                     │
   ───────────          │   POST /api/world-model/evidence/build-attestation   │
   buildAttestAndIngest │   (existing — extended schema, R1–R8)                │
                        │                                                     │
   Nomad cluster        │   POST /api/world-model/evidence/runtime-event       │
   ─────────────        │   (new — HMAC, batch of normalized events, R8–R17)   │
   feex-nomad-events    │                                                     │
   (periodic batch job) │                                                     │
                        │   GET /metrics  (bearer token, cluster-internal)    │
   feex-metrics-scraper │   (new — prom exposition, R19–R28)                  │
   (periodic batch job) │                                                     │
                        └─────────────────────────────────────────────────────┘
                                   │
                    ┌──────────────┴───────────────┐
                    ▼                              ▼
        EvidenceIngestService            MetricsRegistry
        (bounded queue + worker)         (in-memory prom-client)
                    │                              │
                    ▼                              ▼
        WorldModelEvidence /              GET /metrics text exposition
        WorldModelArtifact /              scraped by feex-metrics-scraper
        WorldModelEvent rows              → durable TSDB volume
```

Two distinct pipelines, sharing one auth scheme and one queue infrastructure:

1. **Evidence ingestion** — build attestations (existing endpoint, schema-extended) and runtime events (new endpoint) are verified by HMAC-SHA256 against `WORLD_MODEL_EVIDENCE_SECRET`, validated by zod, then pushed onto a bounded in-process queue drained by a background worker that writes `WorldModelEvidence` / `WorldModelArtifact` / `WorldModelEvent` rows.
2. **Metrics** — a new in-process `MetricsRegistry` (prom-client wrapper) fed by middleware, SSE hooks, circuit-breaker hooks, and sandbox hooks; exposed as `GET /metrics`. No DB access on the scrape path.

In-process event sources (circuit breaker, sandbox manager) bypass HTTP entirely: they call `EvidenceIngestService.enqueue()` directly — no self-POST, no signature needed, zero added latency.

---

## 2. Open-Question Resolution: Ingestion Transport

**Decision: new HMAC-verified HTTP endpoint `POST /api/world-model/evidence/runtime-event`, fed by a Nomad-side periodic collector job — NOT an event-bridge/sidecar and NOT outbound Nomad API polling from the server.**

Justification:

- **R8 already mandates reusing the HMAC scheme** for runtime ingestion endpoints; a webhook POST is the only option consistent with that.
- Requirements §4 explicitly forbids the server from depending on outbound Nomad API access *at request time*; a background poller would also be a second, stateful dependency the spec doesn't fund.
- Nomad has no native webhook/event-sink for alloc/job lifecycle to arbitrary HTTP endpoints. The only in-repo-consistent mechanism is what Nomad *does* support well: `batch`/`periodic` jobs on a schedule. A periodic collector that diffs Nomad API state and POSTs deltas satisfies R9–R10 without new infrastructure.
- An event-bridge sidecar would add a third runtime component to deploy, secure, and observe — strictly worse than a scheduled job that already exists in the repo's deploy model (`deploy/nomad/*.nomad.hcl`).

Concretely, Nomad lifecycle events reach the server via **`deploy/nomad/feex-nomad-events.nomad.hcl`** (new): a `periodic` job (`cron = "* * * * *"`, i.e. every 60 s) running a small container that:

1. Reads alloc/job state from the Nomad API using its alloc token (`NOMAD_TOKEN` via `nomadVar`).
2. Diffs against the last-seen snapshot stored in **Nomad KV** (`nomad kv put feex/runtime/last-seen …`) — Nomad KV is the durable store, no host volumes needed.
3. Normalizes each delta (`alloc placed`, `alloc terminal`, `job registered/deregistered`, `deployment status`) into the `RuntimeEvent` schema (§4.2), extracting `commitSha`/`imageDigest` from job metadata when present.
4. HMAC-signs the JSON body and POSTs to `https://<api>/api/world-model/evidence/runtime-event` (or cluster-internal `http://<alloc>:8080/...` — the endpoint is not publicly routed through Caddy since `/api/*` is proxied; the job runs inside the cluster network).
5. Exits 0 on success; exits non-zero and leaves KV un-advanced on failure so the next run re-emits the missed deltas (at-least-once, deduped server-side by deterministic event IDs).

This mirrors the existing webhook pattern in `server/routes/world-model.ts:344` (`processWebhook`) — external systems normalize and push; the server validates and records.

---

## 3. Component Map (new/changed files)

| File | Change |
|---|---|
| `server/lib/services/evidence/runtime-event.service.ts` | **New.** Zod schemas, `RuntimeEvent` normalization, `ingestRuntimeEvents()` writing Evidence/Artifact/Event rows; deterministic ID scheme; skew clamping (R16, R45). |
| `server/lib/services/evidence/evidence-ingest-queue.ts` | **New.** Bounded async queue (§6) shared by build-attestation and runtime-event paths; Bull-backed when Redis is up, in-memory ring buffer otherwise. |
| `server/lib/metrics/registry.ts` | **New.** prom-client `Registry` singleton + typed helpers; all metric families from R20–R25, R15, R24, R37. |
| `server/lib/metrics/http-metrics.ts` | **New.** Express middleware recording request count + duration histogram by route class. |
| `server/lib/metrics/sse-metrics.ts` | **New.** `trackSseConnection(name)` returning `{ onClose, onError }` hooks; active gauge + duration histogram + disconnect counters. |
| `server/routes/metrics.ts` | **New.** `GET /metrics` handler: bearer auth, `res.type("text/plain; version=0.0.4")`, `registry.metrics()`. |
| `server/routes/world-model.ts` | **Changed.** Extract HMAC verify into shared helper `verifyEvidenceSignature()`; add `POST /evidence/runtime-event` route; make `build-attestation` handler enqueue instead of awaiting ingestion (still returns 202). |
| `server/ai/providers/circuit-breaker.ts` | **Changed.** Add optional `onTransition` listener hook + explicit state-transition detection in `recordSuccess`/`recordFailure`/`canExecute` (§5.2). |
| `server/lib/services/ai-gateway.service.ts` | **Changed.** Pass provider failover context (providerId, correlationId, preferred order) into breaker hook and emit failover evidence rows (R11, R44). |
| `server/sandbox/sandbox-manager.ts` | **Changed.** Emit `sandbox-lifecycle` events at the four lifecycle points (create/destroy/fail/alloc-free) via injected emitter (§5.3). |
| `server/index.ts` | **Changed.** Mount `GET /metrics` before the `/api` 404 catch-all; mount metrics middleware; start the ingest worker on `startServer()` only (non-blocking init per AGENTS.md #8). |
| `server/lib/services/evidence/build-attestation.service.ts` | **Changed.** `ingestBuildAttestation` becomes the queue worker's job; add `missingArtifacts` reporting (R2); size/schema guards (R7). |
| `deploy/nomad/feex-metrics-scraper.nomad.hcl` | **New.** `periodic` batch job scraping `/metrics` via curl + `promtool tsdb create-blocks-from openmetrics` into a host-volume TSDB (R29–R32). |
| `deploy/nomad/feex-nomad-events.nomad.hcl` | **New.** `periodic` batch job diffing Nomad API state → signed POSTs (R9–R10, §2). |
| `deploy/caddy/Caddyfile` | **Changed.** Add explicit `respond /metrics 404` (or rely on SPA fallback returning index.html — decided: explicit 404 so scrapes can't accidentally hit the SPA) inside the site block. |
| `.dagger/src/main.ts` | **Changed.** Minimal: pass `provenanceJson`/`sbomJson` through unchanged (already emitted); add `missingArtifacts` field passthrough only if needed. No new syft/intoto tooling required — `buildAndAttest` already produces in-toto Statement v1 + CycloneDX via syft (lines 71–107). |
| `server/lib/services/evidence/__tests__/` + `server/routes/__tests__/` | **New Vitest specs** colocated per repo convention (MSW for route tests). |

No Prisma schema change is required: `WorldModelEvidence.metadata` is already `Json`, `WorldModelEvent` already carries `eventType`/`commitSha`/`payload`/`occurredAt`, and `WorldModelArtifact` already carries `kind`/`metadata`. All runtime provenance fields live in `metadata` JSON — consistent with how `build-attestation.service.ts` stores `predicateType`, `format`, `componentCount` today.

---

## 4. Evidence Record Schema

### 4.1 Build attestation extensions (R1–R4)

`BuildAttestationInput` already accepts `slsaProvenance` and `sbom` (`build-attestation.service.ts:29-31`) — the Dagger pipeline already emits both (`.dagger/src/main.ts:127-134`). What changes:

- **R2**: `ingestBuildAttestation` must not throw when only one artifact kind is present. Today it already tolerates partial input (requires *at least one* of slsaProvenance/sbom/imageDigest/imageRef/autoresearch, lines 132–142). Add `missingArtifacts: ("slsaProvenance"|"sbom")[]` to `BuildAttestationResult`, computed as the complement of present kinds. No schema rejection.
- **R4**: already satisfied structurally — evidence rows get `evidenceType: "build-provenance" | "sbom"`, `sourceRef: commitSha`, `sourceUrl: commitUrl`, `observedAt`, `metadata.builderId`. Extension: normalize `metadata` to include a `provenance` block:

```jsonc
// WorldModelEvidence.metadata for build rows (additive)
{
  "standard": "slsa-provenance" | "sbom",
  "predicateType": "https://slsa.dev/provenance/v1" | null,   // existing
  "format": "spdx" | "cyclonedx" | "unknown",                // existing
  "builderId": "dagger",
  "commitSha": "…",
  "imageDigest": "sha256:…" | null,
  "artifactId": "…",
  "sourceSystem": "build-attestation",     // NEW — provenance label (R39)
  "receivedAt": "2025-…Z"                  // NEW — receipt vs observed skew (R45)
}
```

- **R7**: add guards at the top of `ingestBuildAttestation`: `Buffer.byteLength(JSON.stringify(input)) > MAX_ATTESTATION_BYTES` (default 8 MiB, env `EVIDENCE_MAX_PAYLOAD_BYTES`) → `Error("payload_too_large")` mapped to HTTP 400 with `field: "body"`; zod `buildAttestationSchema` validates `repository`/`commitSha`/`builderId` types before hashing. `normalizeCommitSha` already throws on invalid SHA → mapped to 400 `field: "commitSha"`.
- **R3**: unchanged — `key()` deterministic hashing already upserts.

### 4.2 Runtime event schema (R9–R18, R33, R37, R44–R45)

Single normalized envelope accepted by `POST /api/world-model/evidence/runtime-event` (batch: `{ "events": RuntimeEvent[] }`, max 100 per request):

```ts
// zod schema — server/lib/services/evidence/runtime-event.service.ts
const runtimeEventSchema = z.object({
  // Envelope (all sources)
  eventId:      z.string().min(8).max(128),          // deterministic: sha256(source:eventKey)[:32]
  sourceSystem: z.enum(["nomad", "circuit-breaker", "sandbox"]),  // provider-neutral enum
  eventType:    z.string().min(1).max(64),           // see table below
  occurredAt:   z.string().datetime().optional(),    // event's own timestamp (R16)
  receivedAt:   z.string().datetime().optional(),    // set server-side if absent
  correlationId:z.string().max(128).optional(),      // R44 — links breaker+failover pairs
  commitSha:    z.string().regex(/^[0-9a-f]{7,40}$/i).optional(),  // R10/R13 — null allowed
  imageDigest:  z.string().optional(),
  projectHint:  z.string().max(256).optional(),      // repository/owner/name to resolve projectId
  sourceRef:    z.string().max(512).optional(),      // job id, alloc id, provider name…
  metadata:     z.record(z.string(), z.unknown()).default({}),
});
```

`eventType` values per source (validated against a per-source allowlist — unknown types → 400/drop+counter, R37):

| sourceSystem | eventType | metadata fields |
|---|---|---|
| `nomad` | `alloc-placed`, `alloc-terminal`, `job-registered`, `job-deregistered`, `deployment-status` | `jobId`, `datacenter`, `allocId`, `status`, `deploymentStatus`, `imageTag` |
| `circuit-breaker` | `circuit-transition` | `provider`, `fromState`, `toState`, `failureCount`, `threshold`, `cooldownMs` |
| `circuit-breaker` | `provider-failover` | `provider`, `preferredProvider`, `attemptedProviders[]`, `correlationId` |
| `sandbox` | `sandbox-created`, `sandbox-destroyed`, `sandbox-failed`, `sandbox-alloc`, `sandbox-free` | `sandboxId`, `jobKind`, `durationMs`, `failureReason`, `vcpuCount`, `memSizeMib` |

**Mapping to canonical rows** (`ingestRuntimeEvents`):

- `WorldModelEvidence`: `evidenceType = "runtime-<sourceSystem>"` (e.g. `runtime-nomad`, `runtime-circuit-breaker`, `runtime-sandbox`); `sourceUrl` = derived (`nomad://<datacenter>/job/<jobId>` style URI or provider doc URI — never fabricated GitHub links); `sourceRef` = `sourceRef ?? eventId`; `projectId` resolved from `commitSha → WorldModelProject` or `projectHint` repository match, else the canonical ops project `github:feexsystems` (created via the same `ensureStubProject` pattern). `metadata` gains the full provenance block:

```jsonc
{
  "eventId": "…", "sourceSystem": "nomad", "eventType": "alloc-terminal",
  "commitSha": "…" | null, "imageDigest": "…" | null,
  "correlationId": "…" | null,
  "observedAt": "<event ts>", "receivedAt": "<server ts>",
  "timestampSkewMs": 1234, "skewFlagged": false,   // R45
  "jobId": "…", "datacenter": "dc1", …
}
```

- `WorldModelEvent` mirror row (`eventType` = same string, `commitSha` column set when resolvable, `payload` = metadata) so `/api/world-model/telemetry/stream` and existing ledger queries see runtime truth without changes — R17 ordering (`observedAt desc`) is automatic since runtime rows are ordinary `WorldModelEvidence` rows.
- **R13**: `commitSha` absent → `sourceRef: null` allowed on Evidence? Schema has `sourceRef String?` — yes nullable. `WorldModelEvent.commitSha` also nullable. No row is dropped for missing SHA.
- **R44**: when `provider-failover` and `circuit-transition` share a `correlationId` within the same gateway request, `ingestRuntimeEvents` writes both rows with `metadata.correlationId` set; the gateway emits them as one batch so they share `receivedAt`.
- **R16/R45**: `observedAt` = `occurredAt` clamped to `now ± EVENT_SKEW_TOLERANCE_MS` (default 300 000); outside the window → use receipt time for `observedAt`, store event ts + `skewFlagged: true` + `timestampSkewMs` in metadata.

---

## 5. Event Source Emitters

### 5.1 Circuit breaker (`server/ai/providers/circuit-breaker.ts`)

Current transitions are implicit: `state` is computed from `failures`/`openedAt`/`probing` (lines 30–34), and `canExecute()` flips `probing` (line 41) without recording half-open entry. Add an explicit transition detector:

```ts
export interface CircuitTransition {
  provider: string; fromState: CircuitState; toState: CircuitState;
  failureCount: number; threshold: number; cooldownMs: number;
}
export type CircuitListener = (t: CircuitTransition) => void;
```

- `CircuitBreaker` gains `private listeners = new Set<CircuitListener>()` + `onTransition(fn)`; a private `emitIfTransitioned(prev, next)` called at the end of `recordSuccess`, `recordFailure`, and inside `canExecute` when `probing` flips (that's the `open → half-open` transition). `recordFailure` reaching `failureThreshold` emits `closed → open`.
- `breakerFor(name)` stays the singleton registry; a module-level `setCircuitEvidenceSink(fn)` wires the listener once at startup.
- `ai-gateway.service.ts`: in `generate`/`generateObject` loops (lines 137–153, 209–225), wrap each iteration with the request's `correlationId` (already in `GatewayOptions`, line 63). On `breaker.canExecute() === false` for the *preferred* provider followed by a successful lower-priority provider, emit one `provider-failover` event sharing the transition's `correlationId` — satisfying R44 without double-counting.
- **Non-blocking**: the listener calls `evidenceIngestQueue.enqueue(...)` synchronously (O(1) push) — never awaits.

### 5.2 Sandbox manager (`server/sandbox/sandbox-manager.ts`)

`SandboxManager` gains an optional `emitter?: (e: SandboxLifecycleEvent) => void` constructor param (4th arg, default `undefined` — keeps all existing test fakes working). Emit points inside `run()`:

| Point | eventType | Notes |
|---|---|---|
| After `client.start()` succeeds (line ~206) | `sandbox-created` | `sandboxId = jobId`, vcpu/mem from job |
| `finally` block after `teardown()` (line ~295) | `sandbox-destroyed` | `durationMs`, `exitCode` when known |
| `catch` returning failure result (line ~276) or throwing `SandboxTimeoutError`/`SandboxUnavailableError` | `sandbox-failed` | `failureReason` = error name/message (redacted, ≤256 chars) |
| Pool alloc/free — n/a today | `sandbox-alloc`/`sandbox-free` | Reserved event types; emitted by future pool layer. `SandboxManager` is per-job spawn, so created/destroyed/fail cover R12. |

`SandboxManager.fromEnv()` wires `emitter = (e) => evidenceIngestQueue.enqueue(normalizeSandboxEvent(e))`. `spawnFn`/`clientFactory` seams mean unit tests inject a fake emitter — no Firecracker needed.

### 5.3 Nomad lifecycle → server

As decided in §2: `feex-nomad-events.nomad.hcl` periodic job. Server-side, events arrive only through the HMAC endpoint — no server→Nomad dependency exists anywhere.

---

## 6. Non-Blocking Ingestion Queue (`evidence-ingest-queue.ts`)

Design goals: R14 (never block request path), R34 (bounded queues), R35 (Redis-down fallback), R36 (DB-down buffering), R15/R37 (drop counters).

```ts
interface IngestJob { kind: "build-attestation" | "runtime-events"; payload: unknown; enqueuedAt: number }
```

- **Enqueue path** (request thread): validate → `queue.push(job)` into a bounded in-memory array (`INGEST_QUEUE_MAX`, default 1000). If full → drop oldest, increment `runtime_observability_ingest_dropped_total{reason="queue_full"}`, log warn. Returns immediately — microseconds.
- **Drain**: single background `setInterval`/worker loop (started in `startServer`, never in `createServer` for serverless safety) drains up to `INGEST_BATCH_SIZE` (50) jobs per tick.
- **Redis up**: jobs are also mirrored to a Bull queue `evidence-ingest` (pattern copied from `server/lib/services/ai-queue.service.ts` — `bull@4`, lazy `getQueue()`, `attempts: 3`, exponential backoff). Bull `failed` events increment `runtime_observability_ingest_failures_total`.
- **Redis down** (R35): worker detects `queue.client.status !== "ready"` and drains the in-memory buffer directly to Prisma — same code path, Bull is an accelerator not a requirement.
- **DB down** (R36): worker write fails → job re-queued to a second bounded "retry buffer" (`INGEST_RETRY_MAX`, default 500, drop-oldest + `ingest_dropped_total{reason="db_unavailable"}`). Circuit breaker on consecutive DB failures: after 5 failures pause draining 30 s to avoid hot-looping.
- **Worker crash/restart**: in-memory buffer is lost on restart — acceptable; Bull jobs (if Redis up) persist. Metric `runtime_observability_ingest_queue_depth` exposes buffer occupancy; a `runtime_observability_source_stale_seconds{source="nomad"|"circuit-breaker"|"sandbox"}` gauge is updated on each enqueue and ages on a 15 s timer → implements R18 staleness without fabricating events.
- **R42**: every enqueue/drain emits `logger.info({ event: "evidence.ingest", correlationId, accepted|rejected, reason })` via `server/lib/logging`.
- **R40**: payloads pass through `redactForEvidence()` — strips keys matching `/api[_-]?key|secret|token|authorization|signature|prompt|completion/i` before persistence; signature headers are never stored.

---

## 7. `/metrics` Endpoint

### 7.1 Framework: prom-client

Add `prom-client` (standard, MIT, zero native deps — consistent with the repo's dependency posture; hand-rolling exposition format would reimplement histogram bucket math and `_created` series for no benefit). Wrapped in `server/lib/metrics/registry.ts` so all registration goes through one typed module — provider-neutral per R33.

### 7.2 Endpoint & auth (R19, R26, R27, R43)

- `server/routes/metrics.ts`: `GET /metrics` → checks `Authorization: Bearer ${process.env.METRICS_BEARER_TOKEN}`. If env unset → endpoint returns 503 `metrics_not_configured` (safe default, R41). Mounted in `server/index.ts` at root **before** the `/api` 404 handler and **outside** `worldModelRoutes` (no `/api` prefix, no user JWT).
- Response: `registry.metrics()` with `Content-Type: text/plain; version=0.0.4; charset=utf-8`.
- **Exposure**: Caddyfile gets `respond /metrics 404` so the public edge never proxies it (today `/metrics` would fall through to the SPA `try_files` and return `index.html` — must be explicit). Cluster-internal access goes through Nomad service discovery directly to the alloc (`http://<alloc-ip>:8080/metrics`), bypassing Caddy — satisfying R43's "non-cluster networks" restriction at both layers. `METRICS_BEARER_TOKEN` comes from `nomadVar "feex/core/env"` (same template block as other secrets, `feex-core.nomad.hcl:117-124`).
- **R26**: `registry.metrics()` is pure in-memory serialization — no DB. All collectors are synchronous.
- **R27**: prom-client counters start at 0 on restart; no persistence attempted.
- **R28**: `/health/metrics` (`health.ts:123`) stays as the JSON process-health probe for admin dashboards; document in the route comment + this doc that the canonical Prometheus target is `GET /metrics`. Optionally add `app.get("/health/metrics/prometheus", …)` alias — decided **against**: two JSON/Prometheus formats on one path family invites confusion; a comment suffices.

### 7.3 Metric families

| Requirement | Metric | Type | Labels (bounded) |
|---|---|---|---|
| R20 | `http_request_duration_seconds` | Histogram (buckets: .005,.01,.025,.05,.1,.25,.5,1,2.5,5) | `route_class` ∈ {`api`, `health`, `metrics`, `static`, `other`} — derived from path prefix, NOT raw path (cardinality cap, see 7.4) |
| R20 | `http_requests_total` | Counter | `route_class`, `status_class` (2xx/4xx/5xx) |
| R21 | `sse_connections_active` | Gauge | `stream` ∈ {`telemetry`, `omni-command`} |
| R21 | `sse_connection_duration_seconds` | Histogram | `stream`, `outcome` ∈ {`client_close`, `server_close`, `error`} |
| R21 | `sse_disconnects_total` | Counter | `stream`, `reason` |
| R22 | `ai_provider_circuit_state` | Gauge (0=closed,1=half-open,2=open) | `provider` (≤16 known ids, else `other`) |
| R22 | `ai_provider_circuit_transitions_total` | Counter | `provider`, `from`, `to` |
| R22 | `ai_provider_failovers_total` | Counter | `preferred_provider`, `served_by` |
| R23 | `sandbox_pool_size`, `sandbox_vms_allocated`, `sandbox_alloc_pending` | Gauge | — (pool-level; per-VM labels avoided) |
| R23 | `sandbox_vm_lifecycle_total` | Counter | `event` ∈ {created,destroyed,failed,alloc,free}, `kind` ∈ {repo-ingest,code-exec} |
| R23 | `sandbox_job_duration_seconds` | Histogram | `kind`, `outcome` |
| R24 | `runtime_observability_ingest_accepted_total` | Counter | `kind` ∈ {build-attestation, runtime-events} |
| R24 | `runtime_observability_ingest_rejected_total` | Counter | `reason` ∈ {bad_signature, not_configured, invalid_schema, payload_too_large, rate_limited} |
| R24 | `runtime_observability_ingest_latency_seconds` | Histogram | `kind` |
| R24 | `runtime_observability_ingest_queue_depth` | Gauge | `queue` ∈ {memory, bull, retry} |
| R15/R36 | `runtime_observability_ingest_failures_total` | Counter | `stage` ∈ {enqueue, drain, db_write, queue_full} |
| R15/R36 | `runtime_observability_ingest_dropped_total` | Counter | `reason` ∈ {queue_full, db_unavailable, malformed} |
| R25 | `process_resident_memory_bytes`, `nodejs_heap_size_used_bytes`, `nodejs_eventloop_lag_seconds` | Gauge (prom-client `collectDefaultMetrics()` covers all + `process_start_time_seconds` for uptime) | — |
| R18 | `runtime_observability_source_stale_seconds` | Gauge | `source` ∈ {nomad, circuit-breaker, sandbox} |

### 7.4 Cardinality limits (hard rules)

- **No raw URL/path/UUID labels anywhere.** Route labels collapse to the 5-class enum; provider labels validated against the `LlmProviderId` union + `other`; sandbox/job IDs never become labels (they live in evidence rows, not metrics).
- Max series estimate: ~120. Documented in `registry.ts` header.
- `register.getSingleMetric()` used everywhere; duplicate registration guarded for HMR/test reloads (`register.clear()` in test setup).

### 7.5 Middleware wiring

`httpMetricsMiddleware` mounted early in `server/index.ts` (after `requestContext`, before routes): records `start = hrtime.bigint()`, `res.on("finish")` computes duration, classifies route. SSE streams bypass normal `finish` semantics — handled by `sse-metrics.ts` hooks called from `world-model-telemetry-stream.ts` and `omni-command` stream route (`res.on("close")` → `onClose`).

---

## 8. Nomad Job Specs

### 8.1 `deploy/nomad/feex-metrics-scraper.nomad.hcl` (R29–R32)

```hcl
job "feex-metrics-scraper" {
  datacenters = ["dc1"]
  type        = "batch"

  periodic {
    cron             = "* * * * *"        # every 60s — satisfies ≤60s interval
    prohibit_overlap = true
  }

  group "scraper" {
    network { port "prom" { static = 9090 } }

    volume "tsdb" {
      type   = "host"
      source = "/opt/feex/prometheus-tsdb"
    }

    task "scrape" {
      driver = "docker"
      config {
        image = "prom/prometheus:v2.54.1"
        # Prometheus can't self-terminate cleanly; instead we run a two-step
        # shell task in a single container image that has curl + promtool.
        # Implementation detail: use image "alpine" with apk add curl prometheus
        # OR a purpose-built feex scraper image. Spec below uses prom/prometheus
        # entrypoint override.
        args = ["--config.file=/etc/prometheus/prometheus.yml",
                "--storage.tsdb.path=/prometheus",
                "--storage.tsdb.retention.time=24h"]
      }
      # …see §8.1.1 for the chosen two-container approach
    }
  }
}
```

**§8.1.1 Concrete approach** (two tasks in one group, or one `raw_exec` script — pick at implementation; design fixes the contract):

- **Task A `fetch`** (`curlimages/curl:8.10.1` + `prometheuscommunity/prometheus` promtool via a small combined image `ghcr.io/feexsystems/metrics-scraper:latest` built from a 10-line Dockerfile in `deploy/metrics-scraper/`):
  1. Resolve target: `{{ range nomadService "express-api" }}http://{{ .Address }}:{{ .Port }}{{ end }}` via template, or Consul DNS `express-api.service.consul:8080` consistent with `API_UPSTREAM`.
  2. `curl -fsS -H "Authorization: Bearer $METRICS_TOKEN" http://<target>/metrics -o /scratch/scrape.prom` — non-zero exit on unreachable → job fails → next cron retries (R31).
  3. `promtool tsdb create-blocks-from openmetrics /scratch/scrape.prom /prometheus` writes a TSDB block into the mounted `tsdb` host volume — durable store reachable by operators (R30). Exit cleanly.
- Secrets: `METRICS_TOKEN` via the same `nomadVar "feex/core/env"` template pattern (`env = true`, `change_mode = "restart"`) — never inlined (R32).
- `prohibit_overlap = true` prevents pile-up; a failed run leaves no partial block (promtool is atomic per block).

### 8.2 `deploy/nomad/feex-nomad-events.nomad.hcl` (R9–R10, §2)

```hcl
job "feex-nomad-events" {
  datacenters = ["dc1"]
  type        = "batch"

  periodic {
    cron             = "* * * * *"
    prohibit_overlap = true
  }

  group "collector" {
    task "diff-and-post" {
      driver = "docker"
      config {
        image = "ghcr.io/feexsystems/nomad-events-collector:latest"
        # alpine + curl + jq + nomad CLI; script: deploy/nomad/collector/collect.sh
      }
      env {
        NOMAD_ADDR   = "http://127.0.0.1:4646"   # host network or client agent
        API_ENDPOINT = "http://<express-alloc>:8080/api/world-model/evidence/runtime-event"
      }
      template {
        data        = <<EOH
{{ with nomadVar "feex/core/env" }}{{ . }}{{ end }}
EOH
        destination = "secrets/env"
        env         = true
      }
    }
  }
}
```

Collector script contract (`deploy/nomad/collector/collect.sh`, ~80 lines, fully specified at implementation):

1. `nomad job status -json feex-core feex-gpu` + `nomad alloc status -json <alloc>` for each alloc; extract `JobID`, `Namespace`, `Datacenter`, `ClientStatus`, `DesiredStatus`, `TaskStates`, deployment `Status`.
2. Load last snapshot from `nomad kv get feex/runtime/last-seen` (JSON map `allocID → {clientStatus, desiredStatus, jobStatus}`).
3. Diff → emit events for transitions only; extract `commitSha` from job `Meta`/`task env IMAGE_TAG` (`sha-<7+ hex>` pattern) or `imageDigest` from image ref; leave unresolved otherwise (R10).
4. Build `{ events: [...] }`, sign `HMAC-SHA256(WORLD_MODEL_EVIDENCE_SECRET)`, POST with `x-feex-evidence-signature`.
5. On 2xx → `nomad kv put` new snapshot. On failure → exit 1, KV untouched → next run re-diffs (at-least-once; server dedupes via deterministic `eventId = sha256("nomad:" + allocID + ":" + status + ":" + modifiedTime)[:32]`).

---

## 9. Requirements → Design Map

| Req | Design element |
|---|---|
| R1–R4 | §4.1 — existing `ingestBuildAttestation` + `provenance` metadata block; Dagger already emits both artifacts |
| R5–R6 | §10.1 — shared `verifyEvidenceSignature()`; 503 when secret unset (existing behavior preserved) |
| R7 | §4.1 — zod schema + `EVIDENCE_MAX_PAYLOAD_BYTES` size guard → 400 with `field` |
| R8 | §10.1 — one HMAC helper reused by both endpoints |
| R9–R10 | §8.2 collector diffing Nomad API; commit SHA from job meta/image tag |
| R11–R12 | §5.1–5.2 emitters → `runtime-event.service.ts` mapping |
| R13 | §4.2 — nullable `commitSha`/`sourceRef`; ops project fallback |
| R14, R34 | §6 bounded queue; enqueue is O(1) sync push |
| R15, R36 | §6 retry buffer, drop-oldest, failure/drop counters |
| R16, R45 | §4.2 skew clamp + `skewFlagged`/`timestampSkewMs` |
| R17 | §4.2 — runtime rows are ordinary `WorldModelEvidence` ordered by `observedAt desc` |
| R18 | §6 `source_stale_seconds` gauge aged by timer |
| R19–R25 | §7.3 metric table; `collectDefaultMetrics()` for R25 |
| R26–R27 | §7.2 — pure in-memory exposition |
| R28 | §7.2 — `/health/metrics` documented as JSON probe; canonical = `/metrics` |
| R29–R32 | §8.1 scraper job spec + promtool block ingest |
| R33 | §7.4 — enum/allowlist labels; schema `sourceSystem` enum |
| R35 | §6 Bull-optional drain path |
| R37 | §4.2 event-type allowlists; sync 400 / async drop+counter |
| R38 | §10.2 — `hardQueryRateLimiter` on new POST route |
| R39 | §4.2 `sourceSystem`/`observedAt`/`commitSha` in metadata; `/evidence` renders existing fields |
| R40 | §6 `redactForEvidence()` before persistence |
| R41 | §7.2 `METRICS_BEARER_TOKEN` unset → 503; queue bounds env-defaulted |
| R42 | §6 structured ingest logs with correlationId |
| R43 | §7.2 Caddy 404 + bearer + cluster-internal scraping |
| R44 | §5.1 correlated batch emit from gateway loop |

---

## 10. Cross-Cutting Details

### 10.1 Shared HMAC verification

Extract from `world-model.ts:357-372` into `server/lib/services/evidence/evidence-auth.ts`:

```ts
export function verifyEvidenceSignature(req: RawRequest): "ok" | "not_configured" | "invalid"
```

Returns 503/401 semantics identical to today; both `/evidence/build-attestation` and `/evidence/runtime-event` call it. Signature covers `req.rawBody` (already captured — `world-model.ts:366`).

### 10.2 Rate limiting & route shape

```ts
router.post("/evidence/runtime-event", hardQueryRateLimiter, asyncHandler(async (req: RawRequest, res) => {
  const auth = verifyEvidenceSignature(req);
  if (auth === "not_configured") return res.status(503).json({ success:false, error:"Evidence ingestion is not configured" });
  if (auth === "invalid")        return res.status(401).json({ success:false, error:"Invalid evidence signature" });
  const parsed = runtimeEventsBatchSchema.safeParse(req.body);   // { events: RuntimeEvent[] } max 100
  if (!parsed.success) {
    metrics.ingestRejected.inc({ reason: "invalid_schema" });
    return res.status(400).json({ success:false, error:"Invalid runtime events", issues: parsed.error.issues.slice(0,10) });
  }
  const accepted = evidenceIngestQueue.enqueue({ kind:"runtime-events", payload: parsed.data });
  res.status(202).json({ success:true, data:{ accepted, queued: accepted } });
}, { status: 400, fallbackMessage: "Invalid runtime events" }));
```

Build-attestation handler changes only in that `await ingestBuildAttestation(req.body)` becomes `evidenceIngestQueue.enqueue({ kind:"build-attestation", payload: req.body })` — response stays `202` (already async-shaped). Validation moves into the worker; **invalid payloads discovered at drain time are dropped-with-log + counter** rather than 400 — acceptable because CI callers treat 202 as fire-and-forget; synchronous schema pre-validation still runs in the route for the cheap fields (`repository`, `commitSha` presence) so grossly malformed requests still get 400.

### 10.3 Startup wiring (`server/index.ts`)

- `createServer()` (used by Cloud Functions export too): mounts routes + metrics middleware only — **no** worker interval, no Bull processors (mirrors existing `bullQueueWorkers: active: !isServerless` capability flag, `health.ts:105`).
- `startServer()`: after `httpServer.listen`, call `evidenceIngestQueue.start()` + `metricsRuntime.start()` (event-loop lag sampler). Both wrapped in try/catch — observability must never block readiness (AGENTS.md #8).

### 10.4 Environment variables (R41)

| Var | Default | Purpose |
|---|---|---|
| `WORLD_MODEL_EVIDENCE_SECRET` | — (required for ingest) | existing; HMAC secret |
| `METRICS_BEARER_TOKEN` | unset → `/metrics` 503 | scrape auth |
| `EVIDENCE_MAX_PAYLOAD_BYTES` | `8388608` | R7 size guard |
| `INGEST_QUEUE_MAX` | `1000` | in-memory bound |
| `INGEST_RETRY_MAX` | `500` | DB-down buffer bound |
| `INGEST_BATCH_SIZE` | `50` | drain batch |
| `EVENT_SKEW_TOLERANCE_MS` | `300000` | R45 clamp window |
| `OPS_PROJECT_REPOSITORY` | `feexsystems/feexsystems` | fallback project for SHA-less events |

All documented in `server/lib/config/validate-env.ts` optional-vars section.

---

## 11. Testing Plan (Vitest + MSW, colocated)

- `server/lib/services/evidence/__tests__/runtime-event.service.test.ts` — schema accept/reject per eventType allowlist; deterministic `eventId`; upsert idempotency (R3-analog); skew clamping (R45); SHA-less persistence (R13); correlation pairing (R44). Mock `prisma` per existing service-test patterns.
- `server/routes/__tests__/runtime-event.route.test.ts` — MSW/Express supertest-style: 401 bad signature, 503 unset secret, 400 schema violation, 202 happy path with queue stubbed.
- `server/lib/metrics/__tests__/registry.test.ts` — exposition contains all required families; `register.clear()` between tests.
- `server/ai/providers/__tests__/circuit-breaker.observability.test.ts` — fake listener receives `closed→open`, `open→half-open` (via `canExecute` probe), `half-open→closed` (via `recordSuccess` after probe).
- `server/sandbox/__tests__/sandbox-manager.events.test.ts` — existing fake `spawnFn`/`clientFactory` + fake emitter; assert created/destroyed/failed emissions.
- `evidence-ingest-queue.test.ts` — full queue, drop-oldest, DB-down retry buffer, Redis-down direct-drain path.
- Manual/integration: `nomad job validate` both new HCL files; curl `/metrics` with/without token; kill Redis → ingest still 202s.

---

## 12. Risks & Open Questions

1. **Nomad API reachability from collector job**: the collector needs `NOMAD_ADDR` + token. If jobs run on clients without agent access, alternatives: Consul catalog query, or Nomad `serviceregistration` checks. **Open**: confirm cluster topology at implementation; the server contract (HMAC endpoint) is unaffected either way.
2. **promtool block granularity**: `create-blocks-from openmetrics` creates blocks per scrape — at 60 s intervals this yields many tiny blocks; Prometheus compaction handles it, but retention should be tuned (`--storage.tsdb.retention.time`). Acceptable for an ops store; revisit if volume grows.
3. **`/metrics` on port 8080 vs Caddy**: scrapes bypass Caddy entirely (direct alloc address). If operators later front metrics with a Prometheus server, add a Consul service or Caddy internal site — out of scope.
4. **Bull `bull@4` (not BullMQ)**: repo uses legacy `bull`; the evidence queue copies `ai-queue.service.ts` patterns. Bull is in maintenance mode — acceptable since Redis is an accelerator, not a requirement (§6).
5. **Circuit `open→half-open` detection**: `state` is computed, not stored; transition detection relies on comparing `state` before/after each mutating call. A `half-open→open` re-failure while `probing` needs care: `recordFailure` during probe must emit `half-open→open`. Covered in §5.1 but worth a dedicated test.
6. **Serverless mode**: metrics middleware + routes work under Cloud Functions export; queue/worker do not start (capability-flagged). `/metrics` still serves in-memory counters — fine.
7. **Dagger change surface**: requirements say don't modify build logic "beyond emitting the new attestation artifacts it already nominally supports" — `buildAndAttest` already emits in-toto + CycloneDX; only optional `missingArtifacts` passthrough may be added. If zero Dagger changes are desired, R2's `missingArtifacts` can be computed entirely server-side.
