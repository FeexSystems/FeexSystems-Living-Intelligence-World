# Runtime Observability

Evidence-backed build provenance + runtime operational truth, backed by a
Prometheus-compatible metrics endpoint scraped by Nomad batch jobs.
Spec: `.claude/specs/runtime-observability/` (R1–R45).

## Components

| Component | Path | Purpose |
|---|---|---|
| Evidence ingest queue | `server/lib/services/evidence/evidence-ingest-queue.ts` | Bounded in-memory + Bull queue; never blocks request paths |
| Runtime events | `server/lib/services/evidence/runtime-event.service.ts` | Zod schema, deterministic eventIds, skew clamp, Evidence/Event rows |
| Build attestations | `server/lib/services/evidence/build-attestation.service.ts` | SLSA + SBOM ingestion (extended: `missingArtifacts`, provenance metadata) |
| HMAC auth | `server/lib/services/evidence/evidence-auth.ts` | Shared `x-feex-evidence-signature` verification |
| Metrics registry | `server/lib/metrics/registry.ts` | prom-client `Registry` singleton, all metric families |
| HTTP/SSE metrics | `server/lib/metrics/http-metrics.ts`, `sse-metrics.ts` | Middleware + stream hooks |
| `/metrics` route | `server/routes/metrics.ts` | Bearer-auth'd Prometheus exposition |
| Emitters | `server/ai/providers/circuit-breaker.ts`, `server/lib/services/ai-gateway.service.ts`, `server/sandbox/sandbox-manager.ts` | In-process lifecycle events → evidence queue |
| Scraper job | `deploy/nomad/feex-metrics-scraper.nomad.hcl` + `deploy/metrics-scraper/` | 60 s periodic scrape → TSDB host volume |
| Collector job | `deploy/nomad/feex-nomad-events.nomad.hcl` + `deploy/nomad/collector/collect.sh` | 60 s periodic Nomad state diff → signed POST |

## Environment variables

| Var | Default | Purpose |
|---|---|---|
| `WORLD_MODEL_EVIDENCE_SECRET` | — (required for ingest) | HMAC-SHA256 secret for `x-feex-evidence-signature` on both evidence endpoints |
| `METRICS_BEARER_TOKEN` | unset → `/metrics` returns 503 | Bearer token required on `GET /metrics` |
| `EVIDENCE_MAX_PAYLOAD_BYTES` | `8388608` | Max payload size for evidence ingestion (R7) |
| `INGEST_QUEUE_MAX` | `1000` | In-memory ingest queue bound (drop-oldest beyond) |
| `INGEST_RETRY_MAX` | `500` | DB-down retry buffer bound |
| `INGEST_BATCH_SIZE` | `50` | Drain batch size per tick |
| `EVENT_SKEW_TOLERANCE_MS` | `300000` | Runtime-event timestamp skew clamp (R45) |
| `OPS_PROJECT_REPOSITORY` | `feexsystems/feexsystems` | Fallback World Model project for SHA-less runtime events (R13) |
| `EDGE_SHARED_SECRET` | unset → no-op | When set, `/api/*` requires `X-Feex-Edge-Auth` — the collector sends it automatically when present |

## Endpoints

- `POST /api/world-model/evidence/build-attestation` — HMAC-signed build
  attestations (SLSA provenance + SBOM). 202 = queued.
- `POST /api/world-model/evidence/runtime-event` — HMAC-signed batch of
  normalized runtime events (`{ events: RuntimeEvent[] }`, max 100). 202 = queued.
- `GET /metrics` — **canonical Prometheus target**. Requires
  `Authorization: Bearer $METRICS_BEARER_TOKEN`; 503 when unset.
- `GET /health/metrics` — JSON process-health probe for admin dashboards
  (unchanged; NOT the Prometheus target — R28).

Caddy returns `404` for public `/metrics` requests; scrapes must reach the
alloc directly inside the cluster network (`http://<alloc>:8080/metrics`).

## Event sources

- **circuit-breaker**: `circuit-transition`, `provider-failover` — emitted
  in-process by `server/ai/providers/circuit-breaker.ts` + the AI gateway.
- **sandbox**: `sandbox-created|destroyed|failed|alloc|free` — emitted by
  `SandboxManager` (4th `deps.emitter`, wired in `fromEnv()`).
- **nomad**: `alloc-placed|alloc-terminal|job-registered|job-deregistered|deployment-status`
  — emitted by the `feex-nomad-events` periodic job diffing Nomad API state.

## Degradation

- Redis down → ingest drains the in-memory buffer directly to Prisma (Bull is
  an accelerator, not a requirement).
- DB down → jobs move to a bounded retry buffer; drop-oldest +
  `runtime_observability_ingest_dropped_total`; drain pauses 30 s after 5
  consecutive DB failures.
- Malformed payloads → 400 (sync endpoints) or drop+log (worker), counted via
  `runtime_observability_ingest_rejected_total` / `..._dropped_total`.
- Unreachable event sources show rising
  `runtime_observability_source_stale_seconds{source=...}` — never fabricated.

## Operational notes

- The ingest worker starts only in `startServer()` (persistent process), never
  in `createServer()`/serverless — same capability model as Bull workers.
- `nomad job validate deploy/nomad/feex-metrics-scraper.nomad.hcl` and
  `deploy/nomad/feex-nomad-events.nomad.hcl` before `nomad job run`.
- TSDB volume: `/opt/feex/prometheus-tsdb` on the scraper client (tune
  `--storage.tsdb.retention.time` if block count grows — see design §12.2).
- Collector KV snapshot: `nomad kv get feex/runtime/last-seen` — delete it to
  force a full re-diff (server dedupes anyway).
