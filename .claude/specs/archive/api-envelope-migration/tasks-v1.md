# API Envelope Migration — Tasks

**Spec:** api-envelope-migration  
**Status:** draft  
**Updated:** 2026-12-27  
**Owner:** Backend / API Platform  
**Source of truth:** `.claude/specs/api-envelope-migration/design.md` (approved merged design) → `requirements.md` (Reqs 1–34)

## How to use this document

- This is the **authoritative task list** during implementation (per `docs/ENGINEERING-PROCESS-GATES.md` §Spec hygiene). The machine-parseable disposition register lives at the bottom of this file (§Register) and is updated **in the same commit** as each file's migration or exemption decision (Req 4).
- One task at a time (default mode). Each route-file migration is **one atomic commit** (server file + every enumerated consumer + `shared/api.ts` types + tests + register row); large files split into endpoint-cluster sub-commits that each leave the tree green (Req 22, 25).
- Per-file commit checklist (binding order, design §3.7): audit counts + consumer list → edit route file → edit every consumer → update `shared/api.ts` types → update MSW mocks/route tests → run audit → typecheck + targeted vitest → commit.
- **Definition of Done** (per `docs/DEFINITION-OF-DONE.md`): `npm run typecheck` clean; targeted `npx vitest run <files>` green; `npm run build` clean for `client/`/`server/` changes; `npm run lint` no new errors; `CHANGELOG.md` updated for the public-contract change; spec `tasks.md` synced per commit; archive via `git mv` on completion.

**Housekeeping note:** this file is `tasks-v1.md` at the tasks gate. On approval it becomes `tasks.md` (or is renamed) before Phase 0 begins; the register grammar below is what `scripts/audit-api-envelope.mjs --check` parses.

---

## Phase 0 — Foundation (no route files touched)

**Goal:** canonical error emitters aligned, audit + conformance tooling in place, register seeded with all 38 files `pending`. _Requirements: 1–4, 29–34_

**Parent task P0.1: `request-context.ts` `req.id` fix** — [ ] pending

- [ ] P0.1.1 `server/lib/middleware/request-context.ts`: after computing `requestId` (`:46-47`), add `(req as Request & { id?: string }).id = requestId;` alongside `res.locals['requestId']` so `sendOk`/`sendError` populate `meta.requestId` (`api-response.ts:18`) — helper contract unchanged. _Requirements: 5_
- [ ] P0.1.2 Add/adjust unit test asserting `meta.requestId` on a `sendOk` response through `requestContext`. _Requirements: 32_

**Parent task P0.2: global emitters → envelope** — [ ] pending

- [ ] P0.2.1 `server/lib/middleware/error.middleware.ts`: convert `errorHandler` (`:238`) and `notFoundHandler` (`:255`) to `sendError(req,res,status,{code:apiError.code,message:apiError.message,details:{type:apiError.type,…apiError.details}})` — `type` under `details`, `timestamp`/`requestId` move to `meta`. _Requirements: 5, 8_
- [ ] P0.2.2 `server/index.ts`: `/api` 404 catch-all (`:290`) → `sendError(…,404,{code:'API_ENDPOINT_NOT_FOUND',message:'API endpoint not found'})`; `/api/ping` (`:272`) → `sendOk(req,res,{message,timestamp,version,ecosystem})` — payload `timestamp` stays inside `data` (E3; record decision in commit). _Requirements: 5, 6_
- [ ] P0.2.3 `server/lib/logging/sentry.ts`: fallback error handler → `sendError`. _Requirements: 5_
- [ ] P0.2.4 Record auth/rate-limit/tenant middleware bodies as residual non-canonical emitters (explicitly out of scope); no code change. _Requirements: 5_

**Parent task P0.3: audit harness + scanner module** — [ ] pending

- [ ] P0.3.1 Create `scripts/audit-api-envelope.mjs` (Node, TS-compiler API, zero new deps): classify every response call as `helper | inline-envelope | bare-json | bare-send | stream | non-json`; reconcile against the register; `--check` exits non-zero on violation; `--file` reports one file; `--write-tasks` regenerates count columns. _Requirements: 2, 29, 30, 34_
- [ ] P0.3.2 Create the shared scanner module consumed by both the audit script and the vitest guard (design §3.3). _Requirements: 29_
- [ ] P0.3.3 `package.json`: add `"audit:envelope": "node scripts/audit-api-envelope.mjs"` (config-level only). _Requirements: 29_
- [ ] P0.3.4 Wire `npm run audit:envelope -- --check` into the verification commands used by every phase. _Requirements: 30_

**Parent task P0.4: optional codemod** — [ ] pending

- [ ] P0.4.1 Create `scripts/api-envelope-codemod.mjs` per design §3.2: transforms T1–T4, refusal list (local `sendError`/`sendOk` declarations, `AMBIGUOUS-NEST`, `EXEMPT-SSE`, unprovable `req`/`res`), `// ENVELOPE-MANUAL:` markers, `--consumers` mode running the §3.1 ripgrep pairs. Dry-run default; `--write` opt-in; never commits; never edits `client/`/`e2e/`/`scripts/`/`workers/`. _Requirements: 12, 17_
- [ ] P0.4.2 Document in the file header: proposal-only tool; human review gate (design §3.2 binding checklist) applies to every output. _Requirements: 22_

**Parent task P0.5: vitest conformance guard** — [ ] pending

- [ ] P0.5.1 Create `server/routes/__tests__/envelope-conformance.test.ts` importing the scanner module; assert zero `bare-json`/`bare-send`/`inline-envelope` sites for every register file dispositioned `migrate`. _Requirements: 29, 32_

**Parent task P0.6: seed the register** — [ ] pending

- [ ] P0.6.1 Populate the §Register table below with all **38** files under `server/routes/` (excluding `__tests__/`) as `pending`, proposed dispositions from design §5.2, and empty count columns. _Requirements: 1, 3, 4, 28_
- [ ] P0.6.2 Commit Phase 0 as one commit (foundation only — no route files). _Requirements: 23_

**Phase 0 verification**

```bash
npm run audit:envelope -- --check          # register reconciles: 38 files, all pending
npx vitest run server/lib/api-response.test.ts server/lib/middleware
npm run typecheck                          # clean
```

Expected: audit parses; conformance test passes vacuously (no `migrate` rows yet); typecheck clean.

---

## Phase 1 — Low-risk files + exemption dispositions

**Goal:** migrate 9 low-traffic files; record all 4 exempt + 4 partial dispositions with `ENVELOPE-EXEMPT:` markers. Files in ascending-risk order per design §4.1 (Req 26–28). _Requirements: 5–17, 18–21, 22–25, 29–34_

Per-file tasks share the same shape; the canonical procedure is P1.0 and each file task cites it. **Commit rule:** one commit per file (or per cluster where noted) containing server file + consumers + `shared/api.ts` types + tests + register row.

**Parent task P1.0: per-file migration procedure (applies to every file task below)** — [ ] pending

- [ ] P1.0.1 Run consumer enumeration (design §3.1; or `node scripts/api-envelope-codemod.mjs --consumers <prefix>`): `rg -n 'apiClient\.(get|post|put|patch|delete|upload|request)' client e2e scripts workers server` + `rg -n 'fetch\(' client e2e scripts workers server | rg '/api/|API_URL|<prefix>'` + `rg -n 'EventSource|sendBeacon|text/event-stream' client e2e scripts workers server` + `rg -n '<prefix>' workers scripts .dagger e2e airflow --glob '!node_modules'`. Record call-site list. _Requirements: 12_
- [ ] P1.0.2 Audit the file (`npm run audit:envelope -- --file server/routes/<f>` or codemod dry-run): record `json_sites`/`nonenvelope_sites` in the register row; resolve every `ENVELOPE-MANUAL`/`AMBIGUOUS-NEST`/`EXEMPT-SSE` marker; apply E1–E4 rules (design §2.2). _Requirements: 2, 5, 6, 7, 8, 9, 10_
- [ ] P1.0.3 Edit route file: `sendOk`/`sendError` (or `(req,res,…)` adapter delegating to canonical helpers — delete incompatible local `sendError(res,error,fallbackCode)` wrappers in `knowledge.ts:43`, `operations.ts:33`, `farm.ts:34`, `rental.ts:36`, `world-model-intelligence.ts:24` per design §2.6); add import once; exempt endpoints untouched + `// ENVELOPE-EXEMPT: <category> — <consumer contract>` markers (design §5.1). _Requirements: 5, 8, 9, 10, 19, 20_
- [ ] P1.0.4 Edit every enumerated consumer: top-level reads → `body.data.*`; string `body.error` → `body.error.message`/`.code`; annotate `ApiSuccess<T>`/`ApiEnvelope<T>` where feasible (design §3.4–3.5); fire-and-forget beacons noted unchanged. _Requirements: 11, 13, 14, 15, 16, 17_
- [ ] P1.0.5 Update `shared/api.ts` domain `*Response` interfaces in the same commit (remove `success`/envelope siblings so the interface describes the `data` payload; Paystack block gains `meta?` or re-aliases to `ApiSuccess<…>`); escalate any reshape forcing rewrites beyond field-access before committing (design §6). _Requirements: 11_
- [ ] P1.0.6 Update MSW mocks (`client/test/mocks/handlers.ts`, `client/test/mocks/api.ts`) and route tests (`server/routes/__tests__/*.test.ts`, `server/test/**`) asserting old shapes: `body.team` → `body.data.team`, `body.error.type` → `body.error.code`+`details.type`. _Requirements: 32_
- [ ] P1.0.7 Gates: `npm run audit:envelope -- --file server/routes/<f>` → 0 non-envelope for `migrate`; `npm run typecheck`; `npx vitest run server/lib/api-response.test.ts server/routes/__tests__/<touched> client/test/**` (edited modules); register row → `migrate`/`exempt`/`partial` with commit SHA; one commit. _Requirements: 29, 31, 32, 22_
- [ ] P1.0.8 If no SPA consumer found, commit message MUST state "no client consumers found — audit evidence: <grep command + result>" (Req 15). _Requirements: 15_

**Parent task P1.1: `demo.ts`** — [ ] pending

- [ ] P1.1.1 Execute P1.0 end-to-end on `server/routes/demo.ts` (1 site). _Requirements: 5–17, 22, 29_

**Parent task P1.2: `farm.ts`** — [ ] pending

- [ ] P1.2.1 Execute P1.0 on `server/routes/farm.ts` (~38 sites; delete local `sendError` wrapper `:34`; E2 — drop legacy top-level `timestamp` fields from health payloads). _Requirements: 5–17, 22, 29_

**Parent task P1.3: `rental.ts`** — [ ] pending

- [ ] P1.3.1 Execute P1.0 on `server/routes/rental.ts` (~39 sites; delete local `sendError` wrapper `:36`). _Requirements: 5–17, 22, 29_

**Parent task P1.4: `chat.ts`** — [ ] pending

- [ ] P1.4.1 Execute P1.0 on `server/routes/chat.ts` (3 sites). _Requirements: 5–17, 22, 29_

**Parent task P1.5: `e2b.ts`** — [ ] pending

- [ ] P1.5.1 Execute P1.0 on `server/routes/e2b.ts` (~17 sites; `__tests__/e2b` route test updated in-commit). _Requirements: 5–17, 22, 29, 32_

**Parent task P1.6: `knowledge.ts`** — [ ] pending

- [ ] P1.6.1 Execute P1.0 on `server/routes/knowledge.ts` (18 sites; delete local `sendError(res,error,fallbackCode)` wrapper `:43` — codemod refuses this file, migrate by hand or via reviewed diff). _Requirements: 5–17, 22, 29_

**Parent task P1.7: `robotics.ts`** — [ ] pending

- [ ] P1.7.1 Execute P1.0 on `server/routes/robotics.ts` (8 sites, 3/8 already conforming — complete the remainder; file is `migrate`, not partial). _Requirements: 5–17, 22, 29_

**Parent task P1.8: `error-reporting.ts`** — [ ] pending

- [ ] P1.8.1 Execute P1.0 on `server/routes/error-reporting.ts` (3 sites; beacon consumers `error-handler.ts`/`ErrorBoundary.tsx` ignore body — note in commit; `{success:false,message}` → `sendError(…,429,'Rate limit exceeded')` shape per design §2.3). _Requirements: 5–17, 22, 29_

**Parent task P1.9: `world-model-intelligence.ts`** — [ ] pending

- [ ] P1.9.1 Execute P1.0 on `server/routes/world-model-intelligence.ts` (8 sites; delete local `sendError` wrapper `:24`). _Requirements: 5–17, 22, 29_

**Parent task P1.10: exemption + partial dispositions (register + markers only where no code change)** — [ ] pending

- [ ] P1.10.1 `health.ts`: register `exempt:infra-probe:Nomad/Caddy/orchestrator probes expect bare {status,timestamp,services}; no SPA consumer`; add `// ENVELOPE-EXEMPT:` markers above all 5 handlers; no code change. _Requirements: 3, 18, 20, 19_
- [ ] P1.10.2 `metrics.ts`: register `partial:1-non-json` — `GET /` Prometheus `res.send(body)` text (`:45`) exempt (`text/plain` exposition contract); migrate the two JSON error bodies (`:28-32,40`) via `sendError`. _Requirements: 5, 8, 18, 19, 20_
- [ ] P1.10.3 `world-model-telemetry-stream.ts`: register `exempt:sse-stream:consumer useProductionServerTelemetry.ts is an SSE client`; marker above `GET /stream`; no code change. _Requirements: 3, 10, 18, 20_
- [ ] P1.10.4 `bq-remote.ts`: register `exempt:non-spa-agent-facing:BigQuery remote-function contract {calls}→{replies}/{errorMessage} (:54-157); consumer is GCP BigQuery`; markers on all handlers; no code change. _Requirements: 3, 18, 20_

**Phase 1 verification**

```bash
npm run audit:envelope -- --check          # 13 files dispositioned (9 migrate, 4 exempt/partial-seeded)
npx vitest run server/routes/__tests__ server/lib/api-response.test.ts
npm run typecheck && npm run build         # phase boundary: build clean
# manual smoke: /dashboard, /navigator, /omni
```

Expected: audit green for Phase-1 files; `npm test` targeted set green; exempt endpoints' diffs empty (`git show <sha> -- <file>` shows markers only).

---

## Phase 2 — Mid-traffic files, clusters & client-lib consumers

**Goal:** migrate 18 files/commits including the three mandated clusters. _Requirements: 5–17, 18–21, 22–25, 26–28, 29–34_

**Parent task P2.1: `usage.ts`** — [ ] pending

- [ ] P2.1.1 Execute P1.0 on `server/routes/usage.ts` (18 sites). _Requirements: 5–17, 22, 29_

**Parent task P2.2: `billing.ts`** — [ ] pending

- [ ] P2.2.1 Execute P1.0 on `server/routes/billing.ts` (20 sites). _Requirements: 5–17, 22, 29_

**Parent task P2.3: `subscriptions.ts`** — [ ] pending

- [ ] P2.3.1 Execute P1.0 on `server/routes/subscriptions.ts` (37 sites). _Requirements: 5–17, 22, 29_

**Parent task P2.4: `paystack.ts` (partial)** — [ ] pending

- [ ] P2.4.1 Execute P1.0 on `server/routes/paystack.ts` (12 sites): register `partial:webhook` — `POST /webhook` exempt `webhook-receiver` (Paystack HMAC ack contract, `ENVELOPE-EXEMPT:` marker); `/config`, `/initialize`, `/verify/:reference` migrate — already `{success,data}` inline → `sendOk`/`sendError`; reshape `Paystack*Response` types (`shared/api.ts:489-537`) to `ApiSuccess<…>`/`meta?` in-commit. _Requirements: 5, 6, 8, 18, 19, 20, 22, 29_

**Parent task P2.5: `users.ts`** — [ ] pending

- [ ] P2.5.1 Execute P1.0 on `server/routes/users.ts` (26 sites). _Requirements: 5–17, 22, 29_

**Parent task P2.6: `teams.ts`** — [ ] pending

- [ ] P2.6.1 Execute P1.0 on `server/routes/teams.ts` (67 sites): legacy `error:{type:'INTERNAL_SERVER_ERROR',message,code:'TEAMS_FETCH_FAILED'}` → `sendError(…,500,{code:'TEAMS_FETCH_FAILED',message,details:{type:…}})`; success spreads `{success:true,team|teams}` → `sendOk(req,res,{team|teams})`; `CreateTeamResponse{team,success}` → payload type; `client/lib/api/teams.api.ts` annotated `Promise<ApiSuccess<T>>` unwrapping `.data`. _Requirements: 5, 6, 8, 13, 22, 29_

**Parent task P2.7: `admin.ts`** — [ ] pending

- [ ] P2.7.1 Execute P1.0 on `server/routes/admin.ts` (27 sites; `__tests__/admin` + cross-tenant-isolation tests updated in-commit). _Requirements: 5–17, 22, 29, 32_

**Parent task P2.8: `operations.ts`** — [ ] pending

- [ ] P2.8.1 Execute P1.0 on `server/routes/operations.ts` (18 sites; delete local `sendError` wrapper `:33`). _Requirements: 5–17, 22, 29_

**Parent task P2.9: `omni-projects.ts`** — [ ] pending

- [ ] P2.9.1 Execute P1.0 on `server/routes/omni-projects.ts` (~11 sites; consumer `client/lib/omni-workspace-api.ts` updated in-commit). _Requirements: 5–17, 22, 29_

**Parent task P2.10: omni cluster — `omni-tasks.ts` + `omni-workspaces.ts` + `mcp.ts` (one commit, Req 22)** — [ ] pending

- [ ] P2.10.1 Consumer enumeration across all three mounts (`/api/omni/*`, `/api/mcp`); record combined call-site list. _Requirements: 12_
- [ ] P2.10.2 `omni-tasks.ts`: register `partial:1-sse` — `GET /:id/stream` exempt SSE; migrate ~8 JSON sites incl. `handleError` (`:88-97`) and rate-limit `handler` (`:37-40`) gaining `req` params (design T3); `{success:true,task}` spreads → `sendOk(req,res,{task},{status:201})`; flat `{success:false,error,code}` → `sendError` merging `code` into `error.code`. _Requirements: 5, 6, 8, 10, 19, 20, 22_
- [ ] P2.10.3 `omni-workspaces.ts`: migrate ~21 sites incl. `{success:true,team|teams}`-style spreads; same-commit consumer updates. _Requirements: 5, 6, 22_
- [ ] P2.10.4 `mcp.ts`: migrate all ~34 sites — verified REST-shaped (no JSON-RPC wire endpoint); inline `{success,data}` successes + `{success:false,error}` failures normalized to helpers. _Requirements: 5, 6, 8, 18_
- [ ] P2.10.5 `client/lib/omni-workspace-api.ts`: rewrite `unwrap()` (`:115-126`) from first-key-scan to strict `res.data` read per design §3.4; adjust method generics to payload objects and page-level call sites in the same commit. _Requirements: 6, 13, 14, 17_
- [ ] P2.10.6 Update `shared/api.ts` omni/mcp payload types; MSW mocks; tests; audit all three files → 0 non-envelope (minus exempt SSE); single cluster commit. _Requirements: 11, 22, 29, 32_

**Parent task P2.11: marketing cluster — `marketing.ts` + `marketing.routes.ts` (factory pair, one commit) + `marketing-telemetry.ts` + `marketing-intelligence.ts`** — [ ] pending

- [ ] P2.11.1 Consumer enumeration across `/api/marketing*`; record call-site list. _Requirements: 12_
- [ ] P2.11.2 `marketing.ts` + `marketing.routes.ts` (17 sites): identifier passthrough `res.json(result)` — unwrap at service boundary before `sendOk` if already-envelope (E1); `res.json({orphans})` → `sendOk(req,res,{orphans})`; fire-and-forget telemetry beacons noted unchanged. _Requirements: 5, 6, 7, 9_
- [ ] P2.11.3 `marketing-telemetry.ts` (8 sites) + `marketing-intelligence.ts` (7 sites): execute P1.0. _Requirements: 5–17, 22, 29_
- [ ] P2.11.4 Shared `shared/api.ts` marketing types, consumers, tests; audit → 0; commits (pair = one commit per Req 22 cluster rule). _Requirements: 11, 22, 29, 32_

**Parent task P2.12: `ai-agents.ts`** — [ ] pending

- [ ] P2.12.1 Execute P1.0 on `server/routes/ai-agents.ts` (~30 sites; `__tests__/ai-agents-create` updated; compliant-by-flag spreads nested under `data`). _Requirements: 5, 6, 22, 29, 32_

**Parent task P2.13: `lab-voice.ts` (partial)** — [ ] pending

- [ ] P2.13.1 Execute P1.0 on `server/routes/lab-voice.ts` (~44 sites): register `partial:muse-think` — `POST /muse-think` exempt `non-spa-agent-facing` (proxies Deepgram upstream JSON/SSE verbatim; `__tests__/lab-voice` updated); other endpoints migrate. _Requirements: 5, 8, 10, 18, 19, 20, 22, 29_

**Parent task P2.14: `analytics.ts` (already-compliant)** — [ ] pending

- [ ] P2.14.1 Register `exempt:already-compliant:both handlers already sendOk/sendError (:9-31); web-vitals beacon ignores body`; verify via audit (0 non-envelope); add `ENVELOPE-EXEMPT:` markers only if audit flags inline sites — no functional change expected. _Requirements: 3, 18, 20, 29_

**Parent task P2.15: `omni-command.ts` (partial)** — [ ] pending

- [ ] P2.15.1 Register `partial:1-sse` — `POST /` already on helpers; `POST /stream` exempt SSE (`ENVELOPE-EXEMPT:` marker); audit → 0 non-envelope JSON; consumers verified unchanged (already envelope-shaped). _Requirements: 3, 10, 18, 19, 20, 29_

**Phase 2 verification**

```bash
npm run audit:envelope -- --check
npx vitest run server/routes/__tests__ client/test
npm run typecheck && npm run build         # phase boundary
# manual smoke: /dashboard, /navigator, /omni
```

Expected: all Phase-2 files dispositioned; clusters landed as single commits; build clean.

---

## Phase 3 — High blast radius: `security.ts`, `devops.ts`, `ai.ts`

**Goal:** largest files via Req-25 endpoint-cluster sub-commits, each atomic with its consumers. _Requirements: 5–17, 22–25, 29–34_

**Parent task P3.0: cluster-split procedure for large files** — [ ] pending

- [ ] P3.0.1 For each sub-commit: enumerate consumers for that endpoint cluster only; audit counts; migrate endpoints + consumers + types + tests atomically; register tracks `partial:<remaining-sites>` between sub-commits until `migrate`. _Requirements: 12, 19, 22, 25_

**Parent task P3.1: `security.ts` (161 sites → endpoint-cluster sub-commits)** — [ ] pending

- [ ] P3.1.1 Sub-commit A — scans CRUD cluster: migrate endpoints + consumers + types + tests; register `partial:<remaining>`. _Requirements: 5–17, 22, 25, 29_
- [ ] P3.1.2 Sub-commit B — vulnerabilities cluster. _Requirements: 5–17, 22, 25, 29_
- [ ] P3.1.3 Sub-commit C — compliance cluster. _Requirements: 5–17, 22, 25, 29_
- [ ] P3.1.4 Sub-commit D — recurring scans cluster. _Requirements: 5–17, 22, 25, 29_
- [ ] P3.1.5 Sub-commit E — CVE lookup cluster. _Requirements: 5–17, 22, 25, 29_
- [ ] P3.1.6 Sub-commit F — stats/analytics remainder → register `migrate`; audit → 0 non-envelope; security route tests green. _Requirements: 5–17, 22, 25, 29, 32_

**Parent task P3.2: `devops.ts` (86 sites, partial)** — [ ] pending

- [ ] P3.2.1 Register `partial:webhook` — `POST /webhooks/:provider` exempt `webhook-receiver` (git-provider HMAC contract, registered pre-auth; `ENVELOPE-EXEMPT:` marker). _Requirements: 18, 19, 20_
- [ ] P3.2.2 Sub-commit A — repositories cluster (P3.0 procedure). _Requirements: 5–17, 22, 25, 29_
- [ ] P3.2.3 Sub-commit B — pipelines cluster. _Requirements: 5–17, 22, 25, 29_
- [ ] P3.2.4 Sub-commit C — deployments cluster. _Requirements: 5–17, 22, 25, 29_
- [ ] P3.2.5 Sub-commit D — analytics remainder → `migrate`; audit → 0 non-envelope JSON. _Requirements: 5–17, 22, 25, 29, 32_

**Parent task P3.3: `ai.ts` (46 sites)** — [ ] pending

- [ ] P3.3.1 Execute P1.0 on `server/routes/ai.ts` (46 sites); split into endpoint-cluster sub-commits only if review shows a natural consumer boundary (design §4.4); otherwise single commit. _Requirements: 5–17, 22, 25, 29_

**Phase 3 verification**

```bash
npm run audit:envelope -- --check
npx vitest run server/routes/__tests__ server/lib/api-response.test.ts client/test
npm run typecheck && npm run build && npm test   # phase-final bar
# manual smoke: /dashboard, /navigator, /omni
```

Expected: `security.ts`/`devops.ts` fully `migrate`/`partial:webhook` with 0 non-envelope JSON sites; exempt webhook diff-verified unchanged; full `npm test` green.

---

## Phase 4 — Highest risk: `auth.ts`, `world-model.ts` remainder

**Goal:** auth per-endpoint dispositions (Req 21); world-model mixed-file completion. _Requirements: 5–21, 22–25, 29–34_

**Parent task P4.1: `auth.ts`** — [ ] pending

- [ ] P4.1.1 Consumer enumeration across all 4 auth routers (`/login`, `/register`, dashboard auth flows — SPA-consumed); record call-site list incl. `firebase-auth.tsx`, `auth-state.ts`, `hooks/use-auth.ts`. _Requirements: 12_
- [ ] P4.1.2 Per-endpoint audit: every endpoint gets `migrate` or `exempt:<category>:<reason>`; Firebase token/session endpoints dispositioned individually — no blanket exemption (Req 21); `/health` at `:253` is a public auth-subsystem probe but JSON — migrate unless audit shows an orchestrator contract. _Requirements: 3, 18, 19, 20, 21_
- [ ] P4.1.3 Migrate JSON endpoints: `authErrorResponse` rewritten to `(req,res,status,error)=>sendError(…)` (`error:{type,message,code,timestamp}` → `{code,message,details:{type:'AUTHENTICATION_ERROR'}}`, `timestamp` → `meta`); validators converted; `{success:true,data:{user},timestamp}` → `sendOk(req,res,{user})` (E1/E2 — `data` was already the payload slot, `timestamp` dropped). _Requirements: 5, 6, 7, 8, 9_
- [ ] P4.1.4 Update all consumers + `shared/api.ts` auth response types + MSW auth mocks + auth tests in the same commit(s); cluster-split only if size demands (Req 25), each sub-commit atomic with consumers. _Requirements: 11–17, 22, 25, 32_
- [ ] P4.1.5 Gates: audit → 0 non-envelope (or enumerated partial); typecheck; targeted vitest (`auth.firebase-provisioning`, client auth tests); manual smoke of login/register/dashboard auth. _Requirements: 29, 31, 32_

**Parent task P4.2: `world-model.ts` remainder (partial:mixed)** — [ ] pending

- [ ] P4.2.1 Consumer enumeration across `/api/world-model*`; record call-site list incl. `worldModelClient.ts`, `worldModelMutations.ts`, sovereign telemetry consumers. _Requirements: 12_
- [ ] P4.2.2 Register `partial:mixed`: exempt `POST /webhook` (GitHub HMAC), `POST /evidence/build-attestation`, `POST /evidence/runtime-event` (HMAC evidence ingest for Dagger CI / `ratchet_runner.py`) — `webhook-receiver`, `ENVELOPE-EXEMPT:` markers, named consumers; external-consumer risk notes recorded (design §3.6). _Requirements: 3, 16, 18, 19, 20_
- [ ] P4.2.3 Migrate ~40 remaining JSON sites (`:137-427` region + stragglers): `{success,source,projects,count}` → `sendOk(req,res,{source,projects,count})`; `{success:true,data:graph}` → E1 default `data:{source,data:{nodes,links}}` unless audit proves pure payload-slot unwrap (record per-site); pagination `meta:{offset,limit,total}` kept inside `data` (E3); bare `{success:false,error:"…"}` → `sendError`; navigator/metadata routes already compliant — verify via audit, don't rework. _Requirements: 5, 6, 7, 8, 9_
- [ ] P4.2.4 Update `worldModelClient.ts`/`worldModelMutations.ts` (`res.projects` → `res.data.projects` where `/projects` nests), sovereign consumers, `shared/api.ts` world-model types, MSW mocks, tests — same commit. _Requirements: 11–17, 22, 32_
- [ ] P4.2.5 Gates: audit → 0 non-envelope JSON; typecheck; targeted vitest; exempt webhook/evidence ranges diff-verified unchanged (`git show <sha>`); manual smoke `/world`, `/navigator`, `/evidence`. _Requirements: 29, 31, 32_

**Phase 4 verification**

```bash
npm run audit:envelope -- --check          # all 38 files dispositioned
npx vitest run server/routes/__tests__ client/test server/lib
npm run typecheck && npm run build && npm test
# manual smoke: /dashboard, /navigator, /omni, /world, /evidence, login/register
```

Expected: 100% register coverage; highest-risk files landed last with per-endpoint dispositions; full test suite green.

---

## Phase 5 — Final reconciliation & closeout

**Goal:** Req 30/34 final audit, CHANGELOG, DoD, archive. _Requirements: 4, 29–34_

**Parent task P5.1: final audit + reconciliation** — [ ] pending

- [ ] P5.1.1 `npm run audit:envelope -- --write-tasks` regenerates the full per-file table (file | disposition | json_sites | nonenvelope_sites | exempt_endpoints | consumers | commit) into this document's register. _Requirements: 30, 34_
- [ ] P5.1.2 `npm run audit:envelope -- --check` exits 0: every `server/routes/*.ts` (excl. `__tests__/`) dispositioned exactly once; every `migrate` file `nonenvelope_sites=0`; every `partial` file's exempt endpoints enumerated; totals reconcile (38 = 4 exempt + 7 partial + 27 migrate per design §5.2, adjusted only by audit evidence). _Requirements: 1, 3, 4, 30, 34_
- [ ] P5.1.3 Final full-repo grep audit recorded in this file: per-file disposition + post-migration non-envelope count (0 for `migrate`, enumerated for `partial`/`exempt`). _Requirements: 29, 34_
- [ ] P5.1.4 Verify `ENVELOPE-EXEMPT:` markers grep-match register entries 1:1 (no orphan marks, no missing marks). _Requirements: 19, 20_
- [ ] P5.1.5 Confirm no client-side normalization shim exists: `client/lib/normalizeNavigatorResponse.ts` remains deleted; grep for `normalize.*Response` / `body.data ?? body` returns nothing new. _Requirements: 17_

**Parent task P5.2: DoD closeout** — [ ] pending

- [ ] P5.2.1 `CHANGELOG.md` entry for the public API contract change. _Requirements: (DoD)
- [ ] P5.2.2 `npm run typecheck` clean; `npm run lint` no new errors; `npm run build` clean; `npm test` green (phase-final). _Requirements: 31, 32, 33_
- [ ] P5.2.3 Sync `docs/` where route-consumer conventions changed; spec `tasks.md` marked `done`; `git mv` spec to `.claude/specs/archive/api-envelope-migration/` in the final commit. _Requirements: (DoD/spec hygiene)

**Final DoD checklist**

- [ ] `npm run typecheck` — clean
- [ ] `npx vitest run server/lib/api-response.test.ts server/routes/__tests__ client/test` — green
- [ ] `npm run build` — clean (client + server)
- [ ] `npm run lint` — no new errors
- [ ] `npm run audit:envelope -- --check` — green; `--write-tasks` table regenerated
- [ ] `npm test` — green at spec completion
- [ ] `CHANGELOG.md` updated; spec archived

---

## Disposition register (machine-parseable — design §3.3/§4.3 grammar)

`disposition` values: `pending | migrate | exempt:<category>:<reason> | partial:<n>-<kind>`. Updated in the same commit as each file's decision (Req 4). All 38 files under `server/routes/` excluding `__tests__/`.

| file | disposition | json_sites | nonenvelope_sites | exempt_endpoints | consumers | commit |
|------|-------------|-----------:|-----------------:|------------------|-----------|--------|
| admin.ts | pending | | | | | |
| ai-agents.ts | pending | | | | | |
| ai.ts | pending | | | | | |
| analytics.ts | exempt:already-compliant:both handlers sendOk/sendError (:9-31); web-vitals beacon ignores body | | | | | |
| auth.ts | pending | | | | | |
| billing.ts | pending | | | | | |
| bq-remote.ts | exempt:non-spa-agent-facing:BigQuery remote-function {calls}→{replies}/{errorMessage} (:54-157); consumer is GCP BigQuery | | | | | |
| chat.ts | pending | | | | | |
| demo.ts | pending | | | | | |
| devops.ts | pending | | | | | |
| e2b.ts | pending | | | | | |
| error-reporting.ts | pending | | | | | |
| farm.ts | pending | | | | | |
| health.ts | exempt:infra-probe:Nomad/Caddy/orchestrator probes expect bare {status,timestamp,services}; no SPA consumer | | | | | |
| knowledge.ts | pending | | | | | |
| lab-voice.ts | pending | | | | | |
| marketing-intelligence.ts | pending | | | | | |
| marketing-telemetry.ts | pending | | | | | |
| marketing.routes.ts | pending | | | | | |
| marketing.ts | pending | | | | | |
| mcp.ts | pending | | | | | |
| metrics.ts | pending | | | | | |
| omni-command.ts | pending | | | | | |
| omni-projects.ts | pending | | | | | |
| omni-tasks.ts | pending | | | | | |
| omni-workspaces.ts | pending | | | | | |
| operations.ts | pending | | | | | |
| paystack.ts | pending | | | | | |
| rental.ts | pending | | | | | |
| robotics.ts | pending | | | | | |
| security.ts | pending | | | | | |
| subscriptions.ts | pending | | | | | |
| teams.ts | pending | | | | | |
| usage.ts | pending | | | | | |
| users.ts | pending | | | | | |
| world-model-intelligence.ts | pending | | | | | |
| world-model-telemetry-stream.ts | exempt:sse-stream:consumer useProductionServerTelemetry.ts is an SSE client; GET /stream only | | | | | |
| world-model.ts | pending | | | | | |

Pre-seeded dispositions per design §5.2 (final values set at each file's audit): `analytics`, `bq-remote`, `health`, `world-model-telemetry-stream` → exempt; `metrics` → `partial:1-non-json`; `omni-command`, `omni-tasks` → `partial:1-sse`; `lab-voice` → `partial:muse-think`; `devops`, `paystack` → `partial:webhook`; `world-model` → `partial:mixed`; remaining 27 files → `migrate`.

---

## Phase Status

| Phase | Name | Status |
|-------|------|--------|
| 0 | Foundation (request-id fix, global emitters, audit/codemod/conformance tooling, register seed) | pending |
| 1 | Low-risk files + exemption dispositions (9 migrate + 4 exempt/partial) | pending |
| 2 | Mid-traffic files, clusters (omni, marketing), client-lib consumers (18 files) | pending |
| 3 | High blast radius: security (clustered), devops (partial), ai | pending |
| 4 | auth.ts per-endpoint dispositions; world-model.ts remainder (partial:mixed) | pending |
| 5 | Final audit reconciliation, DoD, CHANGELOG, archive | pending |

---

**Status:** draft — awaiting your approval at the tasks gate before implementation begins.
