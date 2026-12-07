# Runtime Observability — Implementation Tasks

**Status:** done
**Updated:** 2026-12-07

Spec: `.claude/specs/runtime-observability/requirements.md` (R1–R45) · Design: `design.md`

Phases are dependency-ordered. Tasks within a phase are mostly independent; cross-phase
dependencies are called out explicitly.

---

## Phase 1 — Evidence schema & shared infrastructure

### 1. Environment variables and config

- [x] 1.1 Add optional env vars to `server/lib/config/validate-env.ts`: `METRICS_BEARER_TOKEN`, `EVIDENCE_MAX_PAYLOAD_BYTES` (default `8388608`), `INGEST_QUEUE_MAX` (default `1000`), `INGEST_RETRY_MAX` (default `500`), `INGEST_BATCH_SIZE` (default `50`), `EVENT_SKEW_TOLERANCE_MS` (default `300000`), `OPS_PROJECT_REPOSITORY` (default `feexsystems/feexsystems`). Verify: `npm run typecheck` passes; vars readable via existing config accessor with safe defaults.
- [x] 1.2 Create `server/lib/services/evidence/evidence-auth.ts` exporting `verifyEvidenceSignature(req)` returning `"ok" | "not_configured" | "invalid"`, extracted from the inline HMAC check at `server/routes/world-model.ts:~357-372` (covers `x-feex-evidence-signature` over `req.rawBody` vs `WORLD_MODEL_EVIDENCE_SECRET`). Verify: unit test asserts 503 semantics when secret unset, 401 on bad/missing signature, ok on valid HMAC.

### 2. Shared metrics registry (needed by queue + routes)

- [x] 2.1 Add `prom-client` dependency (`npm install prom-client`). Verify: `npm ls prom-client` resolves; lockfile updated.
- [x] 2.2 Create `server/lib/metrics/registry.ts`: typed singleton wrapping `prom-client` `Registry`; `collectDefaultMetrics()`; all metric families from design §7.3 (HTTP histogram/counter, SSE gauges/histograms/counters, circuit gauges/counters, sandbox gauges/counters/histograms, ingest accepted/rejected/latency/queue-depth/failures/dropped, `runtime_observability_source_stale_seconds`); `register.getSingleMetric()` guards for HMR; ~120-series cardinality cap documented in header. Verify: `server/lib/metrics/__tests__/registry.test.ts` asserts every required family name appears in `await registry.metrics()` after `register.clear()` + simulated increments.
- [x] 2.3 Create `server/lib/metrics/http-metrics.ts`: Express middleware recording `http_request_duration_seconds` histogram + `http_requests_total` counter with `route_class` ∈ {api, health, metrics, static, other} derived from path prefix (never raw path). Verify: unit test hits middleware with fake req/res for `/api/x`, `/health`, `/metrics`, `/assets/x.js` and asserts correct labels.
- [x] 2.4 Create `server/lib/metrics/sse-metrics.ts`: `trackSseConnection(stream)` returning `{ onClose, onError }` hooks updating `sse_connections_active`, `sse_connection_duration_seconds`, `sse_disconnects_total` for `telemetry` and `omni-command`. Verify: unit test simulates connect/close/error and asserts gauge returns to 0 and counters increment.

### 3. Bounded evidence ingest queue

- [x] 3.1 Create `server/lib/services/evidence/evidence-ingest-queue.ts`: `IngestJob { kind: "build-attestation" | "runtime-events"; payload; enqueuedAt }`; bounded in-memory array (`INGEST_QUEUE_MAX`, drop-oldest + `ingest_dropped_total{reason="queue_full"}`); `enqueue()` is synchronous O(1); `start()` begins drain loop (batch `INGEST_BATCH_SIZE` per tick) callable only from `startServer`; Bull `evidence-ingest` queue mirror copied from `server/lib/services/ai-queue.service.ts` patterns (`bull@4`, `attempts: 3`, exponential backoff, lazy `getQueue()`); Redis-down path drains memory buffer directly to worker; DB-down retry buffer (`INGEST_RETRY_MAX`, drop-oldest + `ingest_dropped_total{reason="db_unavailable"}`); circuit breaker pausing drain 30 s after 5 consecutive DB failures; `runtime_observability_ingest_queue_depth` gauges for memory/bull/retry. Verify: `server/lib/services/evidence/__tests__/evidence-ingest-queue.test.ts` covers full-queue drop, DB-down retry, Redis-down direct drain, and 202-returning enqueue under load.
- [x] 3.2 Create `redactForEvidence()` helper (in `evidence-ingest-queue.ts` or `server/lib/services/evidence/redact.ts`) stripping keys matching `/api[_-]?key|secret|token|authorization|signature|prompt|completion/i` before persistence. Verify: unit test asserts secrets/signatures never appear in stored payload.
- [x] 3.3 Implement `runtime_observability_source_stale_seconds` aging: on each enqueue set last-seen per `sourceSystem`; 15 s interval ages the gauge; emits R18 staleness. Verify: unit test with fake timers shows gauge increasing when no events arrive.
- [x] 3.4 Wire structured ingest logging (R42): every enqueue/drain/reject emits `logger.info({ event: "evidence.ingest", correlationId, accepted|rejected, reason })` per `server/lib/logging` conventions. Verify: test spies on logger and asserts correlation ID present on accept and reject paths.

---

## Phase 2 — Runtime event service & route

- [x] 4.1 Create `server/lib/services/evidence/runtime-event.service.ts` with zod `runtimeEventSchema` + `runtimeEventsBatchSchema` (`{ events: RuntimeEvent[] }`, max 100) exactly per design §4.2, including per-`sourceSystem` event-type allowlists (`nomad`: alloc-placed/alloc-terminal/job-registered/job-deregistered/deployment-status; `circuit-breaker`: circuit-transition/provider-failover; `sandbox`: sandbox-created/destroyed/failed/alloc/free). Verify: schema unit tests accept valid events and reject unknown eventType, oversized batch, bad `commitSha` regex.
- [x] 4.2 Implement deterministic `eventId = sha256(sourceSystem + ":" + sourceRef/allocKey)[:32]` (min 8, max 128 chars) for server-side dedup of at-least-once collector delivery. Verify: same input → same ID; different status transitions → different IDs.
- [x] 4.3 Implement `ingestRuntimeEvents()` mapping per design §4.2: `WorldModelEvidence` rows (`evidenceType: "runtime-<sourceSystem>"`, `sourceUrl` derived URI never fabricated GitHub links, `sourceRef` nullable, `projectId` resolved via commitSha → project or `projectHint` repository match else `ensureStubProject` ops fallback `OPS_PROJECT_REPOSITORY`); `WorldModelEvent` mirror rows with `commitSha` column when resolvable; metadata provenance block (`eventId`, `sourceSystem`, `eventType`, `commitSha`, `imageDigest`, `correlationId`, `observedAt`, `receivedAt`, `timestampSkewMs`, `skewFlagged`). Verify: service test with mocked Prisma asserts row shapes for each sourceSystem and that SHA-less events persist with null commitSha (R13).
- [x] 4.4 Implement `observedAt` skew clamp (R16/R45): `occurredAt` clamped to `now ± EVENT_SKEW_TOLERANCE_MS`; outside window → receipt time for `observedAt`, store event ts + `skewFlagged: true` + `timestampSkewMs`. Verify: unit tests for in-window, out-of-window (±6 min), and missing `occurredAt` cases.
- [x] 4.5 Implement R44 correlation: when `provider-failover` and `circuit-transition` share `correlationId` in the same batch, both rows carry `metadata.correlationId` and identical `receivedAt`. Verify: service test ingests a correlated pair and asserts shared correlationId/receivedAt.
- [x] 4.6 Add `POST /evidence/runtime-event` route in `server/routes/world-model.ts` per design §10.2: `hardQueryRateLimiter` (R38), `verifyEvidenceSignature` → 503/401, batch schema → 400 with `issues` slice(0,10), `enqueue()` → 202 `{ accepted, queued }`; ingest rejected counter on `invalid_schema`. Verify: `server/routes/__tests__/runtime-event.route.test.ts` (MSW/Express) covers 401 bad signature, 503 unset secret, 400 schema violation, 202 happy path with queue stubbed, rate-limit 429.

### 5. Build-attestation extensions

- [x] 5.1 Extend `ingestBuildAttestation` in `server/lib/services/evidence/build-attestation.service.ts` (R2, R7): compute `missingArtifacts: ("slsaProvenance"|"sbom")[]` into `BuildAttestationResult`; add `Buffer.byteLength(JSON.stringify(input)) > EVIDENCE_MAX_PAYLOAD_BYTES` guard → `payload_too_large` error; ensure zod field errors map to HTTP 400 with `field` identifier. Verify: unit tests for both-artifacts, one-artifact (no throw, correct `missingArtifacts`), oversized payload, invalid `commitSha` field error.
- [x] 5.2 Add `provenance` metadata block to build evidence rows (R4/R39): `standard`, `predicateType`, `format`, `builderId`, `commitSha`, `imageDigest`, `artifactId`, `sourceSystem: "build-attestation"`, `receivedAt`. Verify: service test asserts metadata fields present on both `build-provenance` and `sbom` evidence rows.
- [x] 5.3 Refactor `build-attestation` route handler to enqueue via `evidenceIngestQueue.enqueue({ kind: "build-attestation", payload: req.body })` instead of awaiting ingestion; keep synchronous cheap-field pre-validation (repository/commitSha presence → 400) and 202 response. Verify: route test returns 202 with valid HMAC; worker drain test confirms row written asynchronously.

---

## Phase 3 — Event emitters (in-process sources)

- [x] 6.1 Extend `server/ai/providers/circuit-breaker.ts` (R11, R33): add `CircuitTransition` interface, `CircuitListener` type, `onTransition(fn)` registration, private `emitIfTransitioned(prev, next)` called at end of `recordSuccess`, `recordFailure` (incl. `half-open→open` re-failure while `probing`), and `canExecute` when `probing` flips (`open→half-open`). Module-level `setCircuitEvidenceSink(fn)`. Verify: `server/ai/providers/__tests__/circuit-breaker.observability.test.ts` asserts all four transition kinds reach the listener with correct from/to/failureCount/threshold.
- [x] 6.2 Wire circuit-breaker evidence sink at startup: `setCircuitEvidenceSink((t) => evidenceIngestQueue.enqueue({ kind: "runtime-events", payload: normalizeCircuitTransition(t, correlationId) }))` producing `circuit-transition` events (provider, fromState, toState, failureCount, threshold, cooldownMs). Verify: integration-style unit test enqueues and asserts `runtime-circuit-breaker` evidence metadata shape.
- [x] 6.3 Extend `server/lib/services/ai-gateway.service.ts` (R11, R22, R44): in `generate`/`generateObject` provider loops (~lines 137–153, 209–225), track request `correlationId` (already in `GatewayOptions`); on preferred-provider breaker block followed by lower-priority success, emit one `provider-failover` event sharing the transition's correlationId in the same batch. Increment `ai_provider_failovers_total{preferred_provider, served_by}` and update `ai_provider_circuit_state` gauge on each transition. Verify: gateway test with stubbed providers asserts single correlated batch, failover counter, and circuit-state gauge value.
- [x] 6.4 Extend `server/sandbox/sandbox-manager.ts` (R12, R23): add optional 4th constructor param `emitter?: (e: SandboxLifecycleEvent) => void`; emit `sandbox-created` after `client.start()` (~line 206), `sandbox-destroyed` in `finally` after `teardown()` (~line 295) with `durationMs`/`exitCode`, `sandbox-failed` on failure paths (~line 276) with redacted `failureReason` ≤256 chars. `SandboxManager.fromEnv()` wires emitter → `evidenceIngestQueue.enqueue(normalizeSandboxEvent(e))`. Increment `sandbox_vm_lifecycle_total` + `sandbox_job_duration_seconds`. Verify: `server/sandbox/__tests__/sandbox-manager.events.test.ts` using existing fake `spawnFn`/`clientFactory` asserts created/destroyed/failed emissions and that default `undefined` emitter keeps existing tests green.

---

## Phase 4 — `/metrics` endpoint

- [x] 7.1 Create `server/routes/metrics.ts` (R19, R26, R27, R41, R43): `GET /metrics` → bearer check `Authorization: Bearer ${METRICS_BEARER_TOKEN}`; env unset → 503 `metrics_not_configured`; response `registry.metrics()` with `Content-Type: text/plain; version=0.0.4; charset=utf-8`. Verify: route test asserts 401 without token, 401 wrong token, 503 unset env, 200 + valid exposition with token.
- [x] 7.2 Mount in `server/index.ts` **before** the `/api` 404 catch-all and outside `worldModelRoutes`; add `httpMetricsMiddleware` after `requestContext`; add comment documenting `/health/metrics` (`health.ts:~123`) remains the JSON admin probe and `GET /metrics` is the canonical Prometheus target (R28). Verify: boot test asserts `/metrics` returns Prometheus text not SPA HTML; `/health/metrics` still returns JSON.
- [x] 7.3 Wire SSE hooks: call `trackSseConnection("telemetry")` in `server/lib/services/world-model-telemetry-stream.ts` (or its route) and `trackSseConnection("omni-command")` in the omni-command stream route; `res.on("close")`/`on("error")` → `onClose`/`onError`. Verify: test opens/closes an SSE response and asserts `sse_connections_active` returns to 0 and `sse_disconnects_total` increments.
- [x] 7.4 Confirm exposition is pure in-memory (R26): no DB/Redis calls inside `GET /metrics` path; `registry.metrics()` only. Verify: code review + test with Prisma mocked to throw — scrape still 200.

---

## Phase 5 — Nomad jobs, Caddy, docs

- [x] 8.1 Create `deploy/metrics-scraper/` scraper image (Dockerfile + ~10-line script) per design §8.1.1: resolve target via Consul DNS/template, `curl -fsS -H "Authorization: Bearer $METRICS_TOKEN" http://<target>/metrics`, `promtool tsdb create-blocks-from openmetrics` into mounted `tsdb` host volume; non-zero exit on unreachable; clean exit on success. Verify: `docker build` succeeds; script `bash -n`/shellcheck clean.
- [x] 8.2 Create `deploy/nomad/feex-metrics-scraper.nomad.hcl` (R29–R32): `batch` job, `periodic { cron = "* * * * *" prohibit_overlap = true }`, `tsdb` host volume `/opt/feex/prometheus-tsdb`, `METRICS_TOKEN` via `nomadVar "feex/core/env"` template (`env = true`, `change_mode = "restart"`), no inline secrets. Verify: `nomad job validate deploy/nomad/feex-metrics-scraper.nomad.hcl` passes.
- [x] 8.3 Create `deploy/nomad/collector/collect.sh` (~80 lines) per design §8.2 contract: `nomad job status -json`/`nomad alloc status -json` for `feex-core`/`feex-gpu`, diff against `nomad kv get feex/runtime/last-seen`, normalize transitions to `RuntimeEvent[]`, extract `commitSha` from job Meta/`IMAGE_TAG` (`sha-<hex>`) or `imageDigest`, HMAC-SHA256 sign body with `WORLD_MODEL_EVIDENCE_SECRET`, POST to `/api/world-model/evidence/runtime-event` with `x-feex-evidence-signature`; on 2xx `nomad kv put` new snapshot, on failure exit 1 leaving KV un-advanced. Verify: `bash -n` + shellcheck; dry-run against stubbed `nomad`/`curl` fixtures produces correctly-signed payload (verify signature with `openssl dgst -sha256 -hmac`).
- [x] 8.4 Create `deploy/nomad/feex-nomad-events.nomad.hcl` (R9–R10): `batch` periodic job `cron = "* * * * *"`, `prohibit_overlap`, env `NOMAD_ADDR`, `API_ENDPOINT`, `template` block pulling `nomadVar "feex/core/env"` into `secrets/env` (`env = true`). Verify: `nomad job validate` passes; no plaintext secrets in file (grep for token-like strings).
- [x] 8.5 Update `deploy/caddy/Caddyfile` (R43): add explicit `respond /metrics 404` inside the site block so the public edge never proxies `/metrics` to the SPA fallback. Verify: `caddy validate`/`caddy adapt` clean; manual check that `GET /metrics` via Caddy returns 404 while direct alloc `:8080/metrics` returns exposition.
- [x] 8.6 Optional Dagger passthrough: in `.dagger/src/main.ts` confirm `provenanceJson`/`sbomJson` already flow to `build-attestation` ingest (lines ~127–134); add `missingArtifacts` passthrough only if server contract requires it — otherwise document zero-change decision (design §12.7). Verify: `npm run typecheck`; Dagger build emits attestation payload containing both artifacts.
- [x] 8.7 Document new env vars and operational notes (R41): update relevant docs (e.g., `docs/` observability section or README) covering `METRICS_BEARER_TOKEN`, ingest bounds, `/metrics` canonical target vs `/health/metrics`, and Nomad job names. Verify: docs render; every new env var from task 1.1 appears.

---

## Phase 6 — Tests & full verification

- [x] 9.1 Write remaining Vitest specs per design §11 not covered above: `runtime-event.service.test.ts` (schema allowlists, idempotency, skew, SHA-less, correlation), `runtime-event.route.test.ts`, `registry.test.ts`, `circuit-breaker.observability.test.ts`, `sandbox-manager.events.test.ts`, `evidence-ingest-queue.test.ts`. Verify: `npm test` — all new specs pass; existing suite unaffected.
- [x] 9.2 Verify R35/R36 degradation manually: stop Redis → ingest still returns 202 and evidence rows still written via direct-drain; stop DB → 202s continue, retry buffer fills, `ingest_dropped_total` increments, no request hangs. Verify: scripted test or manual run with counters observed via `/metrics`.
- [x] 9.3 Verify R17/R39 evidence surface: ingest runtime events, query `/api/world-model/evidence/:projectId`, confirm rows appear in `observedAt desc` order with `sourceSystem`/`commitSha` provenance labels distinguishable from build rows. Verify: integration test or curl + JSON inspection.
- [x] 9.4 Verify R31 scraper resilience: point scraper at unreachable `/metrics` → job exits non-zero, no partial TSDB block, next scheduled run retries automatically. Verify: run collector script against dead endpoint; confirm exit code and KV untouched.
- [x] 9.5 **Final full verification**: run `npm run typecheck`, `npm test`, `npm run build`; `nomad job validate` both new HCL files; boot `npm run dev`, curl `GET /metrics` with/without bearer token (200/401), POST a signed runtime-event batch and confirm evidence row; `git status` review of all changed files against design §3 component map. Verify: all commands green; every requirement R1–R45 traceable to a completed task above.
