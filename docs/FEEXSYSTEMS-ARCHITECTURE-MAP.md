# FEEXSYSTEMS Architecture Map

**Status:** verified against source on 2026-12-24 (branch `repo-intel-audit`, commit `dc0988c`)
**Scope:** runtime topology as implemented in source. "Verified" = traced in code during this audit; "environment-bound" = depends on deployed infra/credentials not exercised locally.

## Topology

```
Browser (React 19 SPA, client/)
  │  React Router 7 routes; browser is a read-model projection (AGENTS.md principle 6)
  ▼
Vite dev server / static SPA  ──►  Express 5 API (server/index.ts)
                                     │
        ┌────────────────────────────┼─────────────────────────────┐
        ▼                            ▼                             ▼
  PostgreSQL 15 + pgvector      Redis (ioredis + Bull)         Firebase Auth
  (Prisma, 87 models)           (queues, pub/sub fan-out,       (identity, sessions;
                                 query cache)                   server/lib auth.service
                                                                 = profile ops only)
        │                            │
        ▼                            ▼
  BigQuery telemetry sink      Bull workers (security scans,
  (world-model events,         omni execution jobs, AI queue)
   evidence verifications)
        │
        ▼
  External providers: Gemini / OpenAI / GPUStack (ai-gateway provider chain)
  Paystack (billing), GitHub (webhooks + pinned-SHA verification),
  GCS (artifact storage), E2B (sandbox execution), Deepgram/ElevenLabs-class
  voice providers (lab-voice), remote BigQuery fn proxy (/api/bq-remote)
```

## Layers

1. **Client** — `client/`: pages (`App.tsx` route table), `components/sovereign/` (independent `/world` runtime), `world-model/` (canonical PLANETARY_ECOSYSTEMS registry + types), landing cinematic boundary, Radix/Tailwind UI kit, Three.js spatial views with `dpr={[1,2]}` safeguards.
2. **API edge** — `server/index.ts`: ~35 `/api/*` mounts (see `FEEXSYSTEMS-API-CATALOGUE.md`), health/readiness endpoints, SSE streams (telemetry, omni-command, omni-task events), webhook receivers (GitHub HMAC-SHA256, Paystack HMAC-SHA512). Non-blocking infra init (principle 8).
3. **Routes → services** — `server/routes/*.ts` are thin controllers; logic lives in `server/lib/services/` (110 modules, catalogued in `FEEXSYSTEMS-SERVICE-CATALOGUE.md`). Tenant scoping via `tenantIsolationMiddleware` + ALS tenant context (`subscription.service.ts` resolves tenant key ALS-first).
4. **Domain services** — grouped: World Model & Evidence; AI platform (gateway/registry/queue/observability/OMNI); Knowledge; Billing/Subscriptions/Usage; Teams/Auth/Admin; Product verticals (RentAll, FarmPlug, Operations); Security & DevOps; Marketing.
5. **Persistence** — Prisma schema (`prisma/schema.prisma`, 87 models): SaaS models (teams, subscriptions, billing events, usage) + World Model entities (projects, repositories, artifacts, technologies, `world_model_events`, evidence records, interpretations).
6. **Async** — Bull queues (`server/worker.ts` entrypoint) for security scans, OMNI execution jobs, AI requests; Redis pub/sub for multi-instance WebSocket fan-out.
7. **Sandboxing** — `server/sandbox/` Firecracker microVM client + `omni-egress-policy.ts` egress posture + `e2b-execution.service.ts`/`e2b-job.service.ts` provider boundary. Environment-bound (needs Firecracker host / E2B credentials).
8. **Deploy** — `deploy/`: Caddy (SPA + `/api` reverse proxy, SSE flush), Nomad jobs (`feex-core`, `feex-gpu`), Postgres 15+pgvector with pgBackRest WAL archiving. Declarative; live validation environment-bound.
9. **CI** — `.dagger/` Dagger module (validate, build+attest+ingest); GitHub Actions run the module with `DAGGER_CLOUD_TOKEN`, `NPM_TOKEN`, `WORLD_MODEL_EVIDENCE_SECRET`. Check-run evidence on PR head `6490404` recorded in `evidence.md`.

## Canonical principles → code anchors

| Principle | Anchor |
|---|---|
| Canonical data + model reasoning | `world-interpretation.ts` (LLM interprets, never mutates), `world-intelligence.service.ts` |
| Graph, not list | Prisma World Model relations; `/api/world-model/graph` |
| Evidence, not claims | Evidence Fabric (`/api/world-model/evidence/*`, HMAC ingestion), `claim-proof.service.ts`, `github-pinned.service.ts` |
| Provider-neutral intelligence | `ai-gateway.service.ts` provider chain, `ai-registry.service.ts`, `server/ai/providers/` |
| Spatial meaning | `client/components/sovereign/`, `SpatialWorld.tsx` |
| Browser as projection | Server-canonical state; client read models |
| Dual-mode routing | `App.tsx` public vs guest-auth redirects |
| Non-blocking init | `server/index.ts` startup ordering |
| WebGL 60fps | `dpr={[1,2]}` canvases; GLSL plugins in `vite.config.ts` + `vitest.config.ts` |

## Cross-cutting services

- **AutoResearch flywheel** — `workers/autoresearch/` + Airflow DAG `autoresearch_world_model`; mutable `retrieval_config.ts` only; immutable guardrails/evaluator/search-space; shadow-canary via `/api/world-model/navigator/shadow`; Pareto frontier `best_score.json`; append-only history.
- **Observability** — `agent-observability.service.ts` (agent behavior, evidence-first), `bigquery*.ts` telemetry sinks, `audit-log.service.ts`/`platform-audit.service.ts`, admin slow-queries endpoint.
- **Idempotency** — `idempotency.service.ts` cross-vertical key validation; billing outbox events (`billing-event.service.ts`, `emitBillingEvent`); usage threshold events at 80%/95%.

## Known architectural caveats (audit-verified)

- `session.service.ts` largely superseded by Firebase Auth (profile ops only in `auth.service.ts`).
- `rent-payment.service.ts` exists but has no route/service callers — PARTIAL surface (F10).
- FarmPlug advisories are text-grounded in user input, not sensor telemetry (F11).
- MCP tool registry enforces catalog/runtime separation with default-deny executable model — F00b verified `no_change_needed`.
