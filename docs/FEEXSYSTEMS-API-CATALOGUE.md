# FEEXSYSTEMS API Catalogue

**Status:** verified against source on 2026-12-24 (branch `repo-intel-audit`, commit `dc0988c`)
**Scope:** Express mounts in `server/index.ts` (lines 207–289) and route definitions in `server/routes/*.ts`. Method+path pairs below are copied from route declarations; a small number of routes use sub-routers or middleware-mounted paths, so this is a faithful but not exhaustive inventory — treat it as a map, not a contract. Auth requirements are noted only where verified in source during the audit; "auth" below means the mount or route file applies `authMiddleware`/`tenantIsolationMiddleware` (see comments in `server/index.ts` ~lines 230–260 and each route file).

## Mounts (`server/index.ts`)

| Mount | Router file | Notes |
|---|---|---|
| `/api/demo`, `/api/chat` | inline handlers | Demo/chat shims |
| `/api/auth` | `auth.ts` | Firebase-backed profile ops |
| `/api/users` | `user.ts` | *(route file not inventoried line-by-line — see file)* |
| `/api/usage` | `usage.ts` | Usage metering |
| `/api/billing` | `billing.ts` | Billing events/history |
| `/api/subscriptions` | `subscriptions.ts` | Plans, current sub, usage, preview-change |
| `/api/paystack` | `paystack.ts` | Initialize/verify/webhook |
| `/api/bq-remote` | `bq-remote.ts` | Remote BigQuery function proxy |
| `/api/e2b` | `e2b.ts` | Sandbox run/jobs |
| `/api/ai` | `ai.ts` | AI services, requests, analytics, budgets |
| `/api/devops` | `devops.ts` | Pipelines, deployments, repos, analytics |
| `/api/security` | `security.ts` | Scans, CVE, alerts, remediation, compliance |
| `/api/teams` | `teams.ts` | Teams, invites, workspaces, resources, activity |
| `/api/admin` | `admin.ts` | Admin metrics/users/subscriptions/audit/system |
| `/api/world-model/intelligence` | `world-model-intelligence.ts` | Interpretation POST + GET |
| `/api/world-model/omni-command` | `omni-command.ts` | POST `/`, POST `/stream` (SSE) |
| `/api/omni/workspaces` | `omni-workspaces.ts` | Workspace CRUD/tree/files/run/preview |
| `/api/omni/tasks` | `omni-tasks.ts` | Task CRUD/patches/events/stream |
| `/api/omni/projects` | `omni-projects.ts` | Projects + per-project Omni policy |
| `/api/world-model/telemetry` | `world-model-telemetry-stream.ts` | GET `/stream` (SSE) |
| `/api/world-model` | `world-model.ts` | Projects, graph, evidence, temporal, navigator, webhook, providers, maintenance |
| `/api/robotics` | `robotics.ts` | *(not line-inventoried)* |
| `/api/lab/voice` | `lab-voice.ts` | Lab voice sessions |
| `/api/marketing/telemetry` | `marketing-telemetry.ts` | POST `/events`, GET entity events, GET `/stats` — **public GETs flagged in F07-b for human review** |
| `/api/marketing/intelligence` | `marketing-intelligence.ts` | Marketing intelligence routes |
| `/api/marketing` | `marketing.ts` → `marketing.routes.ts` | Claim graph, evidence traversal, twin snapshot, syndication — **authenticated write paths flagged in F07-a for human review** |
| `/api/ai-agents` | `ai-agents.ts` | Agent CRUD/query, observability, T2 metrics/dashboards, KFC stream |
| `/api/operations` | `operations.ts` | Enquiries lifecycle (approve/reject) |
| `/api/rental` | `rental.ts` | RentAll properties/units/tenancies/maintenance |
| `/api/farm` | `farm.ts` | FarmPlug farms/plots/observations/advisories |
| `/api/knowledge` | `knowledge.ts` | Documents CRUD + `/ask` |
| `/api/mcp` | `mcp.ts` | Plugins, connectors, catalog, tools, agents |
| `/api/errors` | `error-reporting.ts` | POST `/` client error ingest |
| `/api` (catch-all) | inline | 404 handler |

## Representative route inventory (per file)

- **`world-model.ts`**: GET `/projects`, `/graph`, `/evidence/projects`, `/temporal/:projectId`, `/temporal/:projectId/events`, `/navigator` (GET+POST), `/navigator/shadow`, `/providers/status`, `/maintenance/status`; POST `/webhook` (HMAC-SHA256), `/evidence/build-attestation`, `/evidence/runtime-event`.
- **`subscriptions.ts`**: GET `/plans`, `/current`, `/usage`, `/:id/details`; POST `/create`, `/preview-change`; PUT `/update`, `/:id`; DELETE `/cancel`, `/:id`.
- **`paystack.ts`**: GET `/config`, `/verify/:reference`; POST `/initialize`, `/webhook`.
- **`teams.ts`**: POST `/`, GET `/`, GET `/:id`, PUT `/:id`, DELETE `/:id`; POST `/:id/invite`, POST `/accept-invitation`; member/workspace/resource/activity subroutes.
- **`security.ts`**: POST `/scan`; GET `/scans`, `/scan/:id/results`, `/scan/:id/status`, `/scanners`, `/cve/*`, `/dashboard`, `/vulnerability-trends`, `/vulnerability-report`, `/alerts`, `/alert-rules`, `/remediation/*`; PUT/DELETE admin + alert-rule routes; POST `/schedule`, `/compliance-report`, `/notification-templates`, `/remediation/tickets*`.
- **`ai.ts`**: GET `/services`, `/services/:category`, `/requests`, `/stats`, `/analytics/*`; POST `/request`, `/analytics/budget-alert`; DELETE `/request/:id`; admin queue/analytics GETs.
- **`marketing.routes.ts`** (mounted under `/api/marketing`): GET `/claims/orphans`, `/claims/:id/graph`, `/products/:id/claim-graph`, `/evidence/dependencies`, `/evidence/traverse`, `*/neighborhood`, `/twin/snapshot`, `/syndication/status/:assetId`; POST `/claims/integrity-check`, `/evidence/propagate`, `/claims/:id/about`, `/syndication/schedule`.
- **`marketing-telemetry.ts`**: POST `/events`; GET `/events/entity/:entityType/:entityId`, `/stats`.
- **`omni-*.ts`**: workspace file/tree/run/preview lifecycle; task patches/events/SSE stream; project policies.
- **`e2b.ts`**: GET `/health`; POST `/run`, `/jobs`; GET `/jobs`, `/jobs/:id`; POST `/jobs/:id/cancel`.
- **`mcp.ts`**: plugin/connector CRUD; GET `/catalog`, `/tools`, `/tools/:name`, `/agents`; POST `/tools/execute`.
- **`operations.ts`**: POST `/enquiries`; GET `/enquiries`, `/:id`; POST `/:id/approve`, `/:id/reject`.
- **`rental.ts`**: properties/units/tenancies/maintenance-requests CRUD + status PATCH.
- **`farm.ts`**: farms/plots/observations/advisory-requests; GET `/health`.
- **`knowledge.ts`**: documents CRUD; POST `/ask`; GET `/health`.
- **`devops.ts`**: webhook receivers, repository connect/disconnect, pipelines CRUD+execute, deployments list/logs/cancel/rollback/retry/recovery, analytics overview/health/trends.
- **`admin.ts`**: metrics, users, subscriptions metrics/revenue, usage, security, evidence, audit-logs(+stats), permissions, system health/maintenance, slow-queries.
- **`ai-agents.ts`**: agents CRUD + `/agents/query`; observability log/evaluate/dashboard; T2 metrics + dashboards; POST `/kfc/stream`.
- **`billing.ts`**: calculate/history/estimate/process-all; usage events/period; admin revenue; events ack; usage recompute.
- **`usage.ts`**: `/current`, `/report`, `/history`, `/check/:action`, `/increment`, `/admin/aggregated`.
- **`auth.ts`**: GET `/me`, `/health`; POST `/google`.
- **`bq-remote.ts`**: POST `/:fn/:key` remote-function proxy.
- **`error-reporting.ts`**: POST `/`.

## Audit-relevant endpoint notes

- `GET /api/subscriptions/plans` — added/confirmed during F08 to serve the live plan catalog to the billing page.
- `GET /api/marketing/telemetry/events/...` and `GET /api/marketing/telemetry/stats` — **auth-gated (F07-b fix)**; POST /events remains public ingestion.
- Marketing canonical writes (`POST /products|features|topics|content|claims|campaigns|audiences|channels/bootstrap`, graph `POST /evidence/propagate`, `POST /claims/:id/about`, `POST /syndication/schedule`, intelligence `POST /recycle`) — **ADMIN/SUPER_ADMIN gated (F07-a fix)**; `POST /claims/integrity-check` remains authenticated-only (read-only assert).
