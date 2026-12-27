# Design Document — API Envelope Migration (v1: manual per-file migration)

**Spec:** api-envelope-migration  
**Status:** draft  
**Updated:** 2026-12-27  
**Owner:** Backend / API Platform  
**Source of truth:** `.claude/specs/api-envelope-migration/requirements.md` (Reqs 1–34); `shared/api.ts` (`ApiEnvelope`/`ApiSuccess`/`ApiFailure`/`ApiErrorBody`/`ApiMeta`, lines 1157–1187); `server/lib/api-response.ts` (`sendOk`/`sendError`, lines 25–69); `server/index.ts` route mounts (lines 193–302); `client/lib/api-client.ts` (lines 120–218)

---

## 1. Overview

The canonical envelope contract and emission helpers already exist and are
treated as fixed: `shared/api.ts` defines `ApiSuccess<T>` / `ApiFailure` /
`ApiEnvelope<T>` / `ApiErrorBody` / `ApiMeta`, and
`server/lib/api-response.ts` provides `sendOk(req,res,data,{status?,meta?})`
and `sendError(req,res,status,error,{meta?})`. Two files are fully migrated
(`omni-command.ts`, `analytics.ts`), `world-model.ts` navigator/metadata
routes are the reference pattern, and ~640 non-envelope JSON emission sites
remain across ~30 route files under `server/routes/`.

This design is the **straightforward per-file manual migration**: each route
file is audited, converted to `sendOk`/`sendError`, its consumers are updated,
its `shared/api.ts` response types are reshaped, and everything lands in **one
atomic commit per file** (or per coherent cluster / endpoint sub-cluster where
the requirements allow). There is no codemod, no dual-shape transition window,
no `?envelope=1` flag, and no client-side normalization shim — the wire flips
atomically and consumers are updated in the same commit.

Verified current-state anchors (checked in-session on
`feat/ui-ux-design-refinement`):

| Concern | Evidence | Consequence |
| --- | --- | --- |
| Envelope types canonical | `shared/api.ts:1163-1187` — `ApiErrorBody{code,message,details?,retryable?}`, `ApiMeta{timestamp,requestId?}`, `ApiSuccess<T>{success:true,data,meta?}`, `ApiFailure{success:false,error,meta?}` | Contract is fixed; only payload/error *contents* move under `data`/`error` |
| Helpers exist + tested | `server/lib/api-response.ts:25-69`; `server/lib/api-response.test.ts` | Emission path is `sendOk`/`sendError`; status→code defaults at `:56-69` |
| Reference migrated files | `server/routes/omni-command.ts:14,42-63` (JSON via helpers; `/stream` SSE at `:67-90` exempt); `server/routes/analytics.ts:3,9-31` | Pattern to copy |
| `world-model.ts` is mixed, not uniformly compliant | `:135-142` spreads `{success,source,projects,count}`; `:145-336` inline `{success:true,data}` **without** `meta`/helpers; `:159,168,198,292,424` bare `{success:false,error:"…"}`; `:457-578` three HMAC ingest/webhook receivers | File disposition is `partial`, not `already-compliant` |
| "Compliant-by-flag" spread confirmed | `omni-tasks.ts:111-149,254` `{success:true,task | tasks | patches | events}`;`omni-workspaces.ts` similar; `teams.ts:94-616` `{success:true,team | teams | …}`;`mcp.ts`/`ai-agents.ts` already `{success:true,data:{…}}` inline | All need strict `data`-nesting + helper normalization |
| Legacy error shapes diverge | `teams.ts:~127-133` `error:{type,message,code}` (`type` ∉ `ApiErrorBody`); `auth.ts:29-51` `authErrorResponse` emits `error:{type,message,code,timestamp}`; `error.middleware.ts:238,255` emits `error:{type,message,code,details,timestamp,requestId}` | Error mapping rules in §2.4; middleware emitters handled as adjacent emitters in §9 |
| Local incompatible `sendError` wrappers | `knowledge.ts`, `operations.ts`, `farm.ts`, `rental.ts`, `world-model-intelligence.ts` define `sendError(res,error,code)` — wrong signature vs canonical `(req,res,status,error)` | Replaced by canonical calls or thin `(req,res,…)` adapters (§2.6) |
| `requestId` meta gap | `api-response.ts:15-23` reads `x-request-id` header or `req.id`; `request-context.ts:45-59` sets `res.locals.requestId` + `X-Request-Id` response header but **never sets `req.id`** | Phase-0 one-line fix so `meta.requestId` is actually populated (§4.2, D3) |
| Consumer transport split | `apiClient` baseURL `/api` (`api-client.ts:30`), `request()` returns raw `response.json()` (`:163-165`), throws on `!response.ok` (`:154-156`); raw `fetch('/api/…')` in ~50 client files; **no axios** (verified by grep) | Enumeration must cover `apiClient.*`, raw `fetch`, `EventSource`/`sendBeacon`, MSW mocks, and non-`client/` consumers |
| Fragile consumer unwrap | `client/lib/omni-workspace-api.ts:115-126` `unwrap()` returns "first key ≠ success/error" — returns the `data` **object** where callers expect payload fields | Must be rewritten to strict `res.data` in the omni cluster commit (§3.4) |
| Exempt surfaces confirmed | `health.ts` 5 probe handlers (`:9,142,194,272,351`); `metrics.ts:25-46` Prometheus text + 2 JSON errors; `world-model-telemetry-stream.ts` pure SSE; `bq-remote.ts:54-157` BigQuery `{calls}→{replies}`/`{errorMessage}`; `world-model.ts:457-578` GitHub + evidence HMAC receivers; `devops.ts:25-49` `/webhooks/:provider`; `paystack.ts:238-258` `/webhook`; `lab-voice.ts:481-656` `/muse-think` Deepgram proxy | Per-endpoint dispositions in §5 |
| Route mount map | `server/index.ts:193-260` — `/health*`, `/metrics` outside `/api`; routers at `/api/{auth,users,usage,billing,subscriptions,paystack,bq-remote,e2b,ai,devops,security,teams,admin,world-model[/intelligence | /omni-command | /telemetry],omni/{workspaces,tasks,projects},robotics,lab/voice,marketing[/telemetry | /intelligence],ai-agents,operations,rental,farm,knowledge,mcp,errors}` | Consumer grep prefixes derive from this table |
| Emission-site census | Per-file `res.json | res.send | sendOk | sendError | res.status().json` counts: security 161, devops 86, teams 67, world-model 49, ai 46, lab-voice 44, rental 39, farm 38, subscriptions 37, mcp 34, ai-agents 30, marketing 28, admin 27, users 26, omni-workspaces 21, billing 20, e2b 17, knowledge 18, marketing.routes 17, operations 18, usage 18, paystack 12, omni-projects 11, auth 11, omni-tasks 9, world-model-intelligence 8, robotics 8, marketing-telemetry 8, omni-command 6, marketing-intelligence 7, health 7, bq-remote 7, analytics 3, error-reporting 3, chat 3, demo 1, metrics 3, telemetry-stream 0 | Ordering + register seed for §4 |
| `normalizeNavigatorResponse.ts` exists as dead code | `client/lib/normalizeNavigatorResponse.ts` + its test; no importer outside the test (grep-verified) | Contradicts Req AC "remains deleted" — flagged as risk R7, escalated at gate; design leaves it untouched unless judge amends |

```mermaid
graph TB
    subgraph Consumers
        SPA["SPA pages and components"]
        LIB["client/lib domain clients"]
        MOCK["MSW and route tests"]
        EXT["External senders: GitHub, Paystack, BQ, CI"]
    end
    subgraph Server
        MW["middleware and error handlers"]
        RT["server/routes/*.ts"]
        HELP["sendOk / sendError"]
    end
    SPA -->|"fetch /api/* or apiClient"| RT
    LIB -->|"typed unwrap"| RT
    MOCK -->|"supertest / msw"| RT
    EXT -->|"HMAC webhook / agent protocol"| RT
    RT --> HELP
    RT --> MW
```

Design stance:

1. **Helper-only emission.** Every migrated JSON site goes through
   `sendOk`/`sendError` (or a thin per-file adapter delegating to them) so the
   grep audit in §7 is mechanical.
2. **Atomic per-file commits.** Server file + every consumer + shared types +
   tests + register row land together (Req 22); no window where the server
   emits the new shape and a client still reads the old.
3. **Register-driven.** Every file under `server/routes/` gets exactly one
   disposition in `tasks.md` before its commit; exemptions name the external
   consumer contract (Req 18–20).
4. **No shims.** No `normalize*Response` helpers, no `body.data ?? body`
   fallbacks, no dual-shape or versioned responses (Req 17, 24).

---

## 2. Canonical envelope & per-site application

### 2.1 Contract (fixed — `shared/api.ts:1157-1187`)

```ts
interface ApiErrorBody { code: string; message: string; details?: Record<string, unknown>; retryable?: boolean }
interface ApiMeta     { timestamp: string; requestId?: string }
interface ApiSuccess<T> { success: true;  data: T; meta?: ApiMeta }
interface ApiFailure    { success: false; error: ApiErrorBody | string; meta?: ApiMeta }
type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure;
```

`sendOk` always emits `{success:true,data,meta:{timestamp,requestId?}}`;
`sendError` always emits `{success:false,error:{code,message[,details]},meta:{…}}`.
`meta.timestamp` is one `new Date().toISOString()` per response — negligible
cost, no benchmarking required (requirements §2 out-of-scope). `meta.requestId`
is emitted only when `x-request-id` header or `req.id` is present
(`api-response.ts:15-23`); the Phase-0 fix in §4.2 makes it reliable.

### 2.2 Success-payload conversion rules

For every success site, the **entire prior payload** becomes `data`; payload
field names are preserved verbatim (Req 6–7). Worked examples:

| Legacy site (verified) | Rewrite |
| --- | --- |
| `teams.ts:121` `res.json({success:true, teams})` | `sendOk(req,res,{teams})` → `{success:true,data:{teams},meta}` |
| `world-model.ts:135-142` `res.json({success:true,source,projects,count})` | `sendOk(req,res,{source,projects,count})` → `data:{source,projects,count}` |
| `security.ts:293` `res.json({success:true,message:'Scan cancelled…'})` | `sendOk(req,res,{message:'Scan cancelled…'})` → `data:{message}` |
| `omni-tasks.ts:111` `res.status(201).json({success:true,task})` | `sendOk(req,res,{task},{status:201})` |
| `marketing.routes.ts` `res.json({orphans})` / `res.json(result)` | `sendOk(req,res,{orphans})` / `sendOk(req,res,result)` — identifier passthrough; if `result` may already be an envelope, unwrap at the service boundary **before** `sendOk`, never double-wrap |
| `world-model.ts:147` `res.json({success:true,source,data:graph})` | **AMBIGUOUS-NEST** → default `sendOk(req,res,{source,data:graph})` yields `data:{source,data:{nodes,links}}`; see edge case E1 |
| `world-model.ts:152` `res.json({success:true,data:projects})` | `sendOk(req,res,projects)` — pure `data`-slot body unwraps to `data:projects` (E1 exception) |
| `auth.ts:129-133` `{success:true,data:{user},timestamp}` | `sendOk(req,res,{user})` — `data` was already the payload slot; `timestamp` dropped (E2) |
| `world-model.ts:631-645` `{success:true,…,meta:{offset,limit,total}}` | payload `meta` is **pagination, not envelope meta** → kept: `sendOk(req,res,{source,projects,count,facetDiscovery,meta:{offset,limit,total}})` → `data.meta` (E3) |

**Edge cases (decide per site, record in commit):**

- **E1 — legacy top-level `data` key.** If a success body is *only*
  `{success:true,data:X}` (optionally plus `timestamp`), `data` is the
  pre-existing payload slot → `sendOk(req,res,X)`. If `data` coexists with
  other payload fields (`{success:true,source,data:X,count}`), default is
  verbatim nesting → wire `data:{…,data:X,…}` (possible `data.data`). This is
  deliberate: it preserves every field name and stays mechanical. A per-site
  unwrap (lifting `X`'s fields beside the siblings) is permitted only when the
  audit shows `data` functioned purely as the payload slot and the unwrap is
  recorded in the commit message; it is never applied silently.
- **E2 — legacy `timestamp`/`requestId` top-level fields.** Treated as
  envelope metadata duplicates of `meta` → dropped on migration; consumers
  read `body.meta.timestamp`. (e.g. `auth.ts:132,188,241`, `farm.ts` health
  payloads.)
- **E3 — payload field named `meta`.** Kept inside `data` (`data.meta`) when
  its keys are not exactly `{timestamp,requestId}` — e.g. pagination
  `{offset,limit,total}` at `world-model.ts:644`. Only a `meta` whose keys ⊆
  `{timestamp,requestId}` may be treated as envelope meta and dropped.
- **E4 — payload field named `error`/`success`/`data` collisions** beyond E1:
  flag `AMBIGUOUS-FIELD`, resolve manually, record in commit.

### 2.3 Error-body conversion rules

Every error site routes through `sendError(req,res,status,error)` (Req 8):

| Legacy shape (verified) | Rewrite |
| --- | --- |
| `res.status(400).json({success:false,error:'Invalid scan ID'})` (`security.ts:172-174`) | `sendError(req,res,400,'Invalid scan ID')` → `error:{code:'BAD_REQUEST',message}` |
| `res.status(404).json({success:false,error:result.error})` (`security.ts:183-186`) | `sendError(req,res,404,result.error)` — string passthrough, status-derived code |
| `res.status(500).json({success:false,error:{type:'INTERNAL_SERVER_ERROR',message,code:'TEAMS_FETCH_FAILED'}})` (`teams.ts:~127-133`) | `sendError(req,res,500,{code:'TEAMS_FETCH_FAILED',message,details:{type:'INTERNAL_SERVER_ERROR'}})` — `type` preserved under `details` (not an `ApiErrorBody` field) |
| `auth.ts:31-39` `error:{type,message,code,timestamp}` | `sendError(req,res,error.statusCode,{code:error.code,message:error.message,details:{type:'AUTHENTICATION_ERROR'}})`; `timestamp` dropped → `meta` |
| `error-reporting.ts:55` `{success:false,message:'Rate limit exceeded'}` | `sendError(req,res,429,'Rate limit exceeded')` |
| `omni-tasks.ts:92` flat `{success:false,error:err.message,code:err.code}` | `sendError(req,res,status,{code:err.code,message:err.message})` — flat sibling `code` merges into `error.code` |

Rules: explicit domain `code` preferred (e.g. `TEAM_NOT_FOUND`,
`CONFIDENCE_SCORE_INVALID`); status-derived default acceptable. Prior
user-facing `message` text preserved verbatim. `retryable` set `true` only
where the failure is genuinely retryable (429, 503, upstream timeouts) —
otherwise omitted. Validation `details` (zod issues, field lists) move into
`error.details` unchanged.

### 2.4 `meta` policy

`sendOk`/`sendError` always emit `meta:{timestamp,requestId?}`. Routes MUST
NOT hand-construct `meta` or pass `init.meta` except to satisfy the helper
signature; payload-level pagination/metadata stays inside `data` (E3).
`requestId` reliability requires the Phase-0 fix in §4.2.

### 2.5 Non-JSON responses preserved (Req 9–10)

`res.send(string|Buffer)`, `res.redirect`, `res.download`, file streams, and
all SSE `res.write` frames are untouched. `metrics.ts:44-45` Prometheus text
exposition stays `text/plain` (its two JSON error bodies at `:28-32,40` are
migrated to `sendError` — see §5).

### 2.6 Per-file wrappers and local helpers

- Preferred: call `sendOk`/`sendError` directly with `req` in scope.
- Where a file centralizes domain-code mapping (e.g. `authErrorResponse` in
  `auth.ts:29-51`, `handleError` in `omni-tasks.ts:88-97`), rewrite the helper
  to `(req,res,status,error)=>sendError(…)` and update call sites — helpers
  that lack `req` gain the parameter mechanically.
- Incompatible local `sendError(res,error,fallbackCode)` wrappers
  (`knowledge.ts`, `operations.ts`, `farm.ts`, `rental.ts`,
  `world-model-intelligence.ts`) are deleted and call sites converted to
  canonical `sendError`; a thin adapter is kept only if it removes real
  duplication, and it must delegate to `sendError` (byte-identical envelope).

---

## 3. Consumer-migration mechanics

### 3.1 Enumeration (Req 12) — mandatory before editing each route file

For a route file mounted at prefix `P` (from the §1 mount map), enumerate
consumers with ripgrep across `client/`, `e2e/`, `scripts/`, `workers/`,
`server/` (internal fetchers/tests):

```bash
# apiClient calls (baseURL /api — endpoints are prefix-relative)
rg -n 'apiClient\.(get|post|put|patch|delete|upload|request)' client e2e scripts workers server
# raw fetch to /api or mount prefix
rg -n 'fetch\(' client e2e scripts workers server | rg '/api/|API_URL|P'
# SSE / beacon consumers of the same prefix (usually exempt, still enumerate)
rg -n 'EventSource|sendBeacon|text/event-stream' client e2e scripts workers server
# non-TS consumers (python CI, dagger, shell)
rg -n 'P' workers scripts .dagger e2e airflow --glob '!node_modules'
```

Known consumer modules to check first (verified to exist):
`client/lib/worldModelClient.ts`, `worldModelMutations.ts`,
`omni-workspace-api.ts`, `api/teams.api.ts`, `services/paystack-client.ts`,
`firebase-auth.tsx`, `auth-state.ts`, `hooks/use-auth.ts`,
`lib/error-handler.ts`, `components/ui/ErrorBoundary.tsx`,
`lib/performance-monitor.ts`, `lib/lab/*runtime*.ts`,
`components/sovereign/useProductionServerTelemetry.ts` (SSE),
`hooks/useWebMCP.ts`, `hooks/useConversationalSpeech.ts`, plus MSW mocks
`client/test/mocks/handlers.ts`, `client/test/mocks/api.ts`,
`client/test/lib/api-client.test.ts`, and `server/routes/__tests__/*.test.ts` /
`server/test/**` supertest suites. The call-site list is pasted into the commit
body and the `tasks.md` register row (Req 12).

### 3.2 Field-access rewrite rules (Req 13–14)

| Consumer pattern today | After migration |
| --- | --- |
| `body.tasks`, `body.user`, `res.team` (top-level payload read) | `body.data.tasks`, `body.data.user`, `res.data.team` |
| `body.message` on success | `body.data.message` |
| `body.error` as string / `body.error.message` absent | `body.error.message` / `body.error.code` (`ApiFailure`) |
| `body.success === false` branches | unchanged predicate; error access per above |
| `res.json()` untyped in `teams.api.ts` | annotate `Promise<ApiSuccess<T>>`, unwrap `.data` at boundary |
| `unwrap()` key-scan in `omni-workspace-api.ts:121-126` | strict `res.data` read — see §3.4 |
| `worldModelClient.ts` `res.projects` (`:89-92`) | `res.data.projects` after `/projects` nests |
| Tests asserting `response.body.team` / `body.error.type` | assert `body.data.team` / `body.error.code`+`details.type` |

### 3.3 Typing strategy

- `apiClient` throws `ApiError` on non-2xx (`api-client.ts:154-156`), so
  success-path generics are typed `ApiSuccess<Payload>`; code that inspects
  `success` itself uses `ApiEnvelope<Payload>`.
- Payload types come from `shared/api.ts` (§6); where none exists, declare a
  local `interface …Payload` next to the consumer — no `any`.
- Raw-`fetch` consumers annotate the parsed body (`const body: ApiSuccess<T>
  = await res.json()`) and read `.data`; fire-and-forget beacons
  (`error-handler.ts:184`, `performance-monitor.ts:57`,
  `marketing-telemetry`) that ignore the body need **no change** — noted in
  the commit.
- This is compile-time checking, not a shim: `tsc --noEmit` fails on missed
  typed consumers; loosely-typed `any` consumers are caught by the §3.1 grep
  enumeration + targeted tests.

### 3.4 The `unwrap` problem (concrete)

`omni-workspace-api.ts:115-126` currently finds "first key ≠ success/error".
After `omni-tasks`/`omni-workspaces`/`mcp` nest under `data`, that scan would
return the `data` **object** where callers expect e.g. `OmniTaskRecord[]`.
In the omni cluster commit the helper becomes a strict envelope unwrap:

```ts
interface Envelope<T> { success: boolean; data?: T; error?: { message?: string } | string }
async function unwrap<T>(p: Promise<Envelope<T>>): Promise<T> {
  const res = await p;
  if (!res.success) throw new Error(typeof res.error === "string" ? res.error : res.error?.message || "request failed");
  return res.data as T;
}
```

and each method's generic becomes the *payload object* the server now sends
(e.g. `{tasks: OmniTaskRecord[]}`), with page-level call sites adjusted in the
same commit. This is the sanctioned "client-module unwrap pattern" of Req 13 —
a strict `.data` read, not normalization.

### 3.5 Keeping each commit green

Per-file commit checklist (binding order):

1. Audit counts + consumer list recorded (register row → `in-progress`).
2. Edit route file(s): `sendOk`/`sendError`, import added, exempt endpoints
   untouched and marker-commented (§5).
3. Edit every enumerated consumer (client/e2e/scripts/workers/server tests).
4. Update `shared/api.ts` response types for the domain (§6).
5. Update MSW mocks / route tests asserting old shapes.
6. Run audit grep (§7) → 0 non-envelope sites for `migrate` files.
7. `npm run typecheck` + targeted `npx vitest run` green.
8. One commit: server + consumers + shared types + tests + `tasks.md` row +
   audit output in the message.

```mermaid
flowchart TD
    A["Audit file: count sites, list consumers"] --> B["Convert server file to sendOk/sendError"]
    B --> C["Update every consumer field access"]
    C --> D["Reshape shared/api.ts types for domain"]
    D --> E["Update mocks and route tests"]
    E --> F["Audit grep + typecheck + vitest"]
    F --> G["Single atomic commit + register row"]
```

### 3.6 Cross-repo / third-party consumers

In-repo consumers are updated atomically. External consumers cannot be —
each is recorded as a risk note in the register: GitHub webhook sender
(`world-model.ts:457`), Paystack (`paystack.ts:238`), BigQuery remote
functions (`bq-remote.ts`), Dagger CI + `ratchet_runner.py` evidence ingest
(`world-model.ts:497,550`), MCP/agent clients (`mcp.ts`), and the
`server/functions/ping` Cloud Function (separate deployable, noted in §9).

---

## 4. Route-file batching strategy & disposition register

### 4.1 Ordering (Req 26–28)

Ascending risk; the checklist is materialized as the `tasks.md` register
before the first migration commit:

| Phase | Files | Rationale |
| --- | --- | --- |
| 0 | Foundation: `request-context.ts` `req.id` fix (§4.2); `error.middleware.ts` + `notFoundHandler` + `server/index.ts` `/api` 404 catch-all + `/api/ping` + Sentry fallback handler → `sendError`/`sendOk`; `scripts/audit-api-envelope.mjs`; initial `tasks.md` register (all files `pending`) | Aligns last-mile emitters so route commits assume canonical errors; no route file touched |
| 1 | `demo.ts`, `farm.ts`, `rental.ts`, `chat.ts`, `e2b.ts`, `knowledge.ts`, `robotics.ts`, `error-reporting.ts`, `world-model-intelligence.ts`; exempt dispositions recorded for `health.ts`, `metrics.ts` (partial), `world-model-telemetry-stream.ts`, `bq-remote.ts` | Low traffic, few consumers; locks in exemption coverage early |
| 2 | `usage.ts`, `billing.ts`, `subscriptions.ts`, `paystack.ts` (partial: `/webhook` exempt), `users.ts`, `teams.ts`, `admin.ts`, `operations.ts`, `omni-projects.ts`, `omni-tasks.ts`+`omni-workspaces.ts`+`mcp.ts` (shared `omni-workspace-api.ts` consumer → cluster commit, Req 22), `marketing.ts`+`marketing.routes.ts` (factory pair → one commit) + `marketing-telemetry.ts` + `marketing-intelligence.ts`, `ai-agents.ts`, `lab-voice.ts` (partial: `/muse-think` exempt), `analytics.ts` (already-compliant), `omni-command.ts` (partial: JSON done, `/stream` exempt) | Mid traffic; client-lib-concentrated consumers first (Req 27) |
| 3 | `security.ts` (161 sites — Req 25 endpoint-cluster sub-commits: scans / vulnerabilities / compliance / recurring / CVE / analytics, each atomic with its consumers), `devops.ts` (86; `/webhooks/:provider` exempt → partial), `ai.ts` (46) | High blast radius |
| 4 | `auth.ts` (per-endpoint dispositions for Firebase/session contracts, Req 21; `authErrorResponse` + validators converted), `world-model.ts` remainder (~40 JSON sites; `/webhook` + `/evidence/build-attestation` + `/evidence/runtime-event` exempt → partial) | Highest risk, last |

Each phase ends with `npm run build` + `npm test` (DoD phase-final bar) and a
manual smoke of `/dashboard`, `/navigator`, `/omni`.

### 4.2 Phase-0 foundation details

- **`request-context.ts`:** after computing `requestId` (`:46-47`), set
  `(req as Request & { id?: string }).id = requestId;` alongside
  `res.locals['requestId']`. `sendOk`/`sendError` already read `req.id`
  (`api-response.ts:18`) — this populates `meta.requestId` without touching
  helper semantics (contract unchanged). Add/adjust a unit test asserting
  `meta.requestId` on a `sendOk` response through `requestContext`.
- **Global emitters → envelope:** `error.middleware.ts` `errorHandler`
  (`:199-240`) and `notFoundHandler` (`:245-257`) currently emit
  `{success:false,error:{type,message,code,details,timestamp,requestId}}`.
  Convert to `sendError(req,res,status,{code:apiError.code,message:apiError.message,details:{type:apiError.type,...apiError.details}})`
  — `type` preserved under `details`, `timestamp`/`requestId` move to `meta`.
  `server/index.ts` `/api` 404 catch-all (`:289-299`) → `sendError(…,404,{code:'API_ENDPOINT_NOT_FOUND',message:'API endpoint not found'})`;
  `/api/ping` (`:271-278`) → `sendOk(req,res,{message,timestamp:…,version,ecosystem})`
  (payload `timestamp` kept inside `data` per E2/E3 review — it is a payload
  field here, not envelope meta; record decision in commit). Sentry fallback
  handler (`server/lib/logging/sentry.ts:~124`) → `sendError` equivalent.
  These are not `server/routes/` files and not auth middleware, so they do
  not violate the requirements' scope limits; they are the envelope's
  last-mile guarantee. Per-middleware auth/rate-limit JSON bodies
  (`auth.middleware.ts`, `production-security.ts`, `admin.middleware.ts`,
  `rate-limit.middleware.ts`, `tenant-*.ts`, `subscription.middleware.ts`,
  `edge-auth.ts`, `confidence-validation.middleware.ts`, `firebase-auth.ts`)
  are **explicitly out of scope** (requirements exclude auth-middleware
  changes) and recorded as residual non-canonical emitters — they already
  emit `success:false` + `error.message`/`code`, which `handleErrorResponse`
  tolerates (`api-client.ts:186-191`). A follow-up spec can align them.
- **Audit script:** `scripts/audit-api-envelope.mjs` (Node, no deps)
  classifies every response-emitting call per route file
  (`helper | inline-envelope | bare-json | bare-send | stream | non-json`)
  and prints the per-file table used as Req 29/30/34 evidence; wired as
  `npm run audit:envelope`. It reads dispositions from the `tasks.md`
  register for the reconciliation check but never edits route files.

### 4.3 Disposition register format (Req 4.1, 4.4)

Lives in **`tasks.md`** as a markdown table (requirements allow `tasks.md` or
`design.md`; `tasks.md` keeps it next to the work checklist and is updated in
the same commit as each file — Req 4.4). Columns:

```text
| file | disposition | json_sites | nonenvelope_sites | exempt_endpoints | consumers | commit |
|------|-------------|-----------:|-----------------:|------------------|-----------|--------|
| teams.ts | migrate | 67 | 0 | — | client/lib/api/teams.api.ts; client/pages/** | <sha> |
| world-model.ts | partial:mixed | 49 | 3 | POST /webhook; POST /evidence/build-attestation; POST /evidence/runtime-event (webhook-receiver) | client/lib/worldModelClient.ts; … | <sha> |
```

`disposition` grammar: `pending | migrate | exempt:<category>:<reason> |
partial:<n>-<kind>`. The audit script verifies: every file in
`server/routes/` (excluding `__tests__/`) appears exactly once; `migrate`
files have `nonenvelope_sites = 0`; `partial` files enumerate exempt
endpoints; totals reconcile (Req 30/34). No bulk exemptions, no retroactive
skips.

### 4.4 Cluster-split rules for large files (Req 25)

- `security.ts` (161 sites): split by endpoint cluster — e.g. scans CRUD,
  vulnerabilities, compliance, recurring scans, CVE lookup, stats/analytics.
  Each sub-commit migrates its endpoints **and** their consumers atomically;
  the register tracks `partial:<remaining-sites>` between sub-commits.
- `devops.ts` (86): `/webhooks/:provider` (`:25-49`) is exempt
  (`webhook-receiver`, Git-provider HMAC contract); remaining endpoints may
  split repositories / pipelines / deployments / analytics similarly.
- `ai.ts` (46), `teams.ts` (67), `world-model.ts` (49): single commits unless
  review shows a natural consumer boundary justifies a split; the register
  records the choice.

---

## 5. Exemption mechanism

### 5.1 Categories and marking convention

Eligible categories (Req 18): `infra-probe`, `sse-stream`,
`webhook-receiver`, `non-spa-agent-facing`, `already-compliant`. Each exempt
endpoint/file carries **two** marks:

1. **Register entry** with `exempt:<category>:<reason>` naming the consumer
   contract (Req 20) — e.g. `exempt:infra-probe:Nomad/Caddy health checks
   expect bare {status,timestamp,services}`.
2. **In-code marker** immediately above the exempt handler:

   ```ts
   // ENVELOPE-EXEMPT: sse-stream — GET /stream emits text/event-stream frames for the Sovereign HUD
   router.get("/:id/stream", …)
   ```

   `ENVELOPE-EXEMPT:` is machine-greppable; the audit script counts marked
   sites separately and fails reconciliation if a mark lacks a register
   entry (or vice versa). No ESLint rule is added — enforcement is
   register + audit + diff review, which is sufficient for a one-shot
   migration and avoids new tooling surface.

### 5.2 Proposed initial dispositions (final counts set at each file's audit)

| File | Disposition | Exempt endpoints / justification |
| --- | --- | --- |
| `health.ts` | `exempt:infra-probe` | All 5 handlers (`:9,142,194,272,351`) — Nomad/Caddy/orchestrator probes expect bare `{status,timestamp,services}`; no SPA consumer |
| `metrics.ts` | `partial:1-non-json` | `GET /` Prometheus text success (`:43-45`) exempt (`text/plain` exposition, Prometheus contract); the two JSON error bodies (`:28-32,40`) **migrate** to `sendError` |
| `world-model-telemetry-stream.ts` | `exempt:sse-stream` | `GET /stream` only — pure `text/event-stream` (`:135-262`); consumer `useProductionServerTelemetry.ts` is an SSE client |
| `bq-remote.ts` | `exempt:non-spa-agent-facing` | BigQuery remote-function contract `{calls}→{replies}` / `{errorMessage}` (`:54-157`); consumer is GCP BigQuery, not the SPA |
| `omni-command.ts` | `partial:1-sse` | JSON `POST /` already on helpers; `POST /stream` (`:67-90`) exempt SSE |
| `omni-tasks.ts` | `partial:1-sse` | `GET /:id/stream` (`:165-236`) exempt SSE; ~8 JSON sites migrate incl. `handleError` + rate-limit `handler` |
| `lab-voice.ts` | `partial:muse-think` | `POST /muse-think` (`:481-656`) exempt `non-spa-agent-facing` — proxies Deepgram upstream JSON/SSE verbatim; other endpoints migrate |
| `devops.ts` | `partial:webhook` | `POST /webhooks/:provider` (`:25-49`) exempt `webhook-receiver` (git-provider HMAC, registered pre-auth); rest migrate |
| `paystack.ts` | `partial:webhook` | `POST /webhook` (`:238-258`) exempt `webhook-receiver` (Paystack HMAC ack contract); `/config`, `/initialize`, `/verify/:reference` migrate (already `{success,data}` inline → `sendOk`/`sendError`) |
| `world-model.ts` | `partial:mixed` | `POST /webhook` (GitHub HMAC, `:457-486`), `POST /evidence/build-attestation` + `POST /evidence/runtime-event` (HMAC evidence ingest for Dagger CI / `ratchet_runner.py`, `:497-578`) exempt `webhook-receiver`; ~40 remaining JSON sites migrate |
| `analytics.ts` | `exempt:already-compliant` | Both handlers already `sendOk`/`sendError` (`:9-31`); web-vitals beacon ignores body |
| `auth.ts` | `migrate` | Req 21 — no blanket exemption; per-endpoint disposition at audit (all 4 routers are SPA-consumed; `/health` at `:253` is a public auth-subsystem probe but JSON — migrate unless audit shows an orchestrator contract) |
| `error-reporting.ts` | `migrate` | 3 sites; beacon consumers (`error-handler.ts:184`, `ErrorBoundary.tsx:42`) ignore the body — migration is trivial and avoids a weak exemption |
| `mcp.ts` | `migrate` | Verified REST-shaped (no JSON-RPC wire endpoint; `POST /tools/execute` is REST); all ~34 emission sites — inline `{success,data}` successes plus `{success:false,error}` failures — normalize to helpers |
| All other route files | `migrate` | Per-file audit confirms counts; `partial` only if SSE/webhook endpoints surface during audit |

Reconciliation: 38 files under `server/routes/` (excluding `__tests__/`) =
4 exempt (`health`, `world-model-telemetry-stream`, `bq-remote`,
`analytics`) + 7 partial (`metrics`, `omni-command`, `omni-tasks`,
`lab-voice`, `devops`, `paystack`, `world-model`) + 27 migrate — final
table produced by the audit script at completion (Req 30/34).

---

## 6. `shared/api.ts` response-type updates

`shared/api.ts` exports 43 `*Response` interfaces; ~40 encode the **old**
top-level shape (`{ team, success }`, `{ plans, success }`,
`{ recurringScan, success }`, …) while the Paystack block
(`:489-537`) is already `{success,data:{…}}`.

Per-file commit rule:

- When a route file migrates, reshape its domain's response interfaces **in
  the same commit**: remove the `success` field and envelope siblings so the
  interface describes the `data` payload. Consumers type calls
  `apiClient.get<ApiSuccess<ThatPayload>>()`.
- Rename, don't reinterpret: `CreateTeamResponse{team,success}` becomes the
  payload type for `data` (e.g. `CreateTeamPayload{team:Team}` or reuse the
  entity type directly); `GetTeamsResponse{teams,success}` →
  `{teams:Team[]}`. Field names inside are unchanged.
- `Paystack*Response` types already match `{success,data}` — gain optional
  `meta?: ApiMeta` or are re-aliased to `ApiSuccess<…>` in the `paystack.ts`
  commit; minimal churn.
- Interfaces consumed by multiple route files migrate with the **first** of
  those files' commits; later commits reuse them.
- Any type whose reshape would force consumer rewrites beyond field-access
  (requirements Risk §6) is escalated as a design decision **before** that
  file's commit — never silently reshaped.
- The envelope block itself (`shared/api.ts:1157-1187`) is untouched
  (non-goal).

---

## 7. Testing strategy

| Gate | Mechanism | Requirement |
| --- | --- | --- |
| Per-file zero non-envelope sites | `npm run audit:envelope -- --file server/routes/<f>` output pasted into commit + `tasks.md` row; classification: `helper`/`inline-envelope`/`bare-json`/`bare-send`/`stream`/`non-json` | Req 29 |
| Register completeness | `npm run audit:envelope -- --check` — every route file dispositioned once; `migrate` ⇒ 0 non-envelope; `partial` endpoints enumerated; totals reconcile | Req 4.1, 30, 34 |
| Helper regression | `npx vitest run server/lib/api-response.test.ts` unchanged + new `request-context` → `meta.requestId` assertion (Phase 0) | Req 32 |
| Route tests | `npx vitest run server/routes/__tests__/<touched>` — update assertions from `body.team`/`body.error.type` to `body.data.team`/`body.error.code`+`details.type` in the same commit | Req 32 |
| Client tests | `npx vitest run client/test/**` for edited modules (`worldModelClient.test.ts`, `api-client.test.ts`, omni/teams/auth hook tests, MSW `handlers.ts`/`mocks/api.ts` shape updates) | Req 32 |
| Typecheck per commit | `npm run typecheck` clean — `ApiSuccess<T>` consumer typing surfaces missed typed consumers | Req 31 |
| Build/lint | `npm run build` at each phase boundary + completion; `npm run lint` no new errors | Req 33 |
| Exempt wire-format proof | `git show <commit> -- <exempt handler ranges>` shows zero diff on exempt endpoints; `ENVELOPE-EXEMPT:` markers grep-verified | AC "verifiably unchanged" |
| Final audit | `npm run audit:envelope -- --write-tasks` regenerates the full per-file table into `tasks.md` | Req 34 |
| Smoke | manual smoke of `/dashboard`, `/navigator`, `/omni` at each phase boundary | Risk §6 mitigation |

No new contract-test framework is introduced; the audit script + existing
Vitest/supertest/MSW suites are the verification surface. A dedicated
`envelope-conformance` vitest is optional Phase-0 polish, not required.

---

## 8. Risks & rollback

| # | Risk | Mitigation |
| --- | --- | --- |
| R1 | Missed consumer reads `undefined` at runtime (loosely-typed `any` responses) | Req 12 grep enumeration per file (both `apiClient` and raw `fetch` styles, plus `EventSource`/`sendBeacon`); `ApiSuccess<T>` typing catches typed misses; phase-boundary smoke of top pages; `handleErrorResponse` already tolerates both error shapes (`api-client.ts:186-191`) |
| R2 | `auth.ts` login/session blast radius | Migrated last (Phase 4) with per-endpoint dispositions (Req 21); `authErrorResponse`/validators converted with `req` threading; Firebase token endpoints dispositioned individually at audit |
| R3 | Webhook/HMAC endpoints broken for external senders | `webhook-receiver` exemptions with named consumers (GitHub, Paystack, git providers, evidence-ingest CI); exempt ranges diff-verified unchanged |
| R4 | "Compliant-by-flag" files (omni-*, mcp, ai-agents) have consumers already reading top-level fields | Req 6 `data`-nesting + same-commit consumer updates; `omni-workspace-api.ts` `unwrap` rewrite is the known hard case (§3.4) |
| R5 | `data.data` / payload-`meta` edge cases (E1/E3) produce surprising wire shapes | Mechanical default preserves field names; ambiguous sites flagged and recorded per commit; per-site unwrap permitted only when `data` was purely the payload slot |
| R6 | `security.ts`/`devops.ts` size forces mid-file mixed shapes | Req 25 endpoint-cluster sub-commits, each atomic with consumers; register `partial:<remaining>` tracks progress |
| R7 | `normalizeNavigatorResponse.ts` exists as dead code despite Req AC "remains deleted" | **Escalated at design gate**; design default: leave untouched (out of scope), delete only if judge amends the AC |
| R8 | `shared/api.ts` reshape forces consumer rewrites beyond field-access | §6 escalation rule — design decision before the file's commit |
| R9 | Exempt endpoint accidentally converted | `ENVELOPE-EXEMPT:` markers + register reconciliation + diff-verification of exempt ranges |
| R10 | Rollback | Each commit is self-contained (server + consumers + types + tests); `git revert <sha>` restores atomically. No migrations, no dual-shape window, no feature flag needed — rollback is trivial by construction. The audit script and `request-context` fix are additive/reversible |

---

## 9. File-level change inventory

**New files:**

```text
scripts/audit-api-envelope.mjs                     # emission-site classifier + register reconciliation (Phase 0)
.claude/specs/api-envelope-migration/tasks.md     # disposition register + per-file checklist (Phase 0)
CHANGELOG.md                                       # one entry at spec completion (public API contract change)
```

**Modified — foundation (Phase 0):**

```text
server/lib/middleware/request-context.ts           # +1 line: set req.id = requestId
server/lib/middleware/error.middleware.ts          # errorHandler/notFoundHandler → sendError
server/index.ts                                    # /api 404 catch-all + /api/ping → helpers
server/lib/logging/sentry.ts                       # fallback error handler → sendError
shared/api.ts                                      # per-domain *Response reshapes, spread across file commits
```

**Modified — route files (per-file commits, §4.1 order):**

```text
server/routes/{demo,farm,rental,chat,e2b,knowledge,robotics,error-reporting,world-model-intelligence,usage,billing,subscriptions,paystack,users,teams,admin,operations,omni-projects,omni-tasks,omni-workspaces,mcp,marketing,marketing.routes,marketing-telemetry,marketing-intelligence,ai-agents,lab-voice,security,devops,ai,auth,world-model}.ts
```

(`health.ts`, `world-model-telemetry-stream.ts`, `bq-remote.ts` are
exempt — register entries + `ENVELOPE-EXEMPT:` markers only, no code change;
`metrics.ts`, `omni-command.ts`, `omni-tasks.ts`, `omni-workspaces.ts`,
`lab-voice.ts`, `devops.ts`, `paystack.ts`, `world-model.ts`, `analytics.ts`
are partial — only their JSON non-exempt sites change.)

**Modified — consumers (same commits as their route files):**

```text
client/lib/{worldModelClient,worldModelMutations,omni-workspace-api,normalizeNavigatorResponse?}.ts
client/lib/api/teams.api.ts, client/lib/services/paystack-client.ts
client/lib/{firebase-auth,auth-state,error-handler,performance-monitor}.ts*
client/hooks/{use-auth,useWebMCP,useConversationalSpeech}.ts*
client/pages/**, client/components/**             # field-access updates per §3.1 enumeration
client/test/mocks/{handlers,api}.ts, client/test/**# MSW shape + assertion updates
server/routes/__tests__/*.test.ts, server/test/**  # supertest assertion updates
e2e/**, scripts/**, workers/**                     # only where they consume migrated routes
```

**Explicitly untouched:** `server/lib/api-response.ts` (helpers + contract),
`shared/api.ts` envelope block (`:1157-1187`), all exempt endpoints' handler
bodies, auth/rate-limit/tenant middleware bodies (out of scope — residual
non-canonical emitters, §4.2), `client/lib/api-client.ts` (no defect found —
`handleErrorResponse` already tolerates both error shapes), SSE/stream wire
formats, webhook contracts, route paths/methods/auth/business logic/status
codes, payload field names inside `data`.

**Adjacent emitters noted (not route files):** `server/functions/ping/index.ts`
is a separate Cloud Function deployable outside this migration — recorded as
a residual non-canonical surface; `server/index.ts` `/api/ping` + 404
catch-all are covered in Phase 0.

---

**Status:** draft — awaiting your approval at the design gate before proceeding to `tasks.md`.
