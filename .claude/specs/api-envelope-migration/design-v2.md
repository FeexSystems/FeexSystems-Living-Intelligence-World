# Design Document — API Envelope Migration (v2: codemod-assisted atomic migration)

**Spec:** api-envelope-migration
**Status:** draft
**Updated:** 2026-12-27
**Owner:** Backend / API Platform
**Source of truth:** `.claude/specs/api-envelope-migration/requirements.md` (approved); `shared/api.ts` (`ApiEnvelope`/`ApiSuccess`/`ApiFailure`/`ApiErrorBody`/`ApiMeta`, lines 1157–1187); `server/lib/api-response.ts` (`sendOk`/`sendError`, lines 25–69); `server/lib/api-response.test.ts`

> **Alternative-approach note.** This is `design-v2.md` — an alternative to a
> straightforward per-file manual migration. The alternative is **not** a
> different wire contract or a dual-shape transition (both are forbidden by
> requirements Req 22–24). It is a different *execution mechanism*: a
> committed, reviewable codemod produces candidate per-file diffs, a
> machine-checked disposition register + audit script replaces ad-hoc grep
> evidence, and consumer typing is hardened at the `ApiEnvelope<T>` boundary
> instead of relying on loosely-typed field access. Every requirement in
> `requirements.md` is still satisfied — including atomic per-file commits,
> strict `data`-nesting, explicit dispositions, and the ban on
> normalization shims. Sections that differ from a "manual-only" design are
> marked **[ALT]**.

---

## 1. Overview

The approved requirements fix the *what* (envelope conformance, atomic
per-file commits, consumer updates in the same commit, explicit
dispositions) but leave the *how* open. A naive execution is ~30 route files
edited by hand, ~640 emission sites rewritten by hand, ~59+ consumer call
sites found by ad-hoc grep, and verification by hand-copied grep output into
`tasks.md`. That is slow, error-prone exactly where the spec is most
error-prone (missed consumers, missed `res.json` variants, silent register
drift), and produces weak audit evidence.

This design keeps every requirement and changes three mechanics:

1. **Codemod-first server migration [ALT].** A committed script,
   `scripts/api-envelope-codemod.mjs`, built on the TypeScript compiler API
   (already a dependency — `typescript ^5.6.0`; no new runtime dep),
   deterministically rewrites the mechanical 80 % of each route file:
   `res.json(...)`, `res.status(n).json(...)`, `res.send(object)` →
   `sendOk`/`sendError`, including the error-shape mapping. It emits a
   per-file diff plus a machine-readable report of sites it *refused* to
   touch. A human reviews every hunk and every refusal before the file's
   single atomic commit. The codemod never commits, never batches files,
   and never emits dual-shape output — it only produces the new shape or
   leaves the site untouched with a marker.
2. **Register-driven audit harness [ALT].** `scripts/audit-api-envelope.mjs`
   scans `server/routes/`, classifies every JSON-emitting site, cross-checks
   the disposition register maintained as a machine-parseable table in
   `tasks.md`, and prints the per-file evidence table required by Req 29/30/34
   — replacing hand-copied greps with a repeatable command whose output is
   pasted (or CI-asserted) verbatim.
3. **Typed consumer boundary [ALT].** Instead of letting each call site
   keep its ad-hoc response type, every migrated route's consumers are
   retyped to `ApiEnvelope<Payload>` (or `ApiSuccess<Payload>` on the
   success path, since `apiClient` throws on non-2xx), so `tsc --noEmit`
   becomes a *compile-time* consumer-completeness check on top of the
   mandatory grep enumeration (Req 12). No runtime shim is added —
   `apiClient.request<T>` keeps returning raw `response.json()`
   (`client/lib/api-client.ts:163-165`); only the *types* at call sites
   change.

What stays identical to a manual migration: one commit per route file
(cluster-commits only where files share consumers, Req 22/25), server +
consumer updates atomic in that commit, ascending risk ordering (Req 26),
per-endpoint dispositions inside `partial` files (Req 19), and the DoD gate
per commit.

---

## 2. Verified facts (checked in-session, 2026-12-27, branch `feat/ui-ux-design-refinement`)

| Claim | Evidence | Result |
|---|---|---|
| Envelope contract exists and is canonical | `shared/api.ts:1157-1187` — `ApiErrorBody{code,message,details?,retryable?}`, `ApiMeta{timestamp,requestId?}`, `ApiSuccess<T>{success:true,data:T,meta?}`, `ApiFailure{success:false,error,meta?}`, `ApiEnvelope<T>` union | ✅ |
| Emission helpers exist | `server/lib/api-response.ts:25-36` `sendOk(req,res,data,{status?,meta?})` → `{success:true,data,meta:{timestamp,requestId?}}`; `:38-54` `sendError(req,res,status,error,{meta?})` with `statusCodeToErrorCode` default `:56-69` | ✅ |
| Helper tests exist | `server/lib/api-response.test.ts` — asserts `{success:true,data,meta}` and error `code` derivation | ✅ |
| Reference migrated files | `server/routes/omni-command.ts:14,46-63` uses `sendOk`/`sendError`; `server/routes/analytics.ts:3,9-31` same | ✅ |
| `world-model.ts` is *mixed*, not uniformly compliant | `server/routes/world-model.ts:137-142` emits `{success:true,source,projects,count}` (spread, non-strict); `:147,152,162,171,186,192,202` emit inline `{success:true,data:…}` **without** `meta` and **without** `sendOk`; `:159,168,178,198` emit `{success:false,error:"…"}` inline | ⚠️ "already compliant" is per-endpoint; file disposition is `partial` |
| "Compliant-by-flag" pattern confirmed | `server/routes/omni-tasks.ts:38` `{success:false,error:"…"}`; `:88-97` `handleError` emits `{success:false,error:err.message,code:err.code}` (flat `code` sibling, not `error.code`); `:111,121,130,139,149,254` emit `{success:true,task|tasks|patches|events}` spread; `:165-236` SSE `/:id/stream` endpoint (`res.write` frames, `text/event-stream`) | ✅ |
| `teams.ts` error shape diverges from `ApiErrorBody` | `server/routes/teams.ts:~127-133,155-160` emits `error:{type:'INTERNAL_SERVER_ERROR',message,code:'TEAMS_FETCH_FAILED'}` — a `type` field that is **not** in `ApiErrorBody`; success sites spread `{success:true,teams}` / `{success:true,team}` | ✅ needs explicit error-field mapping (see §3.2 T2) |
| `mcp.ts` is REST-shaped, already `data`-nested but not via helpers | `server/routes/mcp.ts:27,41,103,116,130,195,208,219,233,265,278` — all `{success:true,data:{…}}` inline literals; no JSON-RPC wire endpoint found (tools execute is `POST /mcp/tools/execute`, REST, `:240-268`) | ⚠️ near-compliant; disposition `migrate` (uniformity) or per-endpoint `already-compliant` — decided in §5 |
| `omni-workspace-api.ts` unwrap is key-order-fragile | `client/lib/omni-workspace-api.ts:115-126` — `unwrap()` finds "first key ≠ success/error"; after `data`-nesting it would return the `data` **object** (`{tasks:[…]}`) where callers expect the array — must be rewritten to read `.data` in the same commit as `omni-tasks.ts`/`omni-workspaces.ts`/`mcp.ts` migration | ✅ concrete consumer break the codemod cannot fix |
| `apiClient` returns raw JSON, error path already envelope-tolerant | `client/lib/api-client.ts:163-165` `return await response.json()`; `:186-191` `handleErrorResponse` already reads `errorData.error.message`/`.code` when `error` is an object | ✅ Req 36 assumption confirmed — no HTTP-layer change needed |
| Consumer surface is split raw-`fetch` vs `apiClient` | ~84 `apiClient.*` call sites and ~78 raw `fetch('/api/…')`/`fetch(\`${API_URL}/api/…\`)` sites across `client/` (69 files reference api-client/fetch); domain modules exist only for world-model, omni, teams (`client/lib/api/teams.api.ts` uses raw fetch + `res.json()`) | ✅ consumer enumeration must grep **both** patterns per Req 12 |
| Health/metrics are probe-shaped | `server/routes/health.ts` — 5 handlers (`handleHealthCheck:9`, `handleReadinessCheck:142`, `handleLivenessCheck:194`, `handleCapabilitiesCheck:272`, `handleMetrics:351`) all emit bare `{status,timestamp,…}` consumed by Nomad/Caddy/orchestrators; mounted at `server/index.ts:193-199`; `server/routes/metrics.ts:45` `res.status(200).send(body)` Prometheus text at `/metrics` (`index.ts:205`) | ✅ `exempt:infra-probe` |
| Telemetry stream is pure SSE | `server/routes/world-model-telemetry-stream.ts:135-262` — `text/event-stream`, `res.write` frames, no JSON endpoints | ✅ `exempt:sse-stream` |
| `bq-remote.ts` is an external agent-facing protocol | `server/routes/bq-remote.ts:149` `{replies}`, `:54,100,107,116,120,157` `{errorMessage}` — BigQuery remote-function batch contract | ✅ `exempt:non-spa-agent-facing` |
| `error-reporting.ts` is an SPA-internal beacon | `server/routes/error-reporting.ts:51-77` — 3 sites `{success:true,errorId}`/`{success:false,message}`; consumer `client/lib/error-handler.ts:184` and `client/components/ui/ErrorBoundary.tsx:42` POST with `keepalive` and **ignore the response body** | ✅ `migrate` (3 trivial sites) preferred over exemption — see §5 |
| `marketing.routes.ts` is a factory consumed by `marketing.ts` | `server/routes/marketing.ts:11` `import { createMarketingRoutes } from "./marketing.routes"`; bare payloads `{orphans}`,`{graph}`,`res.json(result)` (`marketing.routes.ts:21-186`) | ✅ one coherent cluster → single commit (Req 22) |
| Route mount map | `server/index.ts:193-260` — `/health*` probes, `/metrics`, `/api/demo`, `/api/chat`, `/api/analytics/performance`, then routers at `/api/auth`, `/api/users`, `/api/usage`, `/api/billing`, `/api/subscriptions`, `/api/paystack`, `/api/bq-remote`, `/api/e2b`, `/api/ai`, `/api/devops`, `/api/security`, `/api/teams`, `/api/admin`, `/api/world-model[/intelligence|/omni-command|/telemetry]`, `/api/omni/{workspaces,tasks,projects}`, `/api/robotics`, `/api/lab/voice`, `/api/marketing[/telemetry|/intelligence]`, `/api/ai-agents`, `/api/operations`, `/api/rental`, `/api/farm`, `/api/knowledge`, `/api/mcp`, `/api/errors` | ✅ consumer grep prefixes derive from this table |
| Emission-site census | `grep -o "res\.json\|res\.send\|sendOk\|sendError\|res\.status(.*\.json" server/routes/*.ts` per-file counts: security 161, devops 86, teams 67, world-model 49, ai 46, lab-voice 42, rental 39, farm 38, subscriptions 37, mcp 34, ai-agents 29, marketing 28, admin 27, users 26, omni-workspaces 21, billing 20, e2b 19, usage 18, operations 18, knowledge 18, marketing.routes 17, paystack 12, omni-projects 12, auth 11, omni-tasks 9, world-model-intelligence 8, robotics 8, marketing-telemetry 8, omni-command 7, marketing-intelligence 7, health 7, bq-remote 7, analytics 5, error-reporting 3, chat 3, metrics 2, demo 1, telemetry-stream 0 | ✅ ordering input for Req 26 (counts include SSE/error sites — audit script refines) |
| Route-level tests exist for several files | `server/routes/__tests__/`: admin, ai-agents-create, auth.firebase-provisioning, bq-remote, cross-tenant-isolation, e2b, health, lab-voice, marketing-*, metrics.route, runtime-event.route, security, teams | ✅ targeted `vitest` set per commit is enumerable |
| `normalizeNavigatorResponse.ts` **exists** on this branch | `client/lib/normalizeNavigatorResponse.ts` + `client/lib/__tests__/normalizeNavigatorResponse.test.ts`; grep shows no importer outside its own test — it is dead code, contradicting Req AC "remains deleted" | ⚠️ flag to requirements owner; design treats it as out-of-scope dead code unless judge rules otherwise (§8 risk R7) |
| No codemod dependency present | `package.json` deps include `typescript ^5.6.0`, `esbuild`, `vitest`; **no** `ts-morph`/`jscodeshift` | ✅ codemod uses the TS compiler API directly — zero new deps |

---

## 3. Component Design

### 3.1 Envelope emission mechanics (unchanged contract, uniform path)

Every `migrate`/`partial`-JSON site emits through `sendOk`/`sendError`
(`server/lib/api-response.ts`). Per-file rules:

- **Import:** `import { sendOk, sendError } from "../lib/api-response";`
  (all files under `server/routes/` are exactly one level deep — verified
  against the 38-file listing; the codemod computes the relative path anyway).
- **Success:** `sendOk(req, res, payload)`; prior non-200 success statuses
  preserved via `sendOk(req, res, payload, { status: N })` (e.g.
  `omni-tasks.ts:111` `201`).
- **Error:** `sendError(req, res, status, errorOrString)`. String errors get
  the status-derived `code` (`api-response.ts:56-69`); structured errors keep
  an explicit domain `code` (preferred — e.g. `TaskError.code`,
  `teams.ts`' `TEAM_NOT_FOUND`).
- **Non-JSON preserved:** file downloads, redirects, `res.send(string)`,
  SSE `res.write` frames, and non-`/api` surfaces are untouched (Req 9/10).
- **Inline-envelope policy [decision D1]:** sites already shaped
  `{success:true,data:X}` inline (world-model.ts, mcp.ts) are *wire-near-
  compliant* but bypass `sendOk`, so they lack `meta` and evade the helper
  contract. In the file's migration commit they are normalized to `sendOk`/
  `sendError` — `meta.timestamp` is additive and cannot break consumers
  (Req 5 requires the helper path "or an equivalent helper producing
  byte-identical envelope semantics"; uniformity wins for the reference
  files). Files whose *entire* content is already helper-emitted
  (`omni-command.ts` JSON endpoints, `analytics.ts`) are registered
  `exempt:already-compliant` for their JSON surface with the SSE endpoint
  carrying its own `exempt:sse-stream` entry → file disposition `partial`.

### 3.2 Codemod — `scripts/api-envelope-codemod.mjs` [ALT]

**Purpose:** produce a *candidate* diff for one route file at a time. It is
a dev tool, committed for reviewability/repeatability, never run in CI as a
gate, and never auto-commits.

**Implementation:** TypeScript compiler API (`ts.createSourceFile` +
AST walk; no new dependency). Node ESM script, mirrors
`scripts/validate-setup.ts` conventions. CLI:

```text
node scripts/api-envelope-codemod.mjs --file server/routes/omni-tasks.ts [--write] [--report out.json]
node scripts/api-envelope-codemod.mjs --consumers /api/omni/tasks   # grep-guided consumer list (Req 12 evidence)
```

Default is dry-run (prints unified diff + report); `--write` applies text
edits in place. `--consumers` mode shells out to the same ripgrep patterns
the audit script uses, printing every `client/`, `e2e/`, `scripts/`,
`workers/`, `server/` hit for a mount prefix — this output is pasted into
the commit message / `tasks.md` row as Req 12 evidence.

**Transform catalog (what it DOES rewrite):**

| ID | Pattern | Rewrite |
|---|---|---|
| T1 | `res.json(EXPR)` / `res.status(N).json(EXPR)` / `res.send(EXPR)` where `EXPR` is an object literal or identifier, on a success path | `sendOk(req, res, PAYLOAD)` / `sendOk(req, res, PAYLOAD, { status: N })`. `PAYLOAD` = the whole prior payload **minus** top-level `success`/`error`/`meta` keys (Req 6/7: all payload fields nest under `data`; field names preserved verbatim). Identifier args pass through unchanged (`res.json(response)` → `sendOk(req,res,response)`) **unless** flagged ambiguous (below). |
| T2 | Error literals: `{success:false,error:"msg"}`, `{success:false,error:{message,code?,type?}}`, `{error:"msg"}`, `{message:"msg"}`, `{success:false,error:"…",code:"…"}` (flat sibling `code`, e.g. `omni-tasks.ts:92`) | `sendError(req, res, STATUS, ARG)`. Mapping: string `error`/`message` → string arg (status-derived code); object `error` → `{code: error.code ?? STATUS_DERIVED, message: error.message, details: {…non-contract fields like `type`…}}`; flat `code` sibling merges into `error.code`. Prior user-facing `message` text preserved verbatim (Req 8). STATUS taken from the literal's `res.status(N)` or default 500-with-review-flag when absent. |
| T3 | `res.status(N).json({success:true,…})` inside `catch`/helper fns (`handleError` in `omni-tasks.ts:88-97`, rate-limiter `handler:` in `omni-tasks.ts:37-40`) | Same T1/T2 rules; helper functions gain `req: Request` parameter when they lack it (signature edit included in diff; call sites updated mechanically). |
| T4 | Import injection | Adds `import { sendOk, sendError } from "<rel>/lib/api-response";` once per file, merged into existing import block style. |
| T5 | Consumer-report generation | `--consumers` mode only; emits the Req 12 call-site list. |

**What it CANNOT do (explicit refusal list — emits `// ENVELOPE-MANUAL:` comment + report entry, leaves code untouched):**

- `res.json(EXPR)` where `EXPR` is a call/conditional/member expression whose
  payload-vs-error intent is not locally decidable (e.g. `res.json(result)`
  where `result` may already be an envelope from a service) → manual.
- Object literals already containing a top-level `data` key alongside other
  payload fields (`world-model.ts:147` `{success:true,source,data:graph}`)
  → flagged `AMBIGUOUS-NEST`; manual decision per D2 below.
- `res.write(...)`, `res.send(stream/buffer)`, `res.redirect`, template
  literals, `next(err)`, endpoints inside `router.use`/`app.use` middleware
  chains whose `req`/`res` binding the codemod cannot prove.
- Any file containing `text/event-stream` or `res.write` SSE frames →
  codemod processes only the file's pure-JSON route handlers and marks each
  streaming handler `EXEMPT-SSE` in the report (supports Req 10/19
  `partial` bookkeeping); if >50 % of sites are streaming it refuses the
  file entirely.
- **Consumer files:** the codemod never edits `client/`, `e2e/`, `scripts/`,
  `workers/`. Consumer changes are manual, guided by `--consumers` output —
  field-access renames (`body.tasks` → `body.data.tasks`) require knowing
  each endpoint's payload keys, which is semantic, not syntactic.

**Manual-review gate (per file, binding):** codemod output is a *proposal*.
Before commit, the implementer (a) reviews every hunk, (b) resolves every
`ENVELOPE-MANUAL`/`AMBIGUOUS-NEST`/`EXEMPT-SSE` marker, (c) runs
`--consumers <prefix>` and edits every consumer, (d) updates `shared/api.ts`
types for the file's domain (§3.6), (e) updates the `tasks.md` register row,
(f) runs the audit script (§3.3) and pastes its output. Only then commit.

### 3.3 Audit harness — `scripts/audit-api-envelope.mjs` + register [ALT]

Replaces hand-copied grep evidence with one repeatable command.

**Scan:** for each `server/routes/*.ts` (excluding `__tests__/`), walk the
AST (same TS-compiler approach) and classify every response-emitting call:

```text
kind         := helper | inline-envelope | bare-json | bare-send | stream | non-json
helper       := sendOk( | sendError(
inline       := res.json/res.send literal containing top-level success:true+data
bare-json    := res.json/res.status().json/res.send(object) not matching above
stream       := res.write( | Content-Type text/event-stream responder
non-json     := res.send(string/buffer), res.redirect, res.download
```

**Register:** the disposition register lives in `tasks.md` as a markdown
table (satisfies Req 4.1 "in `tasks.md`") with columns the script parses:

```text
| file | disposition | json_sites | nonenvelope_sites | exempt_endpoints | consumers | commit |
|------|-------------|-----------:|-----------------:|------------------|-----------|--------|
| omni-tasks.ts | partial:1-sse | 9 | 0 | GET /:id/stream (sse-stream) | client/lib/omni-workspace-api.ts; … | <sha> |
```

`disposition` grammar: `pending | migrate | exempt:<category>:<reason> |
partial:<n>-<kind>`. The script verifies: every file in `server/routes/`
appears exactly once (Req 4.1/30); `migrate` files have `nonenvelope_sites=0`
(Req 29); `partial` files enumerate exempt endpoints (Req 19); totals
reconcile (Req 34). `--write-tasks` regenerates the count columns in place
so numbers can't drift from code; `--check` exits non-zero on violation and
is wired as `npm run audit:envelope` (added to `package.json` scripts — a
config-level addition, not a contract change).

**Vitest guard:** `server/routes/__tests__/envelope-conformance.test.ts`
imports the same scanner module and asserts, for every file whose register
disposition is `migrate`, zero `bare-json`/`bare-send`/`inline-envelope`
sites — turning Req 29 into a failing test rather than a paste-able grep.
(`server/lib/api-response.test.ts` remains the helper regression suite,
Req 32.)

### 3.4 Consumer-migration mechanics + typing strategy [ALT]

Per Req 11–17, each route file's commit updates **every** in-repo consumer.
Mechanics:

1. **Enumerate (Req 12):** `node scripts/api-envelope-codemod.mjs
   --consumers <mount-prefix>` (e.g. `/api/teams`, `/omni/tasks`) greps
   `client/`, `e2e/`, `scripts/`, `workers/`, `server/` for both
   `fetch('/api/…')`/`fetch(\`…/api/…\`)` and `apiClient.*('/…')` patterns
   (baseURL `/api`, `api-client.ts:30`). Output pasted into commit body.
2. **Field-access updates (Req 13):** top-level reads move under `.data`:
   `body.tasks` → `body.data.tasks`, `res.team` → `res.data.team`, etc.
   Where a domain client module exists, update the module once instead of
   every page (`worldModelClient.ts`, `omni-workspace-api.ts`,
   `teams.api.ts`).
3. **Error-path updates (Req 14):** `body.error` string reads →
   `body.error.message`/`body.error.code`; rely on existing
   `handleApiError` (`api-client.ts:281-298`) and
   `handleErrorResponse` (`:178-218`) — both already tolerate
   `{code,message}` objects; verified no regression needed.
4. **Typing [ALT]:** callers retype responses as
   `ApiSuccess<Payload>` (success path only — `apiClient` throws `ApiError`
   on non-2xx before returning, `api-client.ts:154-156`) or
   `ApiEnvelope<Payload>` where the code inspects `success` itself. Payload
   types come from `shared/api.ts` (§3.6). This makes missed consumers a
   **typecheck error** where responses were previously `any`/loosely typed —
   the single biggest regression-risk reducer available without a shim.
   Raw-`fetch` consumers (e.g. `teams.api.ts:13` `return res.json()`)
   annotate the return type `Promise<ApiSuccess<T>>` and unwrap `.data` at
   the boundary, matching the `worldModelClient.ts` precedent.
5. **Forbidden (Req 17):** no `normalize*Response` helpers, no
   `body.data ?? body` fallbacks, no `?envelope=1` flags. The only
   permitted unwrap is the *strict* envelope unwrap already established
   (`omni-workspace-api.ts:121-126` pattern, corrected to read `.data`
   directly — see §3.5 example).
6. **No-consumer files (Req 15):** commit body carries
   `no client consumers found — audit evidence: <consumers-mode output>`.

**Concrete example — `omni-workspace-api.ts` `unwrap` (lines 115-126):**
today it scans keys to find "the payload key". After `omni-tasks.ts` /
`omni-workspaces.ts` / `mcp.ts` nest under `data`, the correct rewrite in
that commit is:

```ts
interface Envelope<T> { success: boolean; data?: T; error?: { message?: string } | string }
async function unwrap<T>(p: Promise<Envelope<T>>): Promise<T> {
  const res = await p;
  if (!res.success) throw new Error(typeof res.error === "string" ? res.error : res.error?.message || "request failed");
  return res.data as T;   // strict envelope unwrap — no fallback
}
```

and each `omniTaskApi`/`omniWorkspaceApi`/`omniMcpApi` method's generic
changes from the bare payload (`OmniTaskRecord[]`) to the payload *object*
the server now sends (`{ tasks: OmniTaskRecord[] }`), with call sites in
`client/pages/**/omni*` adjusted in the same commit. This is the sanctioned
"client-module unwrap pattern" of Req 13 — a strict `.data` read, not a
normalization shim.

### 3.5 `partial` files and per-endpoint bookkeeping

Files mixing JSON + SSE/webhook keep both in one file; the register's
`exempt_endpoints` column enumerates them (Req 19). Codemod marks streaming
handlers `EXEMPT-SSE`; webhook handlers (e.g. the GitHub webhook receiver
inside `world-model.ts`, HMAC-verified per AGENTS.md) are marked
`EXEMPT-WEBHOOK` manually during review — the codemod refuses to rewrite
handlers it cannot prove are SPA-consumed only when they match known
non-envelope signatures; otherwise the reviewer decides. Exempt endpoints'
wire format is diff-verified unchanged (Req AC: "verifiably unchanged" —
`git diff` on those handler bodies shows zero changes).

### 3.6 `shared/api.ts` type migration

The file's ~30 `*Response` interfaces (`CreateTeamResponse{team,success}`,
`GetTeamsResponse`-style spreads, `Paystack*Response` already
`{success,data:{…}}` at `shared/api.ts:489-537`, etc.) encode the **old**
top-level shape. Per-file commit rule:

- For each migrated route file, update its corresponding `shared/api.ts`
  interfaces **in the same commit**: remove the `success` field and any
  envelope siblings; the interface then describes the `data` payload.
  Consumers type calls `apiClient.get<ApiSuccess<ThatInterface>>()`.
- `Paystack*Response` types already match `{success,data}` — they gain an
  optional `meta?: ApiMeta` (or are re-aliased to `ApiSuccess<…>`) in the
  `paystack.ts` commit; minimal churn.
- Interfaces consumed by multiple route files migrate with the *first* of
  those files' commits; later commits reuse them.
- Any type whose reshape would force consumer rewrites beyond field-access
  (requirements Risk §6) is escalated as a design decision **before** that
  file's commit — never silently reshaped.

---

## 4. Migration workflow (per file) and phase plan

**Per-file pipeline (binding order):**

```text
1. Register row exists (disposition pending→migrate) in tasks.md
2. codemod --file <f> --report → review diff + resolve all markers
3. codemod --consumers <prefix> → paste call-site list into commit draft
4. Edit consumers (client/, e2e/, scripts/, workers/, server-internal)
5. Update shared/api.ts types for the domain
6. node scripts/audit-api-envelope.mjs --file <f> → 0 non-envelope sites
7. Update tasks.md row (sites, consumers, commit sha)
8. npm run typecheck && npx vitest run <touched tests> && npm run build (phase boundaries)
9. ONE commit: server file + consumers + shared types + tasks.md row + audit output
```

**Phases (Req 26 ordering, explicit checklist in `tasks.md` before first commit — Req 28):**

| Phase | Files (ascending risk) | Rationale |
|---|---|---|
| 0 | `scripts/api-envelope-codemod.mjs`, `scripts/audit-api-envelope.mjs`, `server/routes/__tests__/envelope-conformance.test.ts`, `package.json` (`audit:envelope` script), initial `tasks.md` register (all 38 files, `pending`) | tooling + register first; no route changes |
| 1 | `demo.ts`, `metrics.ts`→exempt, `farm.ts`, `rental.ts`, `chat.ts`, `e2b.ts`, `knowledge.ts`, `robotics.ts`, `error-reporting.ts`, `bq-remote.ts`→exempt, `health.ts`→exempt, `world-model-telemetry-stream.ts`→exempt | low traffic; establishes exempt dispositions early so register coverage is provable |
| 2 | `usage.ts`, `billing.ts`, `subscriptions.ts`, `paystack.ts`, `users.ts`, `teams.ts`, `admin.ts`, `operations.ts`, `bq-remote.ts` (done P1), `world-model-intelligence.ts`, `omni-projects.ts`, `omni-tasks.ts`+`omni-workspaces.ts`+`mcp.ts` (shared `unwrap` consumer — cluster commit allowed by Req 22), `marketing.ts`+`marketing.routes.ts`+`marketing-telemetry.ts`+`marketing-intelligence.ts` (cluster), `ai-agents.ts`, `lab-voice.ts`, `analytics.ts`→already-compliant, `omni-command.ts`→partial(already done) | mid traffic; client-lib-concentrated consumers preferred early (Req 27) |
| 3 | `security.ts` (161 sites — Req 25 permits endpoint-cluster sub-commits, each atomic with its consumers), `devops.ts`, `ai.ts` | high blast radius |
| 4 | `auth.ts` (per-endpoint dispositions for Firebase/session contracts, Req 21), `world-model.ts` remainder (49 sites: spread→nest, webhook→exempt, inline-envelope→sendOk normalization) | highest risk, last |

Each phase ends with `npm run build` + full `npm test` (DoD phase-final bar).

---

## 5. Disposition register — proposed initial entries

Final dispositions are set during each file's audit (Req 4.2 counts recorded
before migration); this table is the *expected* starting register so the
Phase-0 commit is reviewable. `sites` = JSON-emitting sites counted by the
audit script (refines the §2 census).

| File | Proposed disposition | Category / endpoints | Consumer concentration |
|---|---|---|---|
| `health.ts` | `exempt:infra-probe` | all 5 handlers (`/health`, `/health/ready`, `/health/live`, `/health/metrics`, `/health/capabilities`) — Nomad/Caddy/orchestrator probes expect bare `{status,…}` (`health.ts:33,177,195,279,361`) | none in `client/` |
| `metrics.ts` | `exempt:infra-probe` | `/metrics` Prometheus text (`metrics.ts:45` `res.send(body)`); `:40` error is JSON → see note | none |
| `world-model-telemetry-stream.ts` | `exempt:sse-stream` | `GET /stream` only (`:135-262`) | `client/components/sovereign/useProductionServerTelemetry.ts` (SSE client, unaffected) |
| `bq-remote.ts` | `exempt:non-spa-agent-facing` | BigQuery remote-function batch protocol `{replies}`/`{errorMessage}` (`:54-157`) | GCP BQ remote functions (external contract) |
| `omni-command.ts` | `partial:1-sse` | JSON `POST /` already `sendOk`/`sendError`; `POST /stream` SSE exempt (`:67-135`) | `client/` omni-command callers |
| `omni-tasks.ts` | `partial:1-sse` | `GET /:id/stream` SSE exempt (`:165-236`); 8 JSON sites migrate incl. `handleError` (`:88-97`) + rate-limit `handler` (`:37-40`) | `client/lib/omni-workspace-api.ts` (`omniTaskApi`) |
| `world-model.ts` | `partial:mixed` | GitHub webhook (HMAC) → `exempt:webhook-receiver`; SSE/stream endpoints → `exempt:sse-stream`; ~40 remaining JSON sites migrate (spread nests, inline-envelope→`sendOk`, bare errors→`sendError`) | `client/lib/worldModelClient.ts`, `worldModelMutations.ts`, navigator pages, e2e |
| `analytics.ts` | `exempt:already-compliant` | both handlers on `sendOk`/`sendError` (`:9-31`) | web-vitals beacon (response ignored) |
| `mcp.ts` | `migrate` | all 11 sites inline `{success,data}` → `sendOk`/`sendError` (D1); `POST /tools/execute` is REST, SPA-consumed via `omniMcpApi` | `client/lib/omni-workspace-api.ts` (`omniMcpApi`) |
| `error-reporting.ts` | `migrate` | 3 sites; beacon consumer ignores body — migration is trivial and avoids a weak exemption | `client/lib/error-handler.ts:184`, `ErrorBoundary.tsx:42` (body unread — commit notes this) |
| `auth.ts` | `migrate` | 11 sites; per-endpoint disposition for any Firebase/session contract that cannot envelope (Req 21) — decided at audit | `/login`, `/register`, dashboard auth flows |
| `marketing.routes.ts` + `marketing.ts` | `migrate` (cluster, Req 22) | factory + wrapper; bare payloads `{graph}`,`{orphans}`,`res.json(result)` | marketing intelligence pages |
| `security.ts` | `migrate` (sub-commits per Req 25) | 161 sites — largest file; endpoint-cluster commits | `/dashboard/security`, admin pages |
| `devops.ts`, `ai.ts`, `teams.ts`, `admin.ts`, `users.ts`, `usage.ts`, `billing.ts`, `subscriptions.ts`, `paystack.ts`, `operations.ts`, `world-model-intelligence.ts`, `omni-projects.ts`, `omni-workspaces.ts`, `ai-agents.ts`, `lab-voice.ts`, `farm.ts`, `rental.ts`, `knowledge.ts`, `robotics.ts`, `e2b.ts`, `chat.ts`, `demo.ts`, `marketing-telemetry.ts`, `marketing-intelligence.ts` | `migrate` | per-file audit confirms counts; `partial` only if SSE/webhook endpoints surface | per `--consumers` output |

**Register reconciliation (Req 30/34):** 38 files under `server/routes/`
(excluding `__tests__/`) = 5 exempt + 3 partial + ~30 migrate — final
table produced by `audit-api-envelope.mjs --write-tasks` at spec completion
and pasted into `tasks.md`.

---

## 6. Testing & verification

| Gate | Mechanism | Requirement |
|---|---|---|
| Per-file zero non-envelope sites | `node scripts/audit-api-envelope.mjs --file <f>` output pasted in commit; `envelope-conformance.test.ts` fails CI/dev on regression for `migrate` files | Req 29, 32 |
| Register completeness | `audit-api-envelope.mjs --check` — every route file dispositioned once; migrate=0 sites; partial endpoints enumerated | Req 4.1, 30, 34 |
| Typecheck per commit | `npm run typecheck` clean — now *stronger*: `ApiSuccess<T>` consumer typing catches missed typed consumers | Req 31 |
| Targeted tests | `npx vitest run server/lib/api-response.test.ts server/routes/__tests__/<touched>` + client tests for edited modules (`worldModelClient.test.ts`, `normalizeNavigatorResponse.test.ts` unaffected) | Req 32 |
| Build/lint | `npm run build` at phase boundaries + completion; `npm run lint` no new errors | Req 33 |
| Exempt wire-format proof | `git show <commit> -- <exempt handler ranges>` shows zero diff on exempt endpoints | AC "verifiably unchanged" |
| Final audit | `audit-api-envelope.mjs --write-tasks` regenerates full table into `tasks.md` | Req 34 |
| Smoke | manual smoke of `/dashboard`, `/navigator`, `/omni` at each phase boundary (highest-traffic consumers) | Risk §6 mitigation |

---

## 7. Risks & rollback

| # | Risk | Mitigation |
|---|---|---|
| R1 | Codemod mis-classifies a site (payload vs error intent) | Dry-run default; every hunk human-reviewed; `ENVELOPE-MANUAL` markers force manual handling; codemod is diff-proposal only, never authoritative |
| R2 | Missed consumer reads `undefined` at runtime (loosely-typed `any` responses) | Req 12 enumeration via `--consumers` (both fetch styles); `ApiSuccess<T>` typing surfaces typed misses at compile time; phase-boundary smoke of top pages; `handleApiError` regression-covered |
| R3 | `unwrap`-style fragile consumers (`omni-workspace-api.ts:121-126`) break silently | Explicitly enumerated in §3.4 example; its rewrite is part of the omni cluster commit; `client/lib/__tests__/` coverage where present |
| R4 | `world-model.ts` `data`-sibling ambiguity (`{success,data,source,count}`) | `AMBIGUOUS-NEST` refusal → per-site manual decision (D2: siblings move *inside* the `data` payload object so wire is `data:{source,data:graph,count}` — consumers read `body.data.*`; recorded per-site in commit) |
| R5 | `security.ts`/`devops.ts` size forces sub-commits that leave mixed shapes mid-file | Req 25 permits endpoint-cluster sub-commits; each still atomic with its consumers; register `partial:<remaining>` tracks sub-progress |
| R6 | Exempt endpoint accidentally converted | Codemod `EXEMPT-SSE`/`EXEMPT-WEBHOOK` markers + diff-verification of exempt ranges (§6) |
| R7 | `normalizeNavigatorResponse.ts` exists (dead code) despite Req AC "remains deleted" | **Escalate to requirements owner at design gate**; design default: leave untouched (out of scope), delete only if judge amends AC |
| R8 | `shared/api.ts` reshape forces consumer rewrites beyond field-access | §3.6 escalation rule — design decision before the file's commit |
| R9 | Rollback | Each commit is self-contained; `git revert <sha>` restores server+consumer+types atomically. No state, no migrations, no dual-shape window — rollback is trivial by construction. Codemod/audit scripts are additive tooling; reverting them affects nothing at runtime |

---

## 8. File inventory

**New files:**

```text
scripts/api-envelope-codemod.mjs              # TS-compiler-API codemod (§3.2)
scripts/audit-api-envelope.mjs                # register-aware scanner (§3.3)
server/routes/__tests__/envelope-conformance.test.ts  # vitest guard for migrate files
```

**Modified files:**

```text
package.json                                  # + "audit:envelope" script only
.claude/specs/api-envelope-migration/tasks.md # register table + per-file rows (created in Phase 0)
CHANGELOG.md                                  # one entry at spec completion (public API contract change)
shared/api.ts                                 # per-domain *Response type reshapes, per-file commits
server/routes/*.ts (≈30 migrate/partial files) # per-file commits per §4
client/lib/api-client.ts                      # NO change expected (Req: only if audit reveals defect)
client/lib/worldModelClient.ts, worldModelMutations.ts, omni-workspace-api.ts, api/teams.api.ts, + ad-hoc page/component call sites  # per-file consumer commits
client/pages/**, client/components/**         # field-access updates per consumer enumeration
e2e/*.spec.ts, scripts/*, workers/*           # same-commit updates where they consume migrated routes
server/routes/__tests__/*.test.ts             # expectation updates where tests assert old shapes
docs/                                         # route-consumer documentation sync per DoD
```

**Explicitly untouched:** `server/lib/api-response.ts`, `shared/api.ts`
envelope block (`:1157-1187`), all exempt endpoints' handler bodies,
`client/lib/api-client.ts` (unless defect found), SSE/stream wire formats,
webhook contracts, route paths/methods/auth/business logic/status codes.

---

**Status:** draft — awaiting your approval at the design gate before proceeding to `tasks.md`.
