# Design Document — API Envelope Migration

**Spec:** api-envelope-migration  
**Status:** draft  
**Updated:** 2026-12-27  
**Owner:** Backend / API Platform  
**Source of truth:** `.claude/specs/api-envelope-migration/requirements.md` (Reqs 1–34, approved); `shared/api.ts` (`ApiEnvelope`/`ApiSuccess`/`ApiFailure`/`ApiErrorBody`/`ApiMeta`, lines 1157–1187); `server/lib/api-response.ts` (`sendOk`/`sendError`, lines 25–69); `server/index.ts` route mounts (lines 193–302); `client/lib/api-client.ts` (lines 120–218)

> **Provenance.** This is the merged winning design, judged from two competing
> drafts: `design-v1.md` (manual per-file migration) and `design-v2.md`
> (codemod-first). The skeleton is v1's — per-file atomic commits, edge-case
> tables, exemption markers, Phase-0 foundation. Adopted from v2: the
> register-aware AST audit harness (`scripts/audit-api-envelope.mjs`), the
> machine-parseable `tasks.md` register grammar, the optional codemod
> (`scripts/api-envelope-codemod.mjs`, dry-run proposal-only), and the
> `ApiSuccess<T>`/`ApiEnvelope<T>` typed-consumer boundary as the primary
> regression control. Where the drafts disagreed, this document states the
> verified resolution.

---

## 1. Overview

The canonical envelope contract and emission helpers already exist and are
treated as fixed: `shared/api.ts:1157-1187` defines `ApiErrorBody` /
`ApiMeta` / `ApiSuccess<T>` / `ApiFailure` / `ApiEnvelope<T>`, and
`server/lib/api-response.ts` provides `sendOk(req,res,data,{status?,meta?})`
(`:25-36`) and `sendError(req,res,status,error,{meta?})` (`:38-54`) with
status→code defaults at `:56-69`. Two files are fully migrated
(`omni-command.ts` JSON surface, `analytics.ts`), `world-model.ts`
navigator/metadata routes are the reference pattern, and ~640 non-envelope
JSON emission sites remain across the 38 route files under `server/routes/`
(excluding `__tests__/` — verified by directory listing).

This design is a **per-file manual migration with optional codemod
acceleration and a machine-checked audit harness**. Each route file is
audited, converted to `sendOk`/`sendError`, its consumers are updated, its
`shared/api.ts` response types are reshaped, and everything lands in **one
atomic commit per file** (or per coherent cluster / endpoint sub-cluster
where the requirements allow, Req 22/25). There is no codemod-*required*
path, no dual-shape transition window, no `?envelope=1` flag, and no
client-side normalization shim — the wire flips atomically and consumers
are updated in the same commit (Req 17, 22–24).

### 1.1 Verified current-state anchors (checked in-session, 2026-12-27, branch at `397a727`)

| Concern | Evidence | Consequence |
| --- | --- | --- |
| Envelope types canonical | `shared/api.ts:1163-1187` — `ApiErrorBody{code,message,details?,retryable?}`, `ApiMeta{timestamp,requestId?}`, `ApiSuccess<T>{success:true,data,meta?}`, `ApiFailure{success:false,error,meta?}` | Contract is fixed; only payload/error *contents* move under `data`/`error` |
| Helpers exist + tested | `server/lib/api-response.ts:25-69`; `server/lib/api-response.test.ts` | Emission path is `sendOk`/`sendError` |
| Reference migrated files | `server/routes/omni-command.ts` (JSON via helpers; `/stream` SSE exempt); `server/routes/analytics.ts:3,9-31` | Pattern to copy |
| `world-model.ts` is mixed, not uniformly compliant | `:137-142` spreads `{success,source,projects,count}`; `:147-427` inline `{success:true,data:…}` **without** `meta`/helpers; `:159,168,198,…` bare `{success:false,error:"…"}`; `:457-578` HMAC ingest/webhook receivers | File disposition is `partial`, not `already-compliant` |
| "Compliant-by-flag" spread confirmed | `omni-tasks.ts:111,121,130,139,149,254` `{success:true,task|tasks|patches|events}`; `teams.ts` spreads `{success:true,team|teams}`; `mcp.ts:27-278` already `{success:true,data:{…}}` inline (REST-shaped, no JSON-RPC wire endpoint — verified) | All need strict `data`-nesting + helper normalization |
| Legacy error shapes diverge | `teams.ts:~102-133,185` `error:{type:'INTERNAL_SERVER_ERROR',message,code:'TEAMS_FETCH_FAILED'}` (`type` ∉ `ApiErrorBody`); `error.middleware.ts:238,255` emits `{success:false,error:apiError}` with `type`/`timestamp`/`requestId` fields | Error mapping rules in §2.3; middleware emitters handled as adjacent emitters in §4.2 |
| Local incompatible `sendError` wrappers | `knowledge.ts:43`, `operations.ts:33`, `farm.ts:34`, `rental.ts:36`, `world-model-intelligence.ts:24` define `sendError(res,error,fallbackCode)` — wrong signature vs canonical `(req,res,status,error)` | Replaced by canonical calls or thin `(req,res,…)` adapters (§2.6); **codemod must refuse these files or handle the shadowed name** |
| `requestId` meta gap | `api-response.ts:16-18` reads `x-request-id` header or `req.id`; `request-context.ts:45-59` sets `res.locals.requestId` + `X-Request-Id` response header but **never sets `req.id`** | Phase-0 one-line fix so `meta.requestId` is actually populated (§4.2) |
| Consumer transport split | `apiClient` baseURL `/api` (`api-client.ts:30`), `request()` returns raw `response.json()` (`:163-165`), throws on `!response.ok` (`:154-156`); raw `fetch('/api/…')` across ~70 client files; **no axios** | Enumeration must cover `apiClient.*`, raw `fetch`, `EventSource`/`sendBeacon`, MSW mocks, and non-`client/` consumers |
| `handleApiError` tolerance | `api-client.ts:186-191` already reads `errorData.error.message`/`.code` when `error` is an object | No client HTTP-layer change expected (Req assumption confirmed) |
| Fragile consumer unwrap | `client/lib/omni-workspace-api.ts:115-126` `unwrap()` returns "first key ≠ success/error" — returns the `data` **object** where callers expect payload fields | Must be rewritten to strict `res.data` in the omni cluster commit (§3.4) |
| Exempt surfaces confirmed | `health.ts` 5 probe handlers; `metrics.ts:28,40` two JSON error bodies + `:45` Prometheus `res.send(body)` text; `world-model-telemetry-stream.ts` pure SSE; `bq-remote.ts:54-157` BigQuery `{calls}→{replies}`/`{errorMessage}`; `world-model.ts:457-578` GitHub + evidence HMAC receivers; `paystack.ts` `/webhook`; `lab-voice.ts` `/muse-think` Deepgram proxy | Per-endpoint dispositions in §5 |
| Route mount map | `server/index.ts:193-260` — `/health*`, `/metrics` outside `/api`; routers at `/api/{auth,users,usage,billing,subscriptions,paystack,bq-remote,e2b,ai,devops,security,teams,admin,world-model[/intelligence | /omni-command | /telemetry],omni/{workspaces,tasks,projects},robotics,lab/voice,marketing[/telemetry | /intelligence],ai-agents,operations,rental,farm,knowledge,mcp,errors}` | Consumer grep prefixes derive from this table |
| Emission-site census | Per-file `res.json | res.send | sendOk | sendError | res.status().json` counts: security 161, devops 86, teams 67, world-model 49, ai 46, lab-voice ~44, rental 39, farm 38, subscriptions 37, mcp 34, ai-agents ~30, marketing 28, admin 27, users 26, omni-workspaces 21, billing 20, e2b ~17, knowledge 18, marketing.routes 17, operations 18, usage 18, paystack 12, omni-projects ~11, auth 11, omni-tasks 9, world-model-intelligence 8, robotics 8, marketing-telemetry 8, omni-command ~6, marketing-intelligence 7, health 7, bq-remote 7, analytics ~3, error-reporting 3, chat 3, demo 1, metrics 3, telemetry-stream 0 | Ordering + register seed for §4; audit script refines exact counts |
| Route-level tests exist | `server/routes/__tests__/`: admin, ai-agents-create, auth.firebase-provisioning, bq-remote, cross-tenant-isolation, e2b, health, lab-voice, marketing-*, metrics.route, runtime-event.route, security, teams | Targeted `vitest` set per commit is enumerable |
| `normalizeNavigatorResponse.ts` | **Deleted** in commit `397a727` (verified absent; `git log` confirms) | Req AC "remains deleted" is satisfied — no action; design must not reference it as existing |
| Codemod dependency surface | `package.json` has `typescript ^5.6.0`; **no** `ts-morph`/`jscodeshift` | An optional codemod can use the TS compiler API directly — zero new runtime deps |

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
   `sendOk`/`sendError` (or a thin per-file adapter delegating to them) so
   the audit in §7 is mechanical.
2. **Atomic per-file commits.** Server file + every consumer + shared types
   + tests + register row land together (Req 22); no window where the
   server emits the new shape and a client still reads the old.
3. **Register-driven.** Every file under `server/routes/` gets exactly one
   disposition in `tasks.md` before its commit; exemptions name the
   external consumer contract (Req 18–20).
4. **No shims.** No `normalize*Response` helpers, no `body.data ?? body`
   fallbacks, no dual-shape or versioned responses (Req 17, 24).
5. **Tooling assists, humans decide.** The audit script and optional
   codemod produce evidence and candidate diffs; every hunk and every
   refusal marker is human-reviewed before commit (§3.2, §3.3).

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
| `teams.ts` `res.json({success:true, teams})` | `sendOk(req,res,{teams})` → `{success:true,data:{teams},meta}` |
| `world-model.ts:137-142` `res.json({success:true,source,projects,count})` | `sendOk(req,res,{source,projects,count})` → `data:{source,projects,count}` |
| `security.ts` `res.json({success:true,message:'Scan cancelled…'})` | `sendOk(req,res,{message:'Scan cancelled…'})` → `data:{message}` |
| `omni-tasks.ts:111` `res.status(201).json({success:true,task})` | `sendOk(req,res,{task},{status:201})` |
| `marketing.routes.ts` `res.json({orphans})` / `res.json(result)` | `sendOk(req,res,{orphans})` / `sendOk(req,res,result)` — identifier passthrough; if `result` may already be an envelope, unwrap at the service boundary **before** `sendOk`, never double-wrap |
| `world-model.ts:147` `res.json({success:true,source,data:graph})` | **AMBIGUOUS-NEST** → default `sendOk(req,res,{source,data:graph})` yields `data:{source,data:{nodes,links}}`; see edge case E1 |
| `world-model.ts:152` `res.json({success:true,data:projects})` | `sendOk(req,res,projects)` — pure `data`-slot body unwraps to `data:projects` (E1 exception) |
| `auth.ts:129-133` `{success:true,data:{user},timestamp}` | `sendOk(req,res,{user})` — `data` was already the payload slot; `timestamp` dropped (E2) |
| `world-model.ts` pagination responses `{success:true,…,meta:{offset,limit,total}}` | payload `meta` is **pagination, not envelope meta** → kept: `sendOk(req,res,{…,meta:{offset,limit,total}})` → `data.meta` (E3) |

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
  read `body.meta.timestamp`. (`auth.ts` responses, farm health payloads.)
- **E3 — payload field named `meta`.** Kept inside `data` (`data.meta`) when
  its keys are not exactly `{timestamp,requestId}` — e.g. pagination
  `{offset,limit,total}` in `world-model.ts` responses. Only a `meta` whose
  keys ⊆ `{timestamp,requestId}` may be treated as envelope meta and dropped.
- **E4 — payload field named `error`/`success`/`data` collisions** beyond E1:
  flag `AMBIGUOUS-FIELD`, resolve manually, record in commit.

### 2.3 Error-body conversion rules

Every error site routes through `sendError(req,res,status,error)` (Req 8):

| Legacy shape (verified) | Rewrite |
| --- | --- |
| `res.status(400).json({success:false,error:'Invalid scan ID'})` (`security.ts`) | `sendError(req,res,400,'Invalid scan ID')` → `error:{code:'BAD_REQUEST',message}` |
| `res.status(404).json({success:false,error:result.error})` (`security.ts`) | `sendError(req,res,404,result.error)` — string passthrough, status-derived code |
| `teams.ts` `error:{type:'INTERNAL_SERVER_ERROR',message,code:'TEAMS_FETCH_FAILED'}` | `sendError(req,res,500,{code:'TEAMS_FETCH_FAILED',message,details:{type:'INTERNAL_SERVER_ERROR'}})` — `type` preserved under `details` (not an `ApiErrorBody` field) |
| `auth.ts` `authErrorResponse` `error:{type,message,code,timestamp}` | `sendError(req,res,error.statusCode,{code:error.code,message:error.message,details:{type:'AUTHENTICATION_ERROR'}})`; `timestamp` dropped → `meta` |
| `error.middleware.ts:238,255` `{success:false,error:{type,message,code,details,timestamp,requestId}}` | `sendError(req,res,status,{code,message,details:{type,…details}})` — `timestamp`/`requestId` move to `meta` (§4.2) |
| `error-reporting.ts` `{success:false,message:'Rate limit exceeded'}` | `sendError(req,res,429,'Rate limit exceeded')` |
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
all SSE `res.write` frames are untouched. `metrics.ts:45` Prometheus text
exposition stays `text/plain` (its two JSON error bodies at `:28-32,40` are
migrated to `sendError` — see §5).

### 2.6 Per-file wrappers and local helpers

- Preferred: call `sendOk`/`sendError` directly with `req` in scope.
- Where a file centralizes domain-code mapping (e.g. `authErrorResponse` in
  `auth.ts`, `handleError` in `omni-tasks.ts:88-97`), rewrite the helper
  to `(req,res,status,error)=>sendError(…)` and update call sites — helpers
  that lack `req` gain the parameter mechanically.
- **Incompatible local `sendError(res,error,fallbackCode)` wrappers**
  (`knowledge.ts:43`, `operations.ts:33`, `farm.ts:34`, `rental.ts:36`,
  `world-model-intelligence.ts:24`) are deleted and call sites converted to
  canonical `sendError`; a thin adapter is kept only if it removes real
  duplication, and it must delegate to `sendError` (byte-identical envelope).
  **This is a codemod hazard**: a naive rewrite of `sendError(...)` call
  sites inside these files would collide with the local shadowed name —
  the codemod (§3.2) refuses files containing a local `sendError`/`sendOk`
  declaration.

---

## 3. Consumer-migration mechanics & tooling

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

The audit/codemod `--consumers` mode (§3.2/§3.3) automates this grep pair
and prints the call-site list for pasting into the commit body and the
`tasks.md` register row (Req 12). Known consumer modules to check first
(verified to exist): `client/lib/worldModelClient.ts`,
`worldModelMutations.ts`, `omni-workspace-api.ts`, `api/teams.api.ts`,
`services/paystack-client.ts`, `firebase-auth.tsx`, `auth-state.ts`,
`hooks/use-auth.ts`, `lib/error-handler.ts`,
`components/ui/ErrorBoundary.tsx`, `lib/performance-monitor.ts`,
`lib/lab/*runtime*.ts`,
`components/sovereign/useProductionServerTelemetry.ts` (SSE),
`hooks/useWebMCP.ts`, `hooks/useConversationalSpeech.ts`, plus MSW mocks
`client/test/mocks/handlers.ts`, `client/test/mocks/api.ts`,
`client/test/lib/api-client.test.ts`, and `server/routes/__tests__/*.test.ts`
/ `server/test/**` supertest suites.

### 3.2 Optional codemod — `scripts/api-envelope-codemod.mjs` [adopted from v2, OPTIONAL]

A committed, reviewable dev tool that produces a **candidate diff** for one
route file at a time. It is not required by any requirement (Req 22–24
constrain commits and wire shape, not tooling), never runs in CI as a gate,
and never commits. Files may always be migrated fully by hand; the codemod
is an accelerator for the mechanical ~80 % of sites.

- **Implementation:** TypeScript compiler API (`ts.createSourceFile` + AST
  walk). `typescript ^5.6.0` is already a dependency — **zero new deps**.
  Node ESM script, mirroring `scripts/validate-setup.ts` conventions.
- **CLI:**

  ```text
  node scripts/api-envelope-codemod.mjs --file server/routes/omni-tasks.ts [--write] [--report out.json]
  node scripts/api-envelope-codemod.mjs --consumers /api/omni/tasks   # Req 12 evidence
  ```

  Default is dry-run (prints unified diff + report); `--write` applies text
  edits in place. `--consumers` shells out to the same ripgrep patterns as
  §3.1.

- **Transform catalog:**

  | ID | Pattern | Rewrite |
  |---|---|---|
  | T1 | `res.json(EXPR)` / `res.status(N).json(EXPR)` / `res.send(EXPR)` where `EXPR` is an object literal or identifier, on a success path | `sendOk(req, res, PAYLOAD)` / `sendOk(req, res, PAYLOAD, { status: N })`. `PAYLOAD` = whole prior payload **minus** top-level `success`/`error`/`meta` keys (§2.2 rules, Req 6/7). Identifier args pass through unless flagged ambiguous. |
  | T2 | Error literals: `{success:false,error:"msg"}`, `{success:false,error:{message,code?,type?}}`, `{error:"msg"}`, `{message:"msg"}`, `{success:false,error:"…",code:"…"}` | `sendError(req, res, STATUS, ARG)` per §2.3 mapping; flat sibling `code` merges into `error.code`. |
  | T3 | `res.status(N).json({success:true,…})` inside `catch`/helper fns (`handleError` in `omni-tasks.ts:88-97`, rate-limit `handler:` in `omni-tasks.ts:37-40`) | Same T1/T2 rules; helper functions gain `req: Request` parameter when they lack it; call sites updated mechanically. |
  | T4 | Import injection | Adds `import { sendOk, sendError } from "<rel>/lib/api-response";` once per file (all route files are one level deep under `server/routes/`). |
  | T5 | Consumer-report generation | `--consumers` mode only; emits the Req 12 call-site list. |

- **Refusal list (emits `// ENVELOPE-MANUAL:` comment + report entry, leaves
  code untouched):**
  - `res.json(EXPR)` where `EXPR` intent (payload vs already-envelope) is not
    locally decidable (e.g. `res.json(result)` from a service) → manual.
  - Object literals with a top-level `data` key alongside other payload
    fields → `AMBIGUOUS-NEST`, manual per E1.
  - `res.write(`, `res.send(stream/buffer)`, `res.redirect`, template
    literals, `next(err)`, middleware-chain handlers whose `req`/`res`
    binding cannot be proven.
  - **Any file declaring a local `sendError`/`sendOk`** (the five
    incompatible wrappers in §2.6) → refuse; human resolves per §2.6.
  - Files with SSE frames: codemod processes only pure-JSON handlers, marks
    streaming handlers `EXEMPT-SSE`; if >50 % of sites are streaming it
    refuses the file.
  - **Consumer files:** the codemod never edits `client/`, `e2e/`,
    `scripts/`, `workers/` — consumer changes are manual (§3.4), guided by
    `--consumers` output.

- **Manual-review gate (binding):** codemod output is a *proposal*. Before
  commit the implementer (a) reviews every hunk, (b) resolves every
  `ENVELOPE-MANUAL`/`AMBIGUOUS-NEST`/`EXEMPT-SSE` marker, (c) runs
  `--consumers <prefix>` and edits every consumer, (d) updates `shared/api.ts`
  types (§6), (e) updates the `tasks.md` register row, (f) runs the audit
  script (§3.3). Only then commit.

### 3.3 Audit harness — `scripts/audit-api-envelope.mjs` + register

Replaces hand-copied grep evidence with one repeatable command. **This is
required tooling** (Phase 0), not optional — it is the Req 29/30/34 evidence
mechanism.

- **Scan:** for each `server/routes/*.ts` (excluding `__tests__/`), walk the
  AST (same TS-compiler approach as the codemod; shares a scanner module
  with `envelope-conformance.test.ts`) and classify every
  response-emitting call:

  ```text
  kind         := helper | inline-envelope | bare-json | bare-send | stream | non-json
  helper       := sendOk( | sendError(
  inline       := res.json/res.send literal containing top-level success:true+data
  bare-json    := res.json/res.status().json/res.send(object) not matching above
  stream       := res.write( | Content-Type text/event-stream responder
  non-json     := res.send(string/buffer), res.redirect, res.download
  ```

- **Register:** the disposition register lives in `tasks.md` as a markdown
  table (satisfies Req 4.1 "in `tasks.md`") with columns the script parses:

  ```text
  | file | disposition | json_sites | nonenvelope_sites | exempt_endpoints | consumers | commit |
  |------|-------------|-----------:|-----------------:|------------------|-----------|--------|
  | omni-tasks.ts | partial:1-sse | 9 | 0 | GET /:id/stream (sse-stream) | client/lib/omni-workspace-api.ts; … | <sha> |
  ```

  `disposition` grammar: `pending | migrate | exempt:<category>:<reason> |
  partial:<n>-<kind>`. The script verifies: every file in `server/routes/`
  appears exactly once (Req 4.1/30); `migrate` files have
  `nonenvelope_sites=0` (Req 29); `partial` files enumerate exempt
  endpoints (Req 19); totals reconcile (Req 34). `--write-tasks`
  regenerates the count columns in place so numbers can't drift from code;
  `--check` exits non-zero on violation and is wired as
  `npm run audit:envelope` (a `package.json` scripts addition — config-level,
  not a contract change).

- **Vitest guard:** `server/routes/__tests__/envelope-conformance.test.ts`
  imports the same scanner module and asserts, for every file whose register
  disposition is `migrate`, zero `bare-json`/`bare-send`/`inline-envelope`
  sites — turning Req 29 into a failing test rather than a paste-able grep.

### 3.4 Field-access rewrite rules (Req 13–14)

| Consumer pattern today | After migration |
| --- | --- |
| `body.tasks`, `body.user`, `res.team` (top-level payload read) | `body.data.tasks`, `body.data.user`, `res.data.team` |
| `body.message` on success | `body.data.message` |
| `body.error` as string / `body.error.message` absent | `body.error.message` / `body.error.code` (`ApiFailure`) |
| `body.success === false` branches | unchanged predicate; error access per above |
| `res.json()` untyped in `teams.api.ts` | annotate `Promise<ApiSuccess<T>>`, unwrap `.data` at boundary |
| `unwrap()` key-scan in `omni-workspace-api.ts:121-126` | strict `res.data` read — see below |
| `worldModelClient.ts` `res.projects` | `res.data.projects` after `/projects` nests |
| Tests asserting `response.body.team` / `body.error.type` | assert `body.data.team` / `body.error.code`+`details.type` |

**The `unwrap` problem (concrete).**
`omni-workspace-api.ts:115-126` currently finds "first key ≠ success/error".
After `omni-tasks`/`omni-workspaces`/`mcp` nest under `data`, that scan
would return the `data` **object** where callers expect e.g.
`OmniTaskRecord[]`. In the omni cluster commit the helper becomes a strict
envelope unwrap:

```ts
interface Envelope<T> { success: boolean; data?: T; error?: { message?: string } | string }
async function unwrap<T>(p: Promise<Envelope<T>>): Promise<T> {
  const res = await p;
  if (!res.success) throw new Error(typeof res.error === "string" ? res.error : res.error?.message || "request failed");
  return res.data as T;
}
```

and each method's generic becomes the *payload object* the server now sends
(e.g. `{tasks: OmniTaskRecord[]}`), with page-level call sites adjusted in
the same commit. This is the sanctioned "client-module unwrap pattern" of
Req 13 — a strict `.data` read, not normalization.

### 3.5 Typing strategy (typed consumer boundary)

- `apiClient` throws `ApiError` on non-2xx (`api-client.ts:154-156`), so
  success-path generics are typed `ApiSuccess<Payload>`; code that inspects
  `success` itself uses `ApiEnvelope<Payload>`.
- Payload types come from `shared/api.ts` (§6); where none exists, declare a
  local `interface …Payload` next to the consumer — no `any`.
- Raw-`fetch` consumers annotate the parsed body (`const body:
  ApiSuccess<T> = await res.json()`) and read `.data`; fire-and-forget
  beacons (`error-handler.ts`, `performance-monitor.ts`,
  `marketing-telemetry`) that ignore the body need **no change** — noted in
  the commit.
- This is compile-time checking, not a shim: `tsc --noEmit` fails on missed
  typed consumers; loosely-typed `any` consumers are caught by the §3.1 grep
  enumeration + targeted tests. Retyping consumers to `ApiSuccess<T>` is
  the single biggest regression-risk reducer available without a runtime
  shim — where responses were previously `any`/loosely typed, missed
  consumers become **typecheck errors**.

### 3.6 Cross-repo / third-party consumers

In-repo consumers are updated atomically. External consumers cannot be —
each is recorded as a risk note in the register: GitHub webhook sender
(`world-model.ts`), Paystack (`paystack.ts`), BigQuery remote functions
(`bq-remote.ts`), Dagger CI + `ratchet_runner.py` evidence ingest
(`world-model.ts` evidence endpoints), MCP/agent clients (`mcp.ts`), and
the `server/functions/ping` Cloud Function (separate deployable, noted in
§9).

### 3.7 Keeping each commit green (binding order)

Per-file commit checklist:

1. Audit counts + consumer list recorded (register row → `in-progress`).
2. Edit route file(s): `sendOk`/`sendError`, import added, exempt endpoints
   untouched and marker-commented (§5). (Codemod diff may be used as the
   starting point per §3.2 — reviewed, not trusted.)
3. Edit every enumerated consumer (client/e2e/scripts/workers/server tests).
4. Update `shared/api.ts` response types for the domain (§6).
5. Update MSW mocks / route tests asserting old shapes.
6. Run `npm run audit:envelope -- --file server/routes/<f>` → 0
   non-envelope sites for `migrate` files.
7. `npm run typecheck` + targeted `npx vitest run` green.
8. One commit: server + consumers + shared types + tests + `tasks.md` row +
   audit output in the message.

---

## 4. Route-file batching strategy, disposition register & phases

### 4.1 Ordering (Req 26–28)

Ascending risk; the checklist is materialized as the `tasks.md` register
before the first migration commit:

| Phase | Files | Rationale |
| --- | --- | --- |
| 0 | Foundation: `request-context.ts` `req.id` fix (§4.2); `error.middleware.ts` + `notFoundHandler` + `server/index.ts` `/api` 404 catch-all + `/api/ping` + Sentry fallback handler → `sendError`/`sendOk`; `scripts/audit-api-envelope.mjs` + scanner module; `scripts/api-envelope-codemod.mjs` (optional tool); `envelope-conformance.test.ts`; `package.json` `audit:envelope` script; initial `tasks.md` register (all 38 files `pending`) | Aligns last-mile emitters so route commits assume canonical errors; no route file touched |
| 1 | `demo.ts`, `farm.ts`, `rental.ts`, `chat.ts`, `e2b.ts`, `knowledge.ts`, `robotics.ts`, `error-reporting.ts`, `world-model-intelligence.ts`; exempt dispositions recorded for `health.ts`, `metrics.ts` (partial), `world-model-telemetry-stream.ts`, `bq-remote.ts` | Low traffic, few consumers; locks in exemption coverage early |
| 2 | `usage.ts`, `billing.ts`, `subscriptions.ts`, `paystack.ts` (partial: `/webhook` exempt), `users.ts`, `teams.ts`, `admin.ts`, `operations.ts`, `omni-projects.ts`, `omni-tasks.ts`+`omni-workspaces.ts`+`mcp.ts` (shared `omni-workspace-api.ts` consumer → cluster commit, Req 22), `marketing.ts`+`marketing.routes.ts` (factory pair → one commit) + `marketing-telemetry.ts` + `marketing-intelligence.ts`, `ai-agents.ts`, `lab-voice.ts` (partial: `/muse-think` exempt), `analytics.ts` (already-compliant), `omni-command.ts` (partial: JSON done, `/stream` exempt) | Mid traffic; client-lib-concentrated consumers first (Req 27) |
| 3 | `security.ts` (161 sites — Req 25 endpoint-cluster sub-commits: scans / vulnerabilities / compliance / recurring / CVE / analytics, each atomic with its consumers), `devops.ts` (86; `/webhooks/:provider` exempt → partial), `ai.ts` (46) | High blast radius |
| 4 | `auth.ts` (per-endpoint dispositions for Firebase/session contracts, Req 21; `authErrorResponse` + validators converted), `world-model.ts` remainder (~40 JSON sites; `/webhook` + `/evidence/build-attestation` + `/evidence/runtime-event` exempt → partial) | Highest risk, last |

Each phase ends with `npm run build` + `npm test` (DoD phase-final bar) and
a manual smoke of `/dashboard`, `/navigator`, `/omni`.

### 4.2 Phase-0 foundation details

- **`request-context.ts`:** after computing `requestId` (`:46-47`), set
  `(req as Request & { id?: string }).id = requestId;` alongside
  `res.locals['requestId']`. `sendOk`/`sendError` already read `req.id`
  (`api-response.ts:18`) — this populates `meta.requestId` without touching
  helper semantics (contract unchanged). Add/adjust a unit test asserting
  `meta.requestId` on a `sendOk` response through `requestContext`.
- **Global emitters → envelope:** `error.middleware.ts` `errorHandler`
  (`:238`) and `notFoundHandler` (`:255`) currently emit
  `{success:false,error:apiError}` where `apiError` carries
  `type`/`message`/`code`/`details`/`timestamp`/`requestId`. Convert to
  `sendError(req,res,status,{code:apiError.code,message:apiError.message,details:{type:apiError.type,…apiError.details}})`
  — `type` preserved under `details`, `timestamp`/`requestId` move to `meta`.
  `server/index.ts` `/api` 404 catch-all (`:290`) → `sendError(…,404,{code:'API_ENDPOINT_NOT_FOUND',message:'API endpoint not found'})`;
  `/api/ping` (`:272`) → `sendOk(req,res,{message,timestamp:…,version,ecosystem})`
  (payload `timestamp` kept inside `data` per E2/E3 review — it is a payload
  field here, not envelope meta; record decision in commit). Sentry fallback
  handler (`server/lib/logging/sentry.ts`) → `sendError` equivalent.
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
- **Audit script + scanner module:** `scripts/audit-api-envelope.mjs` (Node,
  TS-compiler API, no new deps) + a shared scanner module consumed by
  `envelope-conformance.test.ts` (§3.3). Wired as `npm run audit:envelope`.
- **Codemod (optional):** `scripts/api-envelope-codemod.mjs` per §3.2 —
  committed for reviewability/repeatability; dry-run default; never
  auto-commits; refuses local-`sendError`-wrapper files (§2.6).

### 4.3 Disposition register format (Req 4.1, 4.4)

Lives in **`tasks.md`** as a markdown table with the machine-parseable
columns of §3.3, updated in the same commit as each file's migration or
exemption decision (Req 4.4). `disposition` grammar:
`pending | migrate | exempt:<category>:<reason> | partial:<n>-<kind>`.
Reconciliation rules: every file in `server/routes/` (excluding
`__tests__/`) appears exactly once; `migrate` ⇒ `nonenvelope_sites = 0`;
`partial` files enumerate exempt endpoints; totals reconcile (Req 30/34).
No bulk exemptions, no retroactive skips.

### 4.4 Cluster-split rules for large files (Req 25)

- `security.ts` (161 sites): split by endpoint cluster — e.g. scans CRUD,
  vulnerabilities, compliance, recurring scans, CVE lookup, stats/analytics.
  Each sub-commit migrates its endpoints **and** their consumers atomically;
  the register tracks `partial:<remaining-sites>` between sub-commits.
- `devops.ts` (86): `/webhooks/:provider` is exempt
  (`webhook-receiver`, git-provider HMAC contract); remaining endpoints may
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
| `health.ts` | `exempt:infra-probe` | All 5 handlers — Nomad/Caddy/orchestrator probes expect bare `{status,timestamp,services}`; no SPA consumer |
| `metrics.ts` | `partial:1-non-json` | `GET /` Prometheus text success (`:45`) exempt (`text/plain` exposition, Prometheus contract); the two JSON error bodies (`:28-32,40`) **migrate** to `sendError` |
| `world-model-telemetry-stream.ts` | `exempt:sse-stream` | `GET /stream` only — pure `text/event-stream`; consumer `useProductionServerTelemetry.ts` is an SSE client |
| `bq-remote.ts` | `exempt:non-spa-agent-facing` | BigQuery remote-function contract `{calls}→{replies}` / `{errorMessage}` (`:54-157`); consumer is GCP BigQuery, not the SPA |
| `omni-command.ts` | `partial:1-sse` | JSON `POST /` already on helpers; `POST /stream` exempt SSE |
| `omni-tasks.ts` | `partial:1-sse` | `GET /:id/stream` exempt SSE; ~8 JSON sites migrate incl. `handleError` + rate-limit `handler` |
| `lab-voice.ts` | `partial:muse-think` | `POST /muse-think` exempt `non-spa-agent-facing` — proxies Deepgram upstream JSON/SSE verbatim; other endpoints migrate |
| `devops.ts` | `partial:webhook` | `POST /webhooks/:provider` exempt `webhook-receiver` (git-provider HMAC, registered pre-auth); rest migrate |
| `paystack.ts` | `partial:webhook` | `POST /webhook` exempt `webhook-receiver` (Paystack HMAC ack contract); `/config`, `/initialize`, `/verify/:reference` migrate (already `{success,data}` inline → `sendOk`/`sendError`) |
| `world-model.ts` | `partial:mixed` | `POST /webhook` (GitHub HMAC), `POST /evidence/build-attestation` + `POST /evidence/runtime-event` (HMAC evidence ingest for Dagger CI / `ratchet_runner.py`) exempt `webhook-receiver`; ~40 remaining JSON sites migrate |
| `analytics.ts` | `exempt:already-compliant` | Both handlers already `sendOk`/`sendError` (`:9-31`); web-vitals beacon ignores body |
| `auth.ts` | `migrate` | Req 21 — no blanket exemption; per-endpoint disposition at audit (all 4 routers are SPA-consumed; `/health` at `:253` is a public auth-subsystem probe but JSON — migrate unless audit shows an orchestrator contract) |
| `error-reporting.ts` | `migrate` | 3 sites; beacon consumers (`error-handler.ts`, `ErrorBoundary.tsx`) ignore the body — migration is trivial and avoids a weak exemption |
| `mcp.ts` | `migrate` | Verified REST-shaped (no JSON-RPC wire endpoint; `POST /tools/execute` is REST); all ~34 emission sites — inline `{success,data}` successes plus `{success:false,error}` failures — normalize to helpers |
| All other route files | `migrate` | Per-file audit confirms counts; `partial` only if SSE/webhook endpoints surface during audit |

Reconciliation: 38 files under `server/routes/` (excluding `__tests__/`) =
4 exempt (`health`, `world-model-telemetry-stream`, `bq-remote`,
`analytics`) + 7 partial (`metrics`, `omni-command`, `omni-tasks`,
`lab-voice`, `devops`, `paystack`, `world-model`) + 27 migrate — final
table produced by the audit script at completion (Req 30/34).

---

## 6. `shared/api.ts` response-type updates

`shared/api.ts` exports ~48 `*Response`-style interfaces; the majority
encode the **old** top-level shape (`{ team, success }`, `{ plans, success }`,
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

## 7. Testing & verification strategy

| Gate | Mechanism | Requirement |
| --- | --- | --- |
| Per-file zero non-envelope sites | `npm run audit:envelope -- --file server/routes/<f>` output pasted into commit + `tasks.md` row; classification: `helper`/`inline-envelope`/`bare-json`/`bare-send`/`stream`/`non-json` | Req 29 |
| Register completeness | `npm run audit:envelope -- --check` — every route file dispositioned once; `migrate` ⇒ 0 non-envelope; `partial` endpoints enumerated; totals reconcile | Req 4.1, 30, 34 |
| Conformance regression | `server/routes/__tests__/envelope-conformance.test.ts` fails on `bare-json`/`inline-envelope` sites in `migrate` files | Req 29, 32 |
| Helper regression | `npx vitest run server/lib/api-response.test.ts` unchanged + new `request-context` → `meta.requestId` assertion (Phase 0) | Req 32 |
| Route tests | `npx vitest run server/routes/__tests__/<touched>` — update assertions from `body.team`/`body.error.type` to `body.data.team`/`body.error.code`+`details.type` in the same commit | Req 32 |
| Client tests | `npx vitest run client/test/**` for edited modules (`worldModelClient.test.ts`, `api-client.test.ts`, omni/teams/auth hook tests, MSW `handlers.ts`/`mocks/api.ts` shape updates) | Req 32 |
| Typecheck per commit | `npm run typecheck` clean — `ApiSuccess<T>` consumer typing surfaces missed typed consumers | Req 31 |
| Build/lint | `npm run build` at each phase boundary + completion; `npm run lint` no new errors | Req 33 |
| Exempt wire-format proof | `git show <commit> -- <exempt handler ranges>` shows zero diff on exempt endpoints; `ENVELOPE-EXEMPT:` markers grep-verified | AC "verifiably unchanged" |
| Final audit | `npm run audit:envelope -- --write-tasks` regenerates the full per-file table into `tasks.md` | Req 34 |
| Smoke | manual smoke of `/dashboard`, `/navigator`, `/omni` at each phase boundary | Risk §8 mitigation |

No new contract-test framework is introduced; the audit script + scanner +
existing Vitest/supertest/MSW suites are the verification surface.

---

## 8. Risks & rollback

| # | Risk | Mitigation |
| --- | --- | --- |
| R1 | Missed consumer reads `undefined` at runtime (loosely-typed `any` responses) | Req 12 grep enumeration per file (both `apiClient` and raw `fetch` styles, plus `EventSource`/`sendBeacon`); `ApiSuccess<T>`/`ApiEnvelope<T>` typing catches typed misses at compile time; phase-boundary smoke of top pages; `handleErrorResponse` already tolerates both error shapes (`api-client.ts:186-191`) |
| R2 | Codemod mis-classifies a site (payload vs error intent, shadowed `sendError`) | Dry-run default; every hunk human-reviewed; `ENVELOPE-MANUAL`/`AMBIGUOUS-NEST`/`EXEMPT-SSE` markers force manual handling; refusal list covers local wrappers (§2.6); codemod is diff-proposal only, never authoritative; audit script independently verifies the result |
| R3 | `auth.ts` login/session blast radius | Migrated last (Phase 4) with per-endpoint dispositions (Req 21); `authErrorResponse`/validators converted with `req` threading; Firebase token endpoints dispositioned individually at audit |
| R4 | Webhook/HMAC endpoints broken for external senders | `webhook-receiver` exemptions with named consumers (GitHub, Paystack, git providers, evidence-ingest CI); exempt ranges diff-verified unchanged |
| R5 | "Compliant-by-flag" files (omni-*, mcp, ai-agents) have consumers already reading top-level fields | Req 6 `data`-nesting + same-commit consumer updates; `omni-workspace-api.ts` `unwrap` rewrite is the known hard case (§3.4) |
| R6 | `data.data` / payload-`meta` edge cases (E1–E4) produce surprising wire shapes | Mechanical default preserves field names; ambiguous sites flagged and recorded per commit; per-site unwrap permitted only when `data` was purely the payload slot |
| R7 | `security.ts`/`devops.ts` size forces mid-file mixed shapes | Req 25 endpoint-cluster sub-commits, each atomic with consumers; register `partial:<remaining>` tracks progress |
| R8 | Exempt endpoint accidentally converted | `ENVELOPE-EXEMPT:` markers + register reconciliation + diff-verification of exempt ranges |
| R9 | `shared/api.ts` reshape forces consumer rewrites beyond field-access | §6 escalation rule — design decision before the file's commit |
| R10 | Phase-0 global-emitter changes (`error.middleware.ts`, `/api` catch-all) have repo-wide blast radius | Landed as their own commit before any route file; existing error-shape consumers already tolerate `{code,message}` (`handleErrorResponse`); typecheck + full `npm test` at phase boundary; `git revert` restores atomically |
| R11 | Rollback | Each commit is self-contained (server + consumers + types + tests); `git revert <sha>` restores atomically. No migrations, no dual-shape window, no feature flag needed — rollback is trivial by construction. Audit/codemod scripts are additive tooling; reverting them affects nothing at runtime |

---

## 9. File-level change inventory

**New files:**

```text
scripts/audit-api-envelope.mjs                     # AST emission-site classifier + register reconciliation (Phase 0)
scripts/api-envelope-codemod.mjs                   # OPTIONAL TS-compiler-API codemod, dry-run proposal diffs (Phase 0)
server/routes/__tests__/envelope-conformance.test.ts  # vitest guard for migrate files (Phase 0)
.claude/specs/api-envelope-migration/tasks.md     # disposition register + per-file checklist (Phase 0)
CHANGELOG.md                                       # one entry at spec completion (public API contract change)
```

**Modified — foundation (Phase 0):**

```text
server/lib/middleware/request-context.ts           # +1 line: set req.id = requestId
server/lib/middleware/error.middleware.ts          # errorHandler/notFoundHandler → sendError
server/index.ts                                    # /api 404 catch-all + /api/ping → helpers
server/lib/logging/sentry.ts                       # fallback error handler → sendError
package.json                                       # + "audit:envelope" script only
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
client/lib/{worldModelClient,worldModelMutations,omni-workspace-api}.ts
client/lib/api/teams.api.ts, client/lib/services/paystack-client.ts
client/lib/{firebase-auth,auth-state,error-handler,performance-monitor}.ts
client/hooks/{use-auth,useWebMCP,useConversationalSpeech}.ts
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
catch-all are covered in Phase 0. `client/lib/normalizeNavigatorResponse.ts`
is confirmed deleted (commit `397a727`) — the Req AC "remains deleted" is
satisfied with no further action.

---

**Status:** draft — awaiting your approval at the design gate before proceeding to `tasks.md`.
