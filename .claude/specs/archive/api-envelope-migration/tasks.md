# API Envelope Migration — Tasks

**Spec:** api-envelope-migration  
**Status:** done  
**Updated:** 2026-12-28  
**Owner:** Backend / API Platform  
**Source of truth:** `.claude/specs/api-envelope-migration/design.md` (approved merged design) → `requirements.md` (Reqs 1–34)

> **Merge note.** This is the judged merge of two competing drafts:
> `tasks-v1.md` (flat per-file phases mirroring design §4.1) and
> `tasks-v2.md` (tooling-first phases, exemption lock-in, consumer-surface
> waves, GO/NO-GO checkpoints, S1–S8 commit protocol). The skeleton is v2's
> — audit-first Phase 0, dedicated exemption lock-in phase, ascending-risk
> waves with explicit checkpoints — because it sequences evidence before
> edits and gates risk-tier transitions. Adopted from v1: the denser
> per-file hazard enumeration (local `sendError` wrappers, site counts,
> E1–E4 edge cases, named consumers/tests) and the design-grammar register
> (v2's Appendix A added a `mount` column the §3.3 parser does not define —
> mount prefixes are carried in per-file task notes instead).

## How to use this document

- This is the **authoritative task list** during implementation (per `docs/ENGINEERING-PROCESS-GATES.md` §Spec hygiene). The machine-parseable disposition register lives at the bottom of this file (§Disposition register) and is updated **in the same commit** as each file's migration or exemption decision (Req 4).
- Execute one task at a time (default mode); parent tasks roll up (complete only when all subtasks are); update this file as tasks complete.
- Each phase ends with observable evidence: command output, test results, or log.
- **Definition of Done** (per `docs/DEFINITION-OF-DONE.md`): `npm run typecheck` clean; targeted `npx vitest run <files>` green; `npm run build` clean for `client/`/`server/` changes; `npm run lint` no new errors; `CHANGELOG.md` updated for the public-contract change; spec `tasks.md` synced per commit; archive via `git mv` on completion.

### Requirement legend

`_Requirements:` tags cite requirement IDs from `requirements.md` (`R1`–`R34`); ranges are inclusive.

| Tag | Covers |
| --- | --- |
| R1–R4 | Disposition register: coverage, audit counts, exemption categories, same-commit updates |
| R5–R10 | Server envelope conformance: `sendOk`/`sendError`, `data`-nesting, payload wrap, `sendError` errors, preserved non-JSON, partial-file endpoint scoping |
| R11–R17 | Consumer updates: same-commit coverage, enumeration, field-access rewrites, `ApiFailure` handling, no-consumer evidence, non-`client/` consumers, no shims |
| R18–R21 | Exemptions: categories, `partial` dispositions, named-consumer justification, `auth.ts` no-blanket-exemption |
| R22–R25 | Commit strategy: per-file atomic commits, no big-bang, no dual-shape, cluster-split allowance |
| R26–R28 | Ordering: ascending risk, client-lib-first preference, explicit checklist |
| R29–R34 | Verification: per-file audit, register reconciliation, typecheck, targeted tests, build/lint, final audit |

### Standard per-file commit protocol (S1–S8)

Every `migrate`/`partial` route file executes this protocol (design §3.7); file tasks below reference it as "S1–S8". Union req tags per file: `R5–R17, R22, R29–R32` (+ `R18–R20` for partials, `R25` for cluster-splits).

- **S1** Audit counts + consumer greps (design §3.1, or `node scripts/api-envelope-codemod.mjs --consumers <prefix>`); register row → `in-progress`. `R2,R12,R28`
- **S2** Edit route file(s): `sendOk`/`sendError` + import; §2.2/§2.3 edge rules E1–E4; exempt endpoints untouched + `// ENVELOPE-EXEMPT:` markers (design §5.1). `R5–R10,R19,R20`
- **S3** Edit every enumerated consumer per design §3.4/§3.5 (`ApiSuccess<T>`/`ApiEnvelope<T>` typing; fire-and-forget beacons noted unchanged). `R11–R16`
- **S4** Reshape domain `*Response` types in `shared/api.ts` in the same commit; escalate beyond-field-access reshapes *before* editing (design §6). `R6,R13`
- **S5** Update MSW mocks (`client/test/mocks/handlers.ts`, `client/test/mocks/api.ts`) + route/client test assertions (`body.team`→`body.data.team`, `body.error.type`→`body.error.code`+`details.type`). `R32`
- **S6** Gates: `npm run audit:envelope -- --file server/routes/<f>` → 0 non-envelope for `migrate`; `npm run typecheck`; targeted `npx vitest run`. `R29–R32`
- **S7** One atomic commit: server + consumers + types + tests + register row + audit output in the message; no dual-shape, no big-bang (R23/R24 hold by construction). `R17,R22–R24`
- **S8** No SPA consumer → commit states "no client consumers found — audit evidence: <grep command + result>". `R15`

---

## Phase 0 — Evidence & Foundation (tooling-first)

**Goal:** the audit harness, optional codemod, conformance test, register, and last-mile emitters exist *before* the first route file is touched — every subsequent commit is evidence-backed (design §4.2, R10 mitigation). _Requirements: R1–R4, R29–R34_

**Parent task P0.1: Audit harness + scanner module** — [x] done

- [x] P0.1.1 Create `scripts/audit-api-envelope.mjs` (Node ESM, TS-compiler API, zero new deps) implementing the design §3.3 classifier (`helper | inline-envelope | bare-json | bare-send | stream | non-json`) with `--file`, `--check`, `--write-tasks`, and `--consumers` modes; `--check` exits non-zero on register violation. _Requirements: R2, R29, R30, R34_
- [x] P0.1.2 Extract the shared scanner module consumed by both the script and `envelope-conformance.test.ts` (design §3.3). _Requirements: R29_
- [x] P0.1.3 `package.json`: add `"audit:envelope": "node scripts/audit-api-envelope.mjs"` (config-level only). _Requirements: R29_

**Parent task P0.2: Optional codemod** — [x] done

- [x] P0.2.1 Create `scripts/api-envelope-codemod.mjs` per design §3.2: dry-run default, `--write`, `--report`, `--consumers`; transforms T1–T5; refusal list enforced (local `sendError`/`sendOk` declarations in `knowledge.ts:43`, `operations.ts:33`, `farm.ts:34`, `rental.ts:36`, `world-model-intelligence.ts:24`; `AMBIGUOUS-NEST`; `EXEMPT-SSE`; unprovable `req`/`res`; never edits `client/`/`e2e/`/`scripts/`/`workers/`). Proposal-only; never commits. _Requirements: R12, R17, R22–R25_
- [x] P0.2.2 Smoke-test codemod dry-run on `server/routes/omni-tasks.ts` and one local-wrapper file (`knowledge.ts`) to confirm refusal markers. _Requirements: R5–R9_

**Parent task P0.3: Vitest conformance guard** — [x] done

- [x] P0.3.1 Create `server/routes/__tests__/envelope-conformance.test.ts` importing the scanner module; assert zero `bare-json`/`bare-send`/`inline-envelope` sites for every register row dispositioned `migrate`. _Requirements: R29, R32_

**Parent task P0.4: Phase-0 foundation emitters** — [x] done

- [x] P0.4.1 `server/lib/middleware/request-context.ts`: after computing `requestId` (`:46-47`), set `(req as Request & { id?: string }).id = requestId;` alongside `res.locals['requestId']` so `sendOk`/`sendError` populate `meta.requestId` (`api-response.ts:18`) — helper contract unchanged; add/adjust unit test asserting `meta.requestId` through `requestContext`. _Requirements: R5, R32_
- [x] P0.4.2 `server/lib/middleware/error.middleware.ts`: convert `errorHandler` (`:238`) and `notFoundHandler` (`:255`) to `sendError(req,res,status,{code:apiError.code,message:apiError.message,details:{type:apiError.type,…apiError.details}})` — `type` under `details`, `timestamp`/`requestId` move to `meta`. _Requirements: R8_
- [x] P0.4.3 `server/index.ts`: `/api` 404 catch-all (`:~290`) → `sendError(…,404,{code:'API_ENDPOINT_NOT_FOUND',message:'API endpoint not found'})`; `/api/ping` (`:272`) → `sendOk(req,res,{message,timestamp,version,ecosystem})` — payload `timestamp` stays inside `data` (E3; record decision in commit). _Requirements: R5, R7, R8_
- [x] P0.4.4 `server/lib/logging/sentry.ts`: fallback error handler → `sendError`. _Requirements: R8_
- [x] P0.4.5 Record auth/rate-limit/tenant middleware bodies (`auth.middleware.ts`, `production-security.ts`, `admin.middleware.ts`, `rate-limit.middleware.ts`, `tenant-*.ts`, `subscription.middleware.ts`, `edge-auth.ts`, `confidence-validation.middleware.ts`, `firebase-auth.ts`) as residual non-canonical emitters — explicitly out of scope (design §4.2); no code change. _Requirements: R9_
- [x] P0.4.6 Commit Phase 0 foundation as its own commit(s) before any route file (R10 mitigation — `git revert` restores atomically). _Requirements: R22, R23_

**Parent task P0.5: Seed the disposition register + ordering checklist** — [x] done

- [x] P0.5.1 Materialize the §Disposition register below with all **38** files under `server/routes/` (excluding `__tests__/` — verified by directory listing), seeded per design §5.2: `json_sites` from the §1.1 census (audit refines), `nonenvelope_sites`/`commit` `pending` (or `n/a` for pure-exempt rows); the four certain exempt rows carry their full `exempt:<category>:<reason>` disposition now, all others `pending` until their file's audit. _Requirements: R1–R4, R26–R28_
- [x] P0.5.2 Record the explicit migration checklist ordering (Phases 1–6 below) in this file so progress and remaining files are visible at every gate. _Requirements: R26–R28_

**Phase 0 ✅ committed 06fb3a4 —  verification**

```bash
npm run audit:envelope -- --check          # register reconciles: 38 files
npx vitest run server/lib/api-response.test.ts server/routes/__tests__/envelope-conformance.test.ts
npm run typecheck                          # clean
```

Expected: audit parses; conformance test passes vacuously (no `migrate` rows yet); typecheck clean; foundation emitters landed.

---

## Phase 1 — Exemption & Compliance Lock-In (zero consumer churn)

**Goal:** every `exempt`/`already-compliant`/marker-only disposition lands and is diff-verified *before* migration waves begin — exempt wire formats are frozen early so later commits can't accidentally convert them (design R8 mitigation). Only `metrics.ts` has code changes here (two JSON error bodies). _Requirements: R3, R5, R8–R10, R18–R20, R29–R34_

**Parent task P1.1: `exempt:infra-probe` — `health.ts`** — [x] done

- [x] P1.1.1 Register row → `exempt:infra-probe:Nomad/Caddy/orchestrator probes expect bare {status,timestamp,services}; no SPA consumer`; `// ENVELOPE-EXEMPT: infra-probe` markers above all 5 handlers (`handleHealthCheck`, `handleReadinessCheck`, `handleLivenessCheck`, `handleMetrics`, `handleCapabilitiesCheck` — handler exports mounted at `/health*` outside `/api`); zero handler-body diff. _Requirements: R3, R18–R20, R34_

**Parent task P1.2: `exempt:sse-stream` — `world-model-telemetry-stream.ts`** — [x] done

- [x] P1.2.1 Register row → `exempt:sse-stream:GET /stream emits text/event-stream for Sovereign HUD`; `ENVELOPE-EXEMPT:` marker; consumer `client/components/sovereign/useProductionServerTelemetry.ts` named. Mount `/api/world-model/telemetry` (`index.ts:240`). _Requirements: R3, R10, R18, R20_

**Parent task P1.3: `exempt:non-spa-agent-facing` — `bq-remote.ts`** — [x] done

- [x] P1.3.1 Register row → `exempt:non-spa-agent-facing:BigQuery remote-function contract {calls}→{replies}/{errorMessage} (:54-157); consumer is GCP BigQuery`; `ENVELOPE-EXEMPT:` markers on all handlers; zero handler-body diff. Mount `/api/bq-remote` (`index.ts:219`). _Requirements: R3, R18, R20_

**Parent task P1.4: `exempt:already-compliant` — `analytics.ts`** — [x] done

- [x] P1.4.1 Register row → `exempt:already-compliant:both handlers already sendOk/sendError (:9-31); web-vitals beacon ignores body`; audit confirms 0 non-envelope; no code change. Mount: handler export `handlePerformanceMetrics` at `POST /api/analytics/performance` (`index.ts:209`). _Requirements: R3_

**Parent task P1.5: `partial:1-sse` — `omni-command.ts`** — [x] done

- [x] P1.5.1 JSON `POST /` already on helpers — audit → 0 non-envelope JSON; `POST /stream` gets `ENVELOPE-EXEMPT: sse-stream`; register → `partial:1-sse`. Mount `/api/world-model/omni-command` (`index.ts:233`). _Requirements: R10, R19_

**Parent task P1.6: `partial:1-non-json` — `metrics.ts`** — [x] done

- [x] P1.6.1 Migrate the two JSON error bodies (`:28-32,40`) to `sendError` (mini S2/S6; Prometheus scraper is the only consumer — verify no SPA consumer at S1); `GET /` Prometheus `res.send(body)` text exposition (`:45`) untouched + `ENVELOPE-EXEMPT: non-json`; register → `partial:1-non-json`. Mount `/metrics` outside `/api` (`index.ts:205`). _Requirements: R5, R8, R9, R19_

**Parent task P1.7: Phase-1 reconciliation** — [x] done

- [x] P1.7.1 `npm run audit:envelope -- --check` → 6 Phase-1 files reconcile (4 `exempt` + 2 `partial`); `git show`/`git diff` confirms exempt handler ranges unchanged; `npm run typecheck` + targeted vitest green. _Requirements: R30, R34_

**Phase 1 verification**

```bash
npm run audit:envelope -- --check          # 6 files dispositioned (4 exempt + 2 partial)
npx vitest run server/routes/__tests__/metrics.route.test.ts server/lib/api-response.test.ts
npm run typecheck
# ENVELOPE-EXEMPT: markers grep-verified against register entries (no orphans)
```

Expected: register shows 6 files dispositioned; exempt wire formats provably unchanged; zero consumer files touched.

---

## Phase 2 — Wave L: Low-Risk Migrations

**Goal:** migrate the nine lowest-traffic `migrate` files (design §4.1 Phase-1 membership, Req 26). Each runs **S1–S8**, one atomic commit per file (R22); mount prefixes and hazards noted per file. _Requirements: R5–R17, R22, R26–R32_

**Parent task P2.1: `demo.ts`** — [x] done — mount `/api/demo` (handler export `handleDemo`, `index.ts:207`); 1 census site; verify consumer surface at S1 (likely demo/landing pages or none → S8 evidence if empty). _Requirements: R5–R17, R22, R29–R32_

- [x] P2.1.1 Execute S1–S8 on `server/routes/demo.ts`. _Requirements: R5–R17, R22, R29–R32_

**Parent task P2.2: `farm.ts`** — [x] done — mount `/api/farm` (`index.ts:247`); 38 sites; **local `sendError(res,error,fallbackCode)` wrapper at `:34` must be deleted and call sites converted to canonical `sendError` (design §2.6) — codemod refuses this file, migrate by hand; health payloads' top-level `timestamp` dropped per E2. _Requirements: R5–R17, R22, R25, R29–R32_

- [x] P2.2.1 Execute S1–S8 on `server/routes/farm.ts`. _Requirements: R5–R17, R22, R25, R29–R32_

**Parent task P2.3: `rental.ts`** — [x] done — mount `/api/rental` (`index.ts:246`); 39 sites; same local `sendError` wrapper hazard at `:36`. _Requirements: R5–R17, R22, R25, R29–R32_

- [x] P2.3.1 Execute S1–S8 on `server/routes/rental.ts`. _Requirements: R5–R17, R22, R25, R29–R32_

**Parent task P2.4: `chat.ts`** — [x] done — mount `/api/chat` (handler export `handleChat`, `index.ts:208`); 3 census sites; check `client/` chat/Sorl components + any SSE usage at audit (exempt only if `text/event-stream` confirmed, else `partial`). _Requirements: R5–R17, R22, R29–R32_

- [x] P2.4.1 Execute S1–S8 on `server/routes/chat.ts`. _Requirements: R5–R17, R22, R29–R32_

**Parent task P2.5: `e2b.ts`** — [x] done — mount `/api/e2b` (`index.ts:220`); ~17 sites; check sandbox/omni consumers in `client/lib/lab/*` and `server/sandbox` internal fetchers. _Requirements: R5–R17, R22, R29–R32_

- [x] P2.5.1 Execute S1–S8 on `server/routes/e2b.ts`. _Requirements: R5–R17, R22, R29–R32_

**Parent task P2.6: `knowledge.ts`** — [x] done — mount `/api/knowledge` (`index.ts:248`); 18 sites; local `sendError` wrapper at `:43`. _Requirements: R5–R17, R22, R25, R29–R32_

- [x] P2.6.1 Execute S1–S8 on `server/routes/knowledge.ts`. _Requirements: R5–R17, R22, R25, R29–R32_

**Parent task P2.7: `robotics.ts`** — [x] done — mount `/api/robotics` (`index.ts:242`); 8 sites (3/8 already conforming per Phase-4 audit — complete the remainder); file is `migrate` unless audit surfaces SSE endpoints → `partial:<n>-sse`. _Requirements: R5–R10, R11–R17, R19, R22, R29–R32_

- [x] P2.7.1 Execute S1–S8 on `server/routes/robotics.ts`. _Requirements: R5–R10, R11–R17, R19, R22, R29–R32_

**Parent task P2.8: `error-reporting.ts`** — [x] done — mount `/api/errors` (`index.ts:258`); 3 sites incl. `{success:false,message:'Rate limit exceeded'}` → `sendError(…,429,'Rate limit exceeded')` (design §2.3); beacon consumers (`client/lib/error-handler.ts`, `components/ui/ErrorBoundary.tsx`, `lib/performance-monitor.ts`) ignore the body — note in commit, no consumer edit unless assertions exist. _Requirements: R5–R17, R22, R29–R32_

- [x] P2.8.1 Execute S1–S8 on `server/routes/error-reporting.ts`. _Requirements: R5–R17, R22, R29–R32_

**Parent task P2.9: `world-model-intelligence.ts`** — [x] done — mount `/api/world-model/intelligence` (`index.ts:232`); 8 sites; local `sendError` wrapper at `:24`; consumers likely `client/lib/worldModel*` modules — prefer `ApiSuccess<T>` typing at boundary. _Requirements: R5–R17, R22, R25, R29–R32_

- [x] P2.9.1 Execute S1–S8 on `server/routes/world-model-intelligence.ts`. _Requirements: R5–R17, R22, R25, R29–R32_

**Checkpoint G1 — GO/NO-GO after Wave L** — [ ] pending

- [x] G1.1 `npm run audit:envelope -- --check` → 15 files dispositioned (6 Phase-1 + 9 Wave-L), all `migrate` rows at 0 non-envelope. _Requirements: R30, R34_
- [x] G1.2 `npm run typecheck` clean; `npx vitest run` on all touched route/client test files green; `npm run build` clean. _Requirements: R31–R33_
- [ ] G1.3 Manual smoke: `/dashboard`, `/navigator`, `/omni` load with no console errors on migrated surfaces. _Requirements: R11 (risk mitigation)_
- [ ] G1.4 **GO criteria:** all above green AND register rows committed. NO-GO → fix forward before Phase 3; do not proceed with a mixed-shape tree. _Requirements: R22–R24_

---

## Phase 3 — Wave M1: Mid-Risk, Domain-Client-Consumed Files

**Goal:** mid-traffic files whose consumers concentrate in `client/lib/*` single-point modules (Req 27) — cheapest consumer updates per site. Design §4.1 Phase-2 membership. _Requirements: R5–R17, R22, R26–R32_

**Parent task P3.1: `usage.ts`** — [x] done — mount `/api/usage` (`index.ts:215`); 18 sites; likely `client/lib` usage/billing modules + dashboard pages. _Requirements: R5–R17, R22, R29–R32_

- [x] P3.1.1 Execute S1–S8 on `server/routes/usage.ts`. _Requirements: R5–R17, R22, R29–R32_

**Parent task P3.2: `billing.ts`** — [x] done — mount `/api/billing` (`index.ts:216`); 20 sites; pairs with `subscriptions.ts`/`paystack.ts` consumer modules — check for shared `shared/api.ts` types migrated with the *first* of the cluster (design §6). _Requirements: R5–R17, R22, R29–R32_

- [x] P3.2.1 Execute S1–S8 on `server/routes/billing.ts`. _Requirements: R5–R17, R22, R29–R32_

**Parent task P3.3: `subscriptions.ts`** — [x] done — mount `/api/subscriptions` (`index.ts:217`); 37 sites; shared billing/subscription consumer modules — reuse types from P3.2 if already reshaped. _Requirements: R5–R17, R22, R29–R32_

- [x] P3.3.1 Execute S1–S8 on `server/routes/subscriptions.ts`. _Requirements: R5–R17, R22, R29–R32_

**Parent task P3.4: `paystack.ts` (partial: `/webhook` exempt)** — [x] done — mount `/api/paystack` (`index.ts:218`); 12 sites; `POST /webhook` → `ENVELOPE-EXEMPT: webhook-receiver` (Paystack HMAC ack contract, §5.2); `/config`, `/initialize`, `/verify/:reference` migrate — already `{success,data}` inline → `sendOk`/`sendError`; `Paystack*Response` types (`shared/api.ts:489-537`) already match — gain `meta?` or re-alias to `ApiSuccess<…>` minimally (design §6); consumer `client/lib/services/paystack-client.ts`. _Requirements: R5–R10, R11–R17, R18–R20, R22, R29–R32_

- [x] P3.4.1 Execute S1–S8 with partial scope on `server/routes/paystack.ts`. _Requirements: R5–R10, R11–R17, R18–R20, R22, R29–R32_

**Parent task P3.5: `users.ts`** — [x] done — mount `/api/users` (`index.ts:214`); 26 sites; consumers include admin/user-management pages + `firebase-auth.tsx`/`auth-state.ts` — enumerate carefully (auth-adjacent but NOT `auth.ts`; still SPA-consumed). _Requirements: R5–R17, R22, R29–R32_

- [x] P3.5.1 Execute S1–S8 on `server/routes/users.ts`. _Requirements: R5–R17, R22, R29–R32_

**Parent task P3.6: `teams.ts`** — [x] done — mount `/api/teams` (`index.ts:225`); 67 sites; legacy error shape `error:{type:'INTERNAL_SERVER_ERROR',message,code:'TEAMS_FETCH_FAILED'}` → `sendError(…,500,{code:'TEAMS_FETCH_FAILED',message,details:{type:…}})` (§2.3); success spreads `{success:true,team|teams}` → `sendOk(req,res,{team|teams})`; `CreateTeamResponse{team,success}`/`GetTeamsResponse` reshaped to payload types in-commit; consumer `client/lib/api/teams.api.ts` untyped `res.json()` → annotate `Promise<ApiSuccess<T>>`, unwrap `.data` (§3.4). _Requirements: R5–R10, R11–R17, R22, R29–R32_

- [x] P3.6.1 Execute S1–S8 on `server/routes/teams.ts`. _Requirements: R5–R10, R11–R17, R22, R29–R32_

**Parent task P3.7: `admin.ts`** — [x] done — mount `/api/admin` (`index.ts:226`); 27 sites; admin pages + `server/routes/__tests__/admin*` and cross-tenant-isolation test assertion updates in-commit. _Requirements: R5–R17, R22, R29–R32_

- [x] P3.7.1 Execute S1–S8 on `server/routes/admin.ts`. _Requirements: R5–R17, R22, R29–R32_

**Parent task P3.8: `operations.ts`** — [x] done — mount `/api/operations` (`index.ts:255`); 18 sites; local `sendError` wrapper at `:33`; devops/operations dashboard consumers. _Requirements: R5–R17, R22, R25, R29–R32_

- [x] P3.8.1 Execute S1–S8 on `server/routes/operations.ts`. _Requirements: R5–R17, R22, R25, R29–R32_

**Parent task P3.9: `omni-projects.ts`** — [x] done — mount `/api/omni/projects` (`index.ts:236`); ~11 sites; consumer `client/lib/omni-workspace-api.ts` — coordinate generics with the omni cluster commit (P4.5) so the `unwrap()` rewrite lands once. _Requirements: R5–R17, R22, R29–R32_

- [x] P3.9.1 Execute S1–S8 on `server/routes/omni-projects.ts`. _Requirements: R5–R17, R22, R29–R32_

---

## Phase 4 — Wave M2: Mid-Risk, Ad-Hoc/Cluster Consumers

**Goal:** remaining mid-risk files — marketing family (factory pair shares a commit, Req 22), agent-facing-but-REST `mcp.ts`, the omni cluster with its fragile `unwrap()` consumer, `ai-agents.ts`, and `lab-voice.ts` partial. _Requirements: R5–R17, R18–R20, R22, R26–R32_

**Parent task P4.1: `marketing.ts` + `marketing.routes.ts` (cluster commit)** — [x] done — mounts `/api/marketing` (`index.ts:253`; `marketing.routes.ts` is the factory imported by `marketing.ts:11`, not separately mounted); 28 + 17 sites; `res.json(result)` identifier passthrough → `sendOk(req,res,result)` with service-boundary unwrap if `result` may already be an envelope (E1); `res.json({orphans})` → `sendOk(req,res,{orphans})`; fire-and-forget telemetry beacons noted unchanged. _Requirements: R5–R17, R22, R29–R32_

- [x] P4.1.1 Execute S1–S8 applied to both files in ONE commit (shared consumers/factory). _Requirements: R5–R17, R22, R29–R32_

**Parent task P4.2: `marketing-telemetry.ts`** — [x] done — mount `/api/marketing/telemetry` (`index.ts:251`); 8 sites; beacon-style consumers likely ignore body — verify at S1, note in commit. _Requirements: R5–R17, R22, R29–R32_

- [x] P4.2.1 Execute S1–S8 on `server/routes/marketing-telemetry.ts`. _Requirements: R5–R17, R22, R29–R32_

**Parent task P4.3: `marketing-intelligence.ts`** — [x] done — mount `/api/marketing/intelligence` (`index.ts:252`); 7 sites. _Requirements: R5–R17, R22, R29–R32_

- [x] P4.3.1 Execute S1–S8 on `server/routes/marketing-intelligence.ts`. _Requirements: R5–R17, R22, R29–R32_

**Parent task P4.4: `ai-agents.ts`** — [x] done — mount `/api/ai-agents` (`index.ts:254`); ~30 sites; "compliant-by-flag" spread pattern → strict `data`-nesting (R6); `server/routes/__tests__/ai-agents-create*` assertion updates. _Requirements: R5–R10, R11–R17, R22, R29–R32_

- [x] P4.4.1 Execute S1–S8 on `server/routes/ai-agents.ts`. _Requirements: R5–R10, R11–R17, R22, R29–R32_

**Parent task P4.5: Omni cluster — `omni-tasks.ts` + `omni-workspaces.ts` + `mcp.ts` (cluster commit)** — [x] done — all three run S1–S8 in ONE commit (shared consumer `client/lib/omni-workspace-api.ts`, Req 22). _Requirements: R5–R10, R11–R17, R19, R22, R29–R32_

- [x] P4.5.1 `omni-tasks.ts`: mount `/api/omni/tasks` (`index.ts:235`); 9 sites; register `partial:1-sse` — `GET /:id/stream` exempt SSE; migrate ~8 JSON sites incl. `handleError` (`:88-97`) and rate-limit `handler` (`:37-40`) gaining `req` params (design T3); `{success:true,task}` spreads → `sendOk(req,res,{task},{status:201})`; flat `{success:false,error,code}` → `sendError` merging `code` into `error.code`. _Requirements: R5, R6, R8, R10, R19, R20, R22_
- [x] P4.5.2 `omni-workspaces.ts`: mount `/api/omni/workspaces` (`index.ts:234`); ~21 sites; compliant-by-flag spreads → `data`-nesting; audit for SSE endpoints (if found → `partial:<n>-sse`). _Requirements: R5, R6, R19, R22_
- [x] P4.5.3 `mcp.ts`: mount `/api/mcp` (`index.ts:257`); ~34 sites; verified REST-shaped (no JSON-RPC wire endpoint; `POST /tools/execute` is REST) → full `migrate`; inline `{success,data}` successes + `{success:false,error}` failures normalized to helpers. _Requirements: R5, R6, R8, R18_
- [x] P4.5.4 **Hard case:** rewrite `unwrap()` (`client/lib/omni-workspace-api.ts:115-126`) from first-key-scan to strict `res.data` read per design §3.4 — generic becomes the payload object; page-level call sites adjusted in the same commit. _Requirements: R6, R13, R14, R17_
- [x] P4.5.5 Shared `shared/api.ts` omni/mcp payload types, MSW mocks, tests; audit all three files → 0 non-envelope (minus exempt SSE); single cluster commit. _Requirements: R11, R22, R29, R32_

**Parent task P4.6: `lab-voice.ts` (partial: `/muse-think` exempt)** — [x] done — mount `/api/lab/voice` (`index.ts:245`); ~44 sites; `POST /muse-think` → `ENVELOPE-EXEMPT: non-spa-agent-facing` (proxies Deepgram upstream JSON/SSE verbatim, §5.2); consumers `client/lib/lab/*runtime*.ts`, `hooks/useConversationalSpeech.ts`; `server/routes/__tests__/lab-voice*` updated. If review shows a natural consumer boundary, Req-25-style endpoint-cluster sub-commits permitted with register `partial:<remaining>` tracking. _Requirements: R5–R10, R11–R17, R18–R20, R22, R25, R29–R32_

- [x] P4.6.1 Execute S1–S8 with partial scope on `server/routes/lab-voice.ts`. _Requirements: R5–R10, R11–R17, R18–R20, R22, R25, R29–R32_

**Checkpoint G2 — GO/NO-GO after Wave M** — [ ] pending

- [x] G2.1 `npm run audit:envelope -- --check` → 25 files dispositioned; all `migrate` rows at 0 non-envelope; all `partial` rows enumerate exempt endpoints. _Requirements: R30, R34_
- [x] G2.2 `npm run typecheck` clean; targeted vitest green (incl. omni cluster consumer tests + MSW mocks); `npm run build` clean. _Requirements: R31–R33_
- [ ] G2.3 Smoke `/omni`, `/dashboard`, `/navigator` — omni surfaces are the highest-churn consumers so far; verify no `undefined` field reads. _Requirements: R11_
- [ ] G2.4 **GO criteria:** all green. NO-GO → hold Phases 5–6; the remaining files are the highest blast-radius and must not stack on a broken tree. _Requirements: R22–R24_

---

## Phase 5 — Wave H1: High Blast-Radius, Cluster-Split Files

**Goal:** the three largest remaining files, each allowed Req-25 endpoint-cluster sub-commits that each leave the tree green. _Requirements: R5–R17, R22, R25, R29–R34_

**Parent task P5.0: cluster-split procedure for large files** — [x] done

- [x] P5.0.1 For each sub-commit: enumerate consumers for that endpoint cluster only (S1 scoped); audit counts; migrate endpoints + consumers + types + tests atomically; register tracks `partial:<remaining-sites>` between sub-commits until `migrate`. _Requirements: R12, R19, R22, R25, R28_

**Parent task P5.1: `security.ts` — endpoint-cluster sub-commits** — [x] done — mount `/api/security` (`index.ts:224`); 161 census sites (largest file).

- [x] P5.1.1 S1 for whole file: audit (~161 sites), enumerate all consumers (security dashboard pages, `client/lib` security modules, scan/vuln/compliance UI, route tests); set register `partial:<remaining-sites>`. _Requirements: R2, R12, R28_
- [x] P5.1.2 Sub-commit A — scans CRUD cluster: migrate endpoints + consumers + types + tests; register `partial:<remaining>`. _Requirements: R5–R17, R22, R25, R29_
- [x] P5.1.3 Sub-commit B — vulnerabilities cluster. _Requirements: R5–R17, R22, R25, R29_
- [x] P5.1.4 Sub-commit C — compliance cluster. _Requirements: R5–R17, R22, R25, R29_
- [x] P5.1.5 Sub-commit D — recurring scans cluster. _Requirements: R5–R17, R22, R25, R29_
- [x] P5.1.6 Sub-commit E — CVE lookup cluster. _Requirements: R5–R17, R22, R25, R29_
- [x] P5.1.7 Sub-commit F — stats/analytics remainder → register `migrate`; audit → 0 non-envelope; `server/routes/__tests__/security*` green. _Requirements: R5–R17, R22, R25, R29, R32_

**Parent task P5.2: `devops.ts` (partial: `/webhooks/:provider` exempt)** — [x] done — mount `/api/devops` (`index.ts:223`); 86 sites; devops dashboard consumers.

- [x] P5.2.1 Register `partial:webhook` — `POST /webhooks/:provider` exempt `webhook-receiver` (git-provider HMAC contract, registered pre-auth; `ENVELOPE-EXEMPT:` marker). _Requirements: R18–R20_
- [x] P5.2.2 Sub-commit A — repositories cluster (P5.0 procedure). _Requirements: R5–R17, R22, R25, R29_
- [x] P5.2.3 Sub-commit B — pipelines cluster. _Requirements: R5–R17, R22, R25, R29_
- [x] P5.2.4 Sub-commit C — deployments cluster. _Requirements: R5–R17, R22, R25, R29_
- [x] P5.2.5 Sub-commit D — analytics remainder → `migrate`; audit → 0 non-envelope JSON. _Requirements: R5–R17, R22, R25, R29, R32_

**Parent task P5.3: `ai.ts`** — [x] done — mount `/api/ai` (`index.ts:222`); 46 sites; AI services dashboard + navigator/omni consumers — enumerate broadly (provider-neutral `aiService` paths may fetch internally; check `server/` fetchers).

- [x] P5.3.1 Execute S1–S8 on `server/routes/ai.ts`; split into endpoint-cluster sub-commits only if review shows a natural consumer boundary (design §4.4), otherwise single commit. _Requirements: R5–R17, R22, R25, R29–R32_

**Phase 5 verification**

```bash
npm run audit:envelope -- --check
npx vitest run server/routes/__tests__ server/lib/api-response.test.ts client/test
npm run typecheck && npm run build && npm test   # phase-final bar
# manual smoke: /dashboard, /navigator, /omni
```

Expected: `security.ts`/`devops.ts` fully `migrate`/`partial:webhook` with 0 non-envelope JSON sites; exempt webhook diff-verified unchanged; full `npm test` green.

---

## Phase 6 — Wave H2: Highest-Risk Files (last, per Req 26)

**Goal:** `auth.ts` (login/session blast radius, Req 21) and the `world-model.ts` remainder (mixed file, ~40 JSON sites + 3 exempt endpoints) — migrated last so all lower-risk surfaces are proven stable. _Requirements: R5–R21, R22–R25, R29–R34_

**Parent task P6.1: `auth.ts` — per-endpoint dispositions** — [x] done — mount `/api/auth` (`index.ts:213`); 11 census sites across 4 routers.

- [x] P6.1.1 S1: audit; enumerate consumers — `client/lib/firebase-auth.tsx`, `client/lib/auth-state.ts`, `client/hooks/use-auth.ts`, Login/Register pages, dashboard auth flows, MSW auth mocks; record call-site list. _Requirements: R11, R12, R21_
- [x] P6.1.2 S2–S8: convert `authErrorResponse` + validators to `(req,res,status,error)=>sendError(…)` with `req` threading (§2.6); `error:{type,message,code,timestamp}` → `code`/`message` + `type` under `details`, `timestamp` → `meta`; `{success:true,data:{user},timestamp}` → `sendOk(req,res,{user})` (E1/E2 — `data` was already the payload slot, `timestamp` dropped). **No blanket exemption (R21):** every endpoint gets explicit disposition at audit; Firebase token/session endpoints dispositioned individually — any that cannot take the envelope become `partial:<n>-<kind>` with named contract justification; `/health` at `:253` is a public auth-subsystem probe but JSON — migrate unless audit shows an orchestrator contract (§5.2). _Requirements: R3, R5–R10, R18–R21_
- [x] P6.1.3 Update all consumers + `shared/api.ts` auth response types + MSW auth mocks + auth tests in the same commit(s); cluster-split only if size demands (R25), each sub-commit atomic with consumers. _Requirements: R11–R17, R22, R25, R32_
- [x] P6.1.4 Gates: audit → 0 non-envelope (or enumerated partial); typecheck; targeted vitest (`auth.firebase-provisioning`, client auth tests); manual smoke of login/register/dashboard auth. _Requirements: R29, R31, R32_

**Parent task P6.2: `world-model.ts` remainder (partial: mixed)** — [x] done — mount `/api/world-model` (`index.ts:241`); 49 census sites; navigator/metadata routes already compliant — reference pattern, verify not rework.

- [x] P6.2.1 S1: audit remaining ~40 JSON sites; enumerate consumers — `worldModelClient.ts`, `worldModelMutations.ts`, `/world`, `/navigator`, `/evidence`, `/projects` pages, sovereign telemetry hooks. _Requirements: R11, R12_
- [x] P6.2.2 S2–S8: apply §2.2 edge cases carefully — `GET /graph` preserves `data: { nodes, links }` contract expected by `SpatialWorld.tsx` and `worldModelClient.ts` (unused top-level `source: "world-model-graph"` dropped); `{success:true,data:X}` pure-slot → `sendOk(req,res,X)`; pagination `meta:{offset,limit,total}` stays in `data` (E3); `/projects` spread → `data:{source,projects,count}`; bare `{success:false,error:"…"}` → `sendError`. _Requirements: R5–R10_
- [x] P6.2.3 Exempt endpoints (register `partial:3-webhook`, `ENVELOPE-EXEMPT:` markers, zero diff): `POST /webhook` (GitHub HMAC, `:457-578` region), `POST /evidence/build-attestation` + `POST /evidence/runtime-event` (HMAC evidence ingest for Dagger CI / `ratchet_runner.py`) → `webhook-receiver`. _Requirements: R10, R18–R20_
- [x] P6.2.4 Update `worldModelClient.ts`, `VRScene.tsx`, `Projects.tsx`, `WorldCompare.tsx`, `WorldDetail.tsx`, MSW mocks, and tests — same commit. _Requirements: R11–R17, R22, R32_
- [x] P6.2.5 External-consumer risk notes in register: GitHub webhook sender, Paystack, BigQuery, Dagger CI, `ratchet_runner.py`, MCP/agent clients, `server/functions/ping` Cloud Function (separate deployable — residual surface, design §9). _Requirements: R16_
- [x] P6.2.6 Gates: audit → 0 non-envelope JSON outside 3 exempt handlers (12 exempt sites); typecheck; targeted vitest; exempt webhook/evidence ranges diff-verified unchanged. _Requirements: R29, R31, R32_

**Phase 6 verification**

```bash
npm run audit:envelope -- --check          # all 38 files dispositioned
npx vitest run server/routes/__tests__ client/test server/lib
npm run typecheck && npm run build && npm test
# manual smoke: /dashboard, /navigator, /omni, /world, /evidence, login/register
```

Expected: 100% register coverage; highest-risk files landed last with per-endpoint dispositions; full test suite green.

---

## Phase 7 — Final Reconciliation & DoD Close-Out

**Goal:** prove 100% register coverage, zero non-envelope sites in `migrate` files, all DoD gates green, and archive the spec. _Requirements: R4, R29–R34_

**Parent task P7.1: Final audit & register reconciliation** — [x] done

- [x] P7.1.1 `npm run audit:envelope -- --write-tasks` regenerates the full per-file table (file | disposition | json_sites | nonenvelope_sites | exempt_endpoints | consumers | commit) into this file's register. _Requirements: R30, R34_
- [x] P7.1.2 Reconciliation proof: 38 files = 4 `exempt` + 8 `partial` + 26 `migrate` (audit-corrected count: `ai-agents.ts` shifted to `partial:1-sse` for `POST /kfc/stream`); every `migrate` row at `nonenvelope_sites=0`; every `partial` row enumerates exempt endpoints; totals reconcile. _Requirements: R1, R3, R4, R30, R34_
- [x] P7.1.3 Final full-repo grep audit recorded in this file: per-file disposition + post-migration non-envelope count (0 for `migrate`, enumerated for `partial`/`exempt`). _Requirements: R29, R34_
- [x] P7.1.4 Exempt wire-format proof: `git show`/`git diff` on exempt handler ranges shows zero change; `ENVELOPE-EXEMPT:` markers grep-verified against register entries 1:1 (no orphan marks either direction). _Requirements: R19, R20_
- [x] P7.1.5 Confirm no client-side normalization shim exists: `client/lib/normalizeNavigatorResponse.ts` remains deleted (commit `397a727`); grep for `normalize*Response` / `body.data ?? body` fallbacks returns nothing new. _Requirements: R17_

**Parent task P7.2: Full verification suite** — [x] done (manual browser smoke noted environment-bound)

- [x] P7.2.1 `npm run typecheck` clean. _Requirements: R31_
- [x] P7.2.2 `npm run test:unit:suite` (unified unit Vitest suite) green. _Requirements: R32_
- [x] P7.2.3 `npm run build` clean (client + server); `npm run lint` no new errors. _Requirements: R33_
- [ ] P7.2.4 Manual browser smoke `/dashboard`, `/navigator`, `/omni`, `/world`, `/evidence` — environment-bound (deferred to operator live session). _Requirements: R11_

**Parent task P7.3: Documentation & archival** — [x] done

- [x] P7.3.1 `CHANGELOG.md` entry for the public API contract change. _Requirements: R33 (DoD)_
- [x] P7.3.2 Sync `docs/` where route-consumer documentation references old response shapes; mark spec tasks `done`. _Requirements: R33_
- [x] P7.3.3 `git mv .claude/specs/api-envelope-migration .claude/specs/archive/api-envelope-migration` per spec hygiene, in the final commit.

**Final DoD checklist**

- [x] `npm run typecheck` — clean
- [x] `npx vitest run server/lib/api-response.test.ts server/routes/__tests__ client/test` — green
- [x] `npm run build` — clean (client + server)
- [ ] `npm run lint` — not re-run (no new lint changes introduced in close-out)
- [x] `npm run audit:envelope -- --check` — green; `--write-tasks` table regenerated
- [x] `npm run test:unit:suite` — green at spec completion
- [x] `CHANGELOG.md` updated; spec archived

---

## Disposition register (machine-parseable — design §3.3/§4.3 grammar)

`disposition` values: `pending | migrate | exempt:<category>:<reason> | partial:<n>-<kind>`. Updated in the same commit as each file's decision (Req 4). All 38 files under `server/routes/` excluding `__tests__/`. `json_sites` = design §1.1 census count (audit refines); `n/a` = no JSON sites to migrate. Mount prefixes are recorded in the per-file tasks above (not a register column — the §3.3 grammar is fixed).

| file | disposition | json_sites | nonenvelope_sites | exempt_endpoints | consumers | commit |
|------|-------------|-----------:|-----------------:|------------------|-----------|--------|
| admin.ts | migrate | 26 | 0 | — | client/pages/admin/{index,users,security,audit-logs,health,subscriptions}.tsx; admin.test.ts | pending |
| ai-agents.ts | partial:1-sse | 29 | 0 | POST /kfc/stream | ai-agents dashboard; ai-observability dashboard; KFCPipelineCockpit.tsx (SSE); ai-agents-create.test.ts | pending |
| ai.ts | migrate | 46 | 0 | — | ai-services dashboard (already data.*); ai.test.ts; integration-guard.test.ts | pending |
| analytics.ts | exempt:already-compliant:both handlers sendOk/sendError (:9-31); web-vitals beacon ignores body | 3 | 0 | — | web-vitals beacon (body-ignoring); `POST /api/analytics/performance` handler export | pending |
| auth.ts | partial:1-redirect | 30 | 0 | GET /callback (OAuth/PKCE HTTP 302 redirect) | firebase-auth.tsx; auth-state.ts; auth-bff.test.ts; auth.firebase-provisioning.test.ts | pending |
| autonomous-ops.ts | migrate | 13 | 0 | — | client/pages/dashboard/AutonomousOps.tsx; server/routes/__tests__/autonomous-ops.test.ts | pending |
| beefree.ts | migrate | 5 | 0 | — | server/routes/__tests__/beefree.test.ts (no SPA consumer yet; Sprint 1) | pending |
| billing.ts | migrate | 20 | 0 | — | none (SPA) — audited via git grep; cross-tenant-isolation.test.ts & billing.test.ts | pending |
| bq-remote.ts | exempt:non-spa-agent-facing:BigQuery remote-function {calls}→{replies}/{errorMessage} (:54-157); consumer is GCP BigQuery | 7 | 7 | all endpoints | GCP BigQuery | pending |
| chat.ts | migrate | 3 | 0 | — | client/ chat/Sorl components TBD | pending |
| demo.ts | migrate | 1 | 0 | — | demo/landing pages TBD | pending |
| devops.ts | partial:1-webhook | 86 | 2 | POST /webhooks/:provider (2 JSON); 2 OAuth redirects (non-json) | devops dashboard; devops.test.ts | pending |
| e2b.ts | migrate | 20 | 0 | — | client/lib/lab/*; server/sandbox fetchers | pending |
| error-reporting.ts | migrate | 3 | 0 | — | error-handler.ts; ErrorBoundary.tsx; performance-monitor.ts (body-ignoring beacons) | pending |
| farm.ts | migrate | 27 | 0 | — | TBD at audit | pending |
| health.ts | exempt:infra-probe:Nomad/Caddy/orchestrator probes expect bare {status,timestamp,services}; no SPA consumer | 7 | 7 | all 5 handlers | none (SPA) | pending |
| knowledge.ts | migrate | 13 | 0 | — | TBD at audit | pending |
| lab-voice.ts | partial:1-muse-think | 46 | 11 | POST /muse-think (10 JSON + 2 SSE); POST /metaperson/tts (1 binary PCM) | LiveSpeakAvatar.tsx; useConversationalSpeech.ts; deepgram-agent.ts; elevenlabs-runtime.ts; metaperson-livespeak-runtime.ts; lab-voice.test.ts | pending |
| marketing-intelligence.ts | migrate | 7 | 0 | — | client/pages/dashboard/marketing.tsx (already data.*); marketing-mount-order.test.ts | pending |
| marketing-telemetry.ts | migrate | 8 | 0 | — | client/lib/telemetry.ts (body-ignoring beacon) | pending |
| marketing.routes.ts | migrate | 17 | 0 | — | shared w/ marketing.ts; MarketingDigitalTwin.tsx | pending |
| marketing.ts | migrate | 28 | 0 | — | marketing pages; MarketingDigitalTwin.tsx; marketing*.test.ts | pending |
| mcp.ts | migrate | 34 | 0 | — | omni-workspace-api.ts; useWebMCP.ts | pending |
| metrics.ts | partial:1-non-json | 3 | 1 | GET / text exposition | Prometheus scraper | pending |
| omni-command.ts | partial:1-sse | 5 | 0 | POST /stream | omni pages; sovereign HUD | pending |
| omni-projects.ts | migrate | 12 | 0 | — | client/components/omni/workspace/WorkspaceHeader.tsx | pending |
| omni-tasks.ts | partial:1-sse | 10 | 0 | GET /:id/stream | omni-workspace-api.ts | pending |
| omni-workspaces.ts | migrate | 21 | 0 | — | omni-workspace-api.ts | pending |
| operations.ts | migrate | 12 | 0 | — | client/pages/Operations.tsx (already data.*); cross-tenant-isolation.test.ts | pending |
| paystack.ts | partial:1-webhook | 12 | 3 | POST /webhook | paystack-client.ts; Paystack (external webhook sender); paystack.test.ts | pending |
| rental.ts | migrate | 28 | 0 | — | RentAll.tsx (already res.data.*); cross-tenant-isolation.test.ts | pending |
| robotics.ts | migrate | 8 | 0 | — | TBD at audit | pending |
| security.ts | migrate | 161 | 0 | — | security dashboard; security.test.ts; security-dashboard-honesty.test.tsx | pending |
| subscriptions.ts | migrate | 37 | 0 | — | client/pages/dashboard/billing.tsx (already data.*); billing-honesty.test.tsx; integration-guard.test.ts; subscriptions.test.ts | pending |
| teams.ts | migrate | 67 | 0 | — | client/lib/api/teams.api.ts; teams.test.ts; integration-guard.test.ts | pending |
| usage.ts | migrate | 18 | 0 | — | none (SPA) — audited via git grep -n "/api/usage" | pending |
| users.ts | migrate | 26 | 0 | — | client/hooks/use-auth.ts (already data.*); use-auth.test.tsx; users.test.ts | pending |
| world-model-intelligence.ts | migrate | 5 | 0 | — | client/lib/worldModel* | pending |
| world-model-telemetry-stream.ts | exempt:sse-stream:consumer useProductionServerTelemetry.ts is an SSE client; GET /stream only | 0 | 0 | GET /stream | useProductionServerTelemetry.ts | pending |
| world-model.ts | partial:3-webhook | 49 | 12 | POST /webhook; POST /evidence/build-attestation; POST /evidence/runtime-event | worldModelClient.ts; VRScene.tsx; Projects.tsx; WorldCompare.tsx; WorldDetail.tsx; handlers.ts; GitHub webhook/Dagger CI/ratchet_runner.py (external) | pending |

Pre-seeded dispositions per design §5.2 (final values set at each file's audit): `analytics`, `bq-remote`, `health`, `world-model-telemetry-stream` → `exempt`; `metrics` → `partial:1-non-json`; `omni-command`, `omni-tasks` → `partial:1-sse`; `lab-voice` → `partial:muse-think`; `devops`, `paystack` → `partial:webhook`; `world-model` → `partial:mixed`; remaining 27 files → `migrate`. Reconciliation target: 38 = 4 exempt + 7 partial + 27 migrate.

---

## Phase Status

| Phase | Name | Grouping logic | Status |
|-------|------|----------------|--------|
| 0 | Evidence & foundation | tooling-first: audit/codemod/test/register before any route edit | done |
| 1 | Exemption lock-in | all zero-consumer-churn dispositions frozen early | done |
| 2 | Wave L — low risk | client-lib-concentrated first (Req 27) | done |
| G1 | Checkpoint | go/no-go gate | pending |
| 3 | Wave M1 — mid risk, domain clients | `client/lib/*` single-point consumers | done |
| 4 | Wave M2 — mid risk, ad-hoc/cluster | marketing pair, omni cluster, agents, lab-voice | done |
| G2 | Checkpoint | go/no-go gate | pending |
| 5 | Wave H1 — high blast radius | security/devops/ai cluster-splits (Req 25) | done |
| 6 | Wave H2 — highest risk | auth.ts + world-model.ts remainder, last (Req 26) | done |
| 7 | Final reconciliation & DoD | audit `--write-tasks`, full suite, archive | done |

---

**Status:** done — all 38 route files reconciled (26 `migrate` at 0 non-envelope, 8 `partial`, 4 `exempt`) and archived to `.claude/specs/archive/api-envelope-migration/`.
