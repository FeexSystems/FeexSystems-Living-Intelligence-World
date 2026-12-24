# FEEXSYSTEMS Service Catalogue

**Status:** verified against source on 2026-12-24 (branch `repo-intel-audit`, commit `dc0988c`)
**Scope:** `server/lib/services/*.ts` (110 modules). Descriptions are taken from each module's own docstring; modules without docstrings are marked *(undocumented)*. This catalogue records what exists in code — it does not assert deployment or live health.

## World Model & Evidence

| Service | Purpose (from source docstring) |
|---|---|
| `world-intelligence.service.ts` | Reads canonical World Model records; provider-neutral structured interpretation (Mission 003) |
| `world-interpretation.ts` | Pure, DB-free interpretation primitives; LLM interprets, never mutates canonical facts |
| `world-model-maintenance.service.ts` | Autonomous re-sync, re-embed, orphan cleanup; cron/Bull safe |
| `temporal-reconstruction.service.ts` | Commit/date-level temporal reconstruction over `world_model_events` |
| `github-pinned.service.ts` | Server-side verification that a commit SHA exists for a repo (only sanctioned evidence path for pinned SHAs) |
| `webhook-provisioning.service.ts` | Automated GitHub webhook provisioning for World Model repos (needs `GITHUB_TOKEN` + `WORLD_MODEL_EVIDENCE_SECRET`) |
| `claim-proof.service.ts` | Verifies WorldModelInterpretation claims are backed by actual evidence |
| `staleness-detection.service.ts` | Detects interpretation records gone stale after evidence changes |
| `hybrid-retrieval.service.ts` | Hybrid graph + vector + keyword ranking for Navigator/Omni grounding |
| `llm-grounded.service.ts` | Provider-neutral grounded answer generation over World Model retrieval |
| `navigator-enrichment.service.ts` | Attaches optional AI enrichment metadata to navigator retrieval results |
| `bigquery.service.ts` | Streams high-frequency World Model events / evidence verifications / telemetry to BigQuery |
| `bigquery-agent-analytics.ts` | Streams agent interaction data to BigQuery (non-blocking) |
| `embedding.service.ts` | pgvector embeddings for projects/technologies/artifacts (OpenAI text-embedding provider) |
| `query-cache.service.ts` | Redis-backed cache for World Model graph, project lists, technology catalogs |
| `redis-pubsub.service.ts` | Redis Pub/Sub fan-out for multi-instance WebSocket state |

## AI Platform

| Service | Purpose |
|---|---|
| `ai-gateway.service.ts` | Synchronous provider-neutral AI abstraction; provider chain cloud (Gemini/OpenAI) ↔ sovereign GPUStack ↔ local runtime, with per-provider circuit breaking and GPU-tier warming detection |
| `ai-registry.service.ts` | Registry of AI services/providers; **rejects duplicate ids** (F06 fix, commit `ad974d9`) |
| `ai.service.ts` / `ai-request.service.ts` / `ai-queue.service.ts` / `ai-websocket.service.ts` / `ai-analytics.service.ts` / `ai-concurrency.service.ts` / `ai-provider.service.ts` | Request orchestration, Bull queue, WS streaming, usage analytics, circuit breakers/semaphores, provider HTTP layer |
| `analytics-agent.service.ts` / `custom-agent.service.ts` | Tier-1 preset and custom agents; persistence errors now propagate (F03 fix, commit `e2c19a5`) |
| `agent-observability.service.ts` | Evidence-first agent-behavior observability (parallel to Evidence Fabric) |
| `a2a-mesh.service.ts` | Agent discovery over the caller's own MCP catalog (owner-scoped) |
| `omni-agent-roster.ts` | Loads canonical FEEX multi-agent roster (`.agents/feex-command/agents.*`) |
| `omni-command.service.ts` | Omni-Command: hybrid retrieval grounding + LLM UI-direction choice |
| `omni-task.service.ts` / `omni-workspace.service.ts` / `omni-workspace-execution.ts` / `omni-execution-queue.ts` / `omni-context.service.ts` / `omni-diff.ts` / `omni-egress-policy.ts` / `omni-github-publish.ts` / `omni-project-policy.service.ts` | OMNI Agentic IDE: durable coding tasks, workspace boundary (db provider), Bull execution queue, bounded context bundles, unified-diff generation, sandbox egress policy, scoped branch/PR publication, per-project governance policies |
| `kfcAgentService.ts` | KFC 5-stage spec-development pipeline (requirements → …) |
| `gemini.service.ts` / `gemini-live.service.ts` | Gemini provider implementation; Gemini Live bidirectional session manager |
| `gpu-tier.service.ts` | GPU tier state probe — distinguishes scaled-to-zero/warming from provider-down |
| `server/ai/providers/*` | `gpustack.ts`, `circuit-breaker.ts`, `provider-errors.ts` |

## Knowledge & Documents

| Service | Purpose |
|---|---|
| `knowledge.service.ts` | Ingestion (type/size validation, private GCS storage, native-text/PDF extraction, chunking) + evidence-linked Q&A; honest `EXTRACTION_UNAVAILABLE` for unscannable PDFs (F09) |
| `pdf-extraction.ts` | Dependency-free FlateDecode PDF text extraction; returns `null` rather than claiming success |
| `knowledge-retrieval.ts` | Pure retrieval primitives; `rankChunksByRelevance` ranks candidate window by query-term coverage (F05 fix, commit `ad974d9`) |
| `knowledge-search.service.ts` | Search/filter/faceted navigation over knowledge documents |
| `deduplication.service.ts` | Detects/merges duplicate knowledge documents by content |

## Billing, Subscriptions & Usage

| Service | Purpose |
|---|---|
| `subscription.service.ts` | Plans, user subscriptions, limits (`getSubscriptionLimits`, `canPerformAction`), cancel/update; tenant-key aware via ALS |
| `paystack.service.ts` | Paystack initialize/verify/webhook (HMAC-SHA512); `activateSubscriptionFromPayment` writes Subscription rows with interval-aware period end (F08 fix, commit `dc0988c`) |
| `billing.service.ts` / `billing-event.service.ts` | Usage billing calculation; billing outbox events (`emitBillingEvent`) |
| `entitlement.service.ts` | Plan-limit resolution incl. cache invalidation |
| `usage-metering.service.ts` | Emits `usage.threshold` BillingEvents at 80%/95% of plan limits |
| `usage.service.ts` | Provider-measured AI token metering (REQ-SEC-055) |
| `platform-audit.service.ts` | Platform audit + usage recording via `TeamActivityLog` + `PlatformUsageEvent` |

## Teams, Auth & Administration

| Service | Purpose |
|---|---|
| `team.service.ts` / `team-activity-emitter.ts` / `team-activity.websocket.ts` | Team CRUD, memberships, invitations, workspaces, resource sharing, activity feed |
| `auth.service.ts` | Profile operations only — Firebase Auth owns identity/sessions |
| `user.service.ts` | User provisioning (idempotent first-sign-in, P2002 handling) |
| `session.service.ts` | Session records *(largely superseded by Firebase Auth)* |
| `admin.service.ts` | Admin dashboard metrics, user/subscription management, audit logs |
| `audit-log.service.ts` / `activity-log.service.ts` | Centralized audit + activity logging |
| `idempotency.service.ts` | Cross-vertical idempotency-key validation |
| `workflow.service.ts` / `maintenance-workflow.service.ts` | Shared tenant-scoped workflow run/step contract; maintenance-request workflow integration |
| `operations.service.ts` / `operations-classifier.ts` | Enquiry intake → deterministic/AI classification → draft response (Mission 001) |

## Product Verticals

| Service | Purpose |
|---|---|
| `rental.service.ts` / `rental-classifier.ts` / `rent-payment.service.ts` / `tenancy-overlap.service.ts` | RentAll SmartOps: properties/units/tenancies/maintenance (tenant-scoped). **Rent-payment is PARTIAL/not exposed** — no callers, no routes (F10, commit `dc0988c`) |
| `farm-plug.service.ts` | FarmPlug AI: farms/plots/observations/advisory requests; advisories grounded in `USER_PROVIDED_TEXT` only, labeled honestly (F11, commit `dc0988c`) |
| `cross-product-ai.service.ts` | Cross-product reasoning pipeline enquiry → interpretation → advisory (Priority 3) |
| `image.service.ts` / `database.service.ts` / `cache.service.ts` / `monitoring.service.ts` / `analytics-config.service.ts` / `metric-executor.service.ts` / `living-engineering.service.ts` / `living-intelligence.service.ts` / `custom-agent.service.ts` / `validate-subscription.ts` / `index.ts` / `navigator-enrichment.service.test.ts` | Misc/utility modules; several are *(undocumented)* or test-adjacent — treat as unverified until individually traced |

## Security & DevOps

| Service | Purpose |
|---|---|
| `security.service.ts` / `security-scan-processor.service.ts` / `security-scan-queue.service.ts` / `security-scan-request.service.ts` / `security-scanner-registry.service.ts` / `security-cron.service.ts` / `security-websocket.service.ts` | Scan orchestration, Bull queue, scanner registry, cron, CVE DB (`cve-database.service.ts`), WS streaming |
| `vulnerability-alerting.service.ts` / `vulnerability-remediation.service.ts` / `vulnerability-reporting.service.ts` | Alerting, remediation tickets/progress, dashboard/reporting/compliance |
| `pipeline.service.ts` / `deployment-tracking.service.ts` / `deployment-websocket.service.ts` / `repository.service.ts` | DevOps pipelines, deployments, OAuth repository connection |
| `e2b-execution.service.ts` / `e2b-job.service.ts` | E2B sandbox execution fabric (Phase 1 adapter / Phase 2 job service) |
| `mcp-tool-registry.service.ts` | MCP tool registry — catalog/runtime separation, default-deny executable model (F00b, verified no_change_needed) |

## Marketing & Telemetry

| Service | Purpose |
|---|---|
| `analytics.service.ts` | User-event tracking |
| `gcs.service.ts` | GCS artifact/media/proof storage (private by default) |
| `cache.service.ts`, `telemetry-websocket.service.ts`, `websocket-notification.service.ts` | Infra support |
