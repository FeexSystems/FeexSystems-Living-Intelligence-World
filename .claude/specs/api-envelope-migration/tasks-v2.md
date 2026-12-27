# API Envelope Migration — Tasks (v2)

**Spec:** api-envelope-migration  
**Status:** draft  
**Updated:** 2026-12-27  
**Owner:** Backend / API Platform  
**Source of truth:** `.claude/specs/api-envelope-migration/design.md` (approved merged design); `.claude/specs/api-envelope-migration/requirements.md` (Reqs 1–34)

> **Variant note.** This is a competing decomposition (`tasks-v2.md`), not
> `tasks.md`. Where a flat per-file ordering would interleave tooling, file
> migrations, and register bookkeeping, this variant is organized as:
> **audit-first evidence** (Phase 0 produces the full disposition register
> *before* any route file is touched) → **exemption lock-in** (Phase 1 lands
> every `exempt`/`already-compliant`/marker-only disposition with zero
> consumer churn) → **consumer-surface waves inside ascending risk tiers**
> (Phases 2–6; within each tier, files whose consumers concentrate in
> `client/lib/*` domain modules go before ad-hoc page/component consumers,
> per Req 27) → **explicit GO/NO-GO checkpoints** between risk tiers
> (G1, G2) and a **final reconciliation gate** (Phase 7). Every file still
> migrates atomically per design §3.7; the register, commit protocol, and
> verification gates are unchanged — only the sequencing and grouping
> differ.

---

## How to use this document

- Authoritative task list during implementation; parent tasks roll up.
- Execute one task at a time (default mode); update this file as tasks complete.
- `_Requirements:` tags cite requirement IDs from `requirements.md`
  (`R1`–`R34`). Ranges are inclusive.
- **Definition of Done** per `docs/DEFINITION-OF-DONE.md`: `npm run
  typecheck` clean; targeted `npx vitest run <files>` green; `npm run build`
  clean for `client/`/`server/` changes; `npm run lint` no new errors;
  `CHANGELOG.md` + spec docs synced.

### Requirement legend

| Tag | Covers |
| --- | --- |
| R1–R4 | Disposition register: coverage, audit counts, exemption categories, same-commit updates |
| R5–R10 | Server envelope conformance: `sendOk`/`sendError`, `data`-nesting, payload wrap, `sendError` errors, preserved non-JSON, partial-file endpoint scoping |
| R11–R17 | Consumer updates: same-commit coverage, enumeration, field-access rewrites, `ApiFailure` handling, no-consumer evidence, non-`client/` consumers, no shims |
| R18–R21 | Exemptions: categories, `partial` dispositions, named-consumer justification, `auth.ts` no-blanket-exemption |
| R22–R25 | Commit strategy: per-file atomic commits, no big-bang, no dual-shape, cluster-split allowance |
| R26–R28 | Ordering: ascending risk, client-lib-first preference, explicit checklist |
| R29–R34 | Verification: per-file grep/audit, register reconciliation, typecheck, targeted tests, build/lint, final audit |

### Standard per-file commit protocol (S1–S8)

Every `migrate`/`partial` route file executes this protocol (design §3.7);
subtasks reference it as "S1–S8". Union req tags per file: `R5–R17,
R22, R29–R32` (+ `R18–R20` for partials, `R25` for cluster-splits).

- **S1** Audit counts + consumer greps (§3.1); register row → `in-progress`. `R2,R12,R28`
- **S2** Edit route file(s): `sendOk`/`sendError` + import; §2.2/§2.3 edge rules E1–E4; exempt endpoints untouched + `// ENVELOPE-EXEMPT:` markers. `R5–R10,R19,R20`
- **S3** Edit every enumerated consumer per §3.4/§3.5 (`ApiSuccess<T>`/`ApiEnvelope<T>` typing). `R11–R16`
- **S4** Reshape domain `*Response` types in `shared/api.ts` same commit; escalate beyond-field-access reshapes *before* editing. `R6,R13`
- **S5** Update MSW mocks + route/client test assertions (`body.team`→`body.data.team`, `body.error.type`→`body.error.code`+`details.type`). `R32`
- **S6** Gates: `audit:envelope --file` → 0 non-envelope; `typecheck`; targeted `vitest`. `R29–R32`
- **S7** One atomic commit: server + consumers + types + tests + register row + audit output. `R17,R22–R24`
- **S8** No SPA consumer → commit states "no client consumers found — audit evidence: <grep + result>". `R15`

---

## Phase 0 — Evidence & Foundation (tooling-first)

**Goal:** the audit harness, optional codemod, conformance test, register,
and last-mile emitters exist *before* the first route file is touched —
so every subsequent commit is evidence-backed rather than grep-by-hand.

**Parent task P0.1: Audit harness + scanner module** — [ ] pending

- [ ] P0.1.1 Create `scripts/audit-api-envelope.mjs` (Node ESM, TS-compiler API, zero new deps) implementing the §3.3 classifier (`helper | inline-envelope | bare-json | bare-send | stream | non-json`), `--file`, `--check`, `--write-tasks`, and `--consumers` modes. `_Requirements: R1, R2, R29, R30, R34`
- [ ] P0.1.2 Extract the shared scanner module consumed by both the script and `envelope-conformance.test.ts` (design §3.3). `_Requirements: R29`
- [ ] P0.1.3 Add `"audit:envelope"` to `package.json` scripts (config-level addition only). `_Requirements: R29`

**Parent task P0.2: Optional codemod** — [ ] pending

- [ ] P0.2.1 Create `scripts/api-envelope-codemod.mjs` per design §3.2: dry-run default, `--write`, `--report`, `--consumers`; transforms T1–T5; refusal list enforced (local `sendError`/`sendOk` wrappers in `knowledge.ts:43`, `operations.ts:33`, `farm.ts:34`, `rental.ts:36`, `world-model-intelligence.ts:24`; SSE-heavy files; consumer files never edited). `_Requirements: R22–R25` (accelerator only — never required)
- [ ] P0.2.2 Smoke-test codemod dry-run on `server/routes/omni-tasks.ts` and one local-wrapper file (`knowledge.ts`) to confirm refusal markers. `_Requirements: R5–R9`

**Parent task P0.3: Conformance regression test** — [ ] pending

- [ ] P0.3.1 Create `server/routes/__tests__/envelope-conformance.test.ts` importing the scanner module; assert zero `bare-json`/`bare-send`/ `inline-envelope` sites for every register row dispositioned `migrate`. `_Requirements: R29, R32`

**Parent task P0.4: Phase-0 foundation emitters** — [ ] pending

- [ ] P0.4.1 `server/lib/middleware/request-context.ts`: set `req.id = requestId` alongside `res.locals.requestId` so `meta.requestId` populates (`api-response.ts:18` already reads it); add/adjust unit test asserting `meta.requestId` through `requestContext`. `_Requirements: R5`
- [ ] P0.4.2 `server/lib/middleware/error.middleware.ts`: convert `errorHandler` (`:238`) and `notFoundHandler` (`:255`) to `sendError`; preserve `type` under `details`, move `timestamp`/`requestId` to `meta`. `_Requirements: R8`
- [ ] P0.4.3 `server/index.ts`: `/api` 404 catch-all (`:289`) → `sendError(…,404,{code:'API_ENDPOINT_NOT_FOUND',…})`; `/api/ping` → `sendOk` with payload `timestamp` kept inside `data` (record E2/E3 decision in commit). `_Requirements: R5, R7, R8`
- [ ] P0.4.4 `server/lib/logging/sentry.ts` fallback handler → `sendError` equivalent. `_Requirements: R8`
- [ ] P0.4.5 Record residual non-canonical emitters (auth/rate-limit/ tenant/subscription middleware bodies) as explicitly out-of-scope per design §4.2 — no code change. `_Requirements: R9`

**Parent task P0.5: Seed the disposition register** — [ ] pending

- [ ] P0.5.1 Materialize Appendix A below into this file's register table (all 38 `server/routes/*.ts` files, excluding `__tests__/`), seeded with design §5.2 dispositions and census site counts; `json_sites` refined by `audit:envelope` output, `nonenvelope_sites`/`commit` start `pending`. `_Requirements: R1–R4, R26–R28`
- [ ] P0.5.2 Record the explicit migration checklist ordering (Phases 2–6 below) so progress is visible at every gate. `_Requirements: R26–R28`

**Phase 0 verification:** `npm run audit:envelope -- --check` reports all
38 files dispositioned; `npm run typecheck` clean; `npx vitest run
server/lib/api-response.test.ts server/routes/__tests__/envelope-conformance.test.ts`
green; foundation emitters land as their own commit(s) before any route
file (design R10 mitigation).

---

## Phase 1 — Exemption & Compliance Lock-In (zero consumer churn)

**Goal:** every `exempt`/`already-compliant`/marker-only disposition is
landed and diff-verified *before* migration waves begin — exempt wire
formats are frozen early so later commits can't accidentally convert them
(design R8 mitigation). Only `metrics.ts` has code changes here (two JSON
error bodies).

**Parent task P1.1: `exempt:infra-probe` — `health.ts`** — [ ] pending

- [ ] P1.1.1 Register row → `exempt:infra-probe:Nomad/Caddy/orchestrator probes expect bare {status,timestamp,services}; no SPA consumer`; `// ENVELOPE-EXEMPT: infra-probe` markers above all 5 handlers; zero handler-body diff. `_Requirements: R3, R18–R20, R34`

**Parent task P1.2: `exempt:sse-stream` — `world-model-telemetry-stream.ts`** — [ ] pending

- [ ] P1.2.1 Register row → `exempt:sse-stream:GET /stream emits text/event-stream for Sovereign HUD (useProductionServerTelemetry.ts)`; `ENVELOPE-EXEMPT:` marker. `_Requirements: R3, R10, R18, R20`

**Parent task P1.3: `exempt:non-spa-agent-facing` — `bq-remote.ts`** — [ ] pending

- [ ] P1.3.1 Register row → `exempt:non-spa-agent-facing:BigQuery remote-function contract {calls}→{replies}/{errorMessage} (:54-157); consumer is GCP BigQuery`; `ENVELOPE-EXEMPT:` markers. `_Requirements: R3, R18, R20`

**Parent task P1.4: `exempt:already-compliant` — `analytics.ts`** — [ ] pending

- [ ] P1.4.1 Register row → `exempt:already-compliant:both handlers already sendOk/sendError (:9-31)`; audit confirms 0 non-envelope; web-vitals beacon ignores body — noted. `_Requirements: R3`

**Parent task P1.5: `partial:1-sse` — `omni-command.ts`** — [ ] pending

- [ ] P1.5.1 JSON `POST /` already on helpers — audit → 0 non-envelope; `POST /stream` gets `ENVELOPE-EXEMPT: sse-stream`; register → `partial:1-sse`. `_Requirements: R10, R19`

**Parent task P1.6: `partial:1-non-json` — `metrics.ts`** — [ ] pending

- [ ] P1.6.1 Migrate two JSON error bodies (`:28-32,40`) to `sendError` (mini S2/S6; no SPA consumers); `GET /` Prometheus `res.send(body)` untouched + `ENVELOPE-EXEMPT: non-json`; register → `partial:1-non-json`. `_Requirements: R5, R8, R9, R19`

**Parent task P1.7: Phase-1 reconciliation** — [ ] pending

- [ ] P1.7.1 `npm run audit:envelope -- --check` → 6 Phase-1 files reconcile (4 exempt + 2 partial); `git show` confirms exempt handler ranges unchanged; typecheck + targeted vitest green. `_Requirements: R30, R34`

**Phase 1 verification:** register shows 6 files dispositioned
(4 `exempt`, 2 `partial`); `ENVELOPE-EXEMPT:` markers grep-verified;
`metrics.ts` JSON errors emit canonical `ApiFailure`; zero consumer files
touched.

---

## Phase 2 — Wave L: Low-Risk Migrations (client-lib-concentrated first)

**Goal:** migrate the nine lowest-traffic `migrate` files (design §4.1
Phase-1 membership, Req 26). Consumer-surface ordering per Req 27: files
consumed through `client/lib/*` domain modules commit before ad-hoc page
consumers where the audit shows a difference.

Each file below runs **S1–S8** in order, one atomic commit per file
(R22). Per-file notes give mount prefix, known consumer hints, and
file-specific hazards.

**Parent task P2.1: `demo.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R29–R32`

- [ ] P2.1.1–P2.1.8 S1–S8. Mount `/api/demo` (handler export, `index.ts:207`); 1 census site; verify consumer surface at S1 (likely demo/landing pages or none → S8 evidence if empty).

**Parent task P2.2: `chat.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R29–R32`

- [ ] P2.2.1–P2.2.8 S1–S8. Mount `/api/chat` (`index.ts:208`); 3 census sites; check `client/` chat/Sorl components + any SSE usage (exempt only if `text/event-stream` confirmed at audit, else `partial`).

**Parent task P2.3: `error-reporting.ts`** — [ ] pending — `_Requirements: R5–R17, R18, R22, R29–R32`

- [ ] P2.3.1–P2.3.8 S1–S8. Mount `/api/errors` (`index.ts:260`); 3 sites incl. `{success:false,message:'Rate limit exceeded'}` → `sendError(…,429,…)`; beacon consumers (`error-handler.ts`, `ErrorBoundary.tsx`, `performance-monitor.ts`) ignore body — note in commit, no consumer edit needed unless assertions exist.

**Parent task P2.4: `farm.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R25, R29–R32`

- [ ] P2.4.1–P2.4.8 S1–S8. Mount `/api/farm`; 38 sites; **local `sendError(res,error,fallbackCode)` wrapper at `:34` must be deleted and call sites converted to canonical `sendError(req,res,status,error)` (design §2.6) — codemod refuses this file, migrate by hand; health payloads' top-level `timestamp` dropped per E2.

**Parent task P2.5: `rental.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R25, R29–R32`

- [ ] P2.5.1–P2.5.8 S1–S8. Mount `/api/rental`; 39 sites; same local `sendError` wrapper hazard at `:36`.

**Parent task P2.6: `e2b.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R29–R32`

- [ ] P2.6.1–P2.6.8 S1–S8. Mount `/api/e2b`; ~17 sites; check sandbox/omni consumers in `client/lib/lab/*` and `server/sandbox` internal fetchers.

**Parent task P2.7: `knowledge.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R25, R29–R32`

- [ ] P2.7.1–P2.7.8 S1–S8. Mount `/api/knowledge`; 18 sites; local `sendError` wrapper at `:43`.

**Parent task P2.8: `robotics.ts`** — [ ] pending — `_Requirements: R5–R10, R11–R17, R19, R22, R29–R32`

- [ ] P2.8.1–P2.8.8 S1–S8. Mount `/api/robotics`; 8 sites, partial file (3/8 non-compliant per Phase-4 audit) — per-endpoint bookkeeping; if SSE endpoints surface at audit → `partial:<n>-sse`, else `migrate`.

**Parent task P2.9: `world-model-intelligence.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R25, R29–R32`

- [ ] P2.9.1–P2.9.8 S1–S8. Mount `/api/world-model/intelligence` (`index.ts:232`); 8 sites; local `sendError` wrapper at `:24`; consumers likely `client/lib/worldModel*` modules — prefer `ApiSuccess<T>` typing at boundary.

**Checkpoint G1 — GO/NO-GO after Wave L** — [ ] pending

- [ ] G1.1 `npm run audit:envelope -- --check` → 15 files dispositioned (6 Phase-1 + 9 Wave-L), all `migrate` rows at 0 non-envelope. `_Requirements: R30, R34`
- [ ] G1.2 `npm run typecheck` clean; `npx vitest run` on all touched route/client test files green; `npm run build` clean. `_Requirements: R31–R33`
- [ ] G1.3 Manual smoke: `/dashboard`, `/navigator`, `/omni` load with no console errors on migrated surfaces. `_Requirements: R11` (risk mitigation)
- [ ] G1.4 **GO criteria:** all above green AND register rows committed. NO-GO → fix forward before Phase 3; do not proceed with mixed-shape tree.

---

## Phase 3 — Wave M1: Mid-Risk, Domain-Client-Consumed Files

**Goal:** mid-traffic files whose consumers concentrate in `client/lib/*`
single-point modules (Req 27) — cheapest consumer updates per site.
Design §4.1 Phase-2 membership, same files.

**Parent task P3.1: `usage.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R29–R32`

- [ ] P3.1.1–P3.1.8 S1–S8. Mount `/api/usage`; 18 sites; likely `client/lib` usage/billing modules + dashboard pages.

**Parent task P3.2: `billing.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R29–R32`

- [ ] P3.2.1–P3.2.8 S1–S8. Mount `/api/billing`; 20 sites; pairs with `subscriptions.ts`/`paystack.ts` consumer modules — check for shared `shared/api.ts` types migrated with the *first* of the cluster (design §6).

**Parent task P3.3: `subscriptions.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R29–R32`

- [ ] P3.3.1–P3.3.8 S1–S8. Mount `/api/subscriptions`; 37 sites; shared billing/subscription consumer modules — reuse types from P3.2 if already reshaped.

**Parent task P3.4: `paystack.ts` (partial: `/webhook` exempt)** — [ ] pending — `_Requirements: R5–R10, R11–R17, R18–R20, R22, R29–R32`

- [ ] P3.4.1–P3.4.8 S1–S8 with partial scope. Mount `/api/paystack`; 12 sites. `POST /webhook` → `ENVELOPE-EXEMPT: webhook-receiver` (Paystack HMAC ack contract, §5.2). `/config`, `/initialize`, `/verify/:reference` migrate — already `{success,data}` inline → `sendOk`/`sendError`; `Paystack*Response` types (`shared/api.ts:489-537`) already match — re-alias/gain `meta?` minimally (design §6).

**Parent task P3.5: `users.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R29–R32`

- [ ] P3.5.1–P3.5.8 S1–S8. Mount `/api/users`; 26 sites; consumers include admin/user-management pages + `firebase-auth.tsx`/`auth-state.ts` — enumerate carefully (auth-adjacent but NOT `auth.ts`; still SPA-consumed).

**Parent task P3.6: `teams.ts`** — [ ] pending — `_Requirements: R5–R10, R11–R17, R22, R29–R32`

- [ ] P3.6.1–P3.6.8 S1–S8. Mount `/api/teams`; 67 sites; legacy error shape `error:{type:'INTERNAL_SERVER_ERROR',message,code:'TEAMS_FETCH_FAILED'}` → `sendError` with `type` under `details` (§2.3); consumer `client/lib/api/teams.api.ts` untyped `res.json()` → annotate `Promise<ApiSuccess<T>>`, unwrap `.data` (§3.4); `CreateTeamResponse`/ `GetTeamsResponse` reshapes in same commit.

**Parent task P3.7: `operations.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R25, R29–R32`

- [ ] P3.7.1–P3.7.8 S1–S8. Mount `/api/operations`; 18 sites; local `sendError` wrapper at `:33`; devops/operations dashboard consumers.

**Parent task P3.8: `admin.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R29–R32`

- [ ] P3.8.1–P3.8.8 S1–S8. Mount `/api/admin`; 27 sites; admin pages + `server/routes/__tests__/admin*.test.ts` assertion updates.

**Parent task P3.9: `omni-projects.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R29–R32`

- [ ] P3.9.1–P3.9.8 S1–S8. Mount `/api/omni/projects`; ~11 sites; consumer `client/lib/omni-workspace-api.ts` — coordinate generics with the omni cluster commit (P4.5) so `unwrap()` rewrite lands once.

---

## Phase 4 — Wave M2: Mid-Risk, Ad-Hoc/Cluster Consumers

**Goal:** remaining mid-risk files — marketing family (factory pair shares
a commit, Req 22), agent-facing-but-REST `mcp.ts`, the omni cluster with
its fragile `unwrap()` consumer, `ai-agents.ts`, and `lab-voice.ts`
partial.

**Parent task P4.1: `marketing.ts` + `marketing.routes.ts` (cluster commit)** — [ ] pending — `_Requirements: R5–R17, R22, R29–R32`

- [ ] P4.1.1–P4.1.8 S1–S8 applied to both files in ONE commit (shared consumers/factory). Mounts `/api/marketing`; 28 + 17 sites; `res.json(result)` identifier passthrough → `sendOk(req,res,result)` with service-boundary unwrap if `result` may already be an envelope (§2.2); `res.json({orphans})` → `sendOk(req,res,{orphans})`.

**Parent task P4.2: `marketing-telemetry.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R29–R32`

- [ ] P4.2.1–P4.2.8 S1–S8. Mount `/api/marketing/telemetry`; 8 sites; beacon-style consumers likely ignore body — verify at S1, note in commit.

**Parent task P4.3: `marketing-intelligence.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R29–R32`

- [ ] P4.3.1–P4.3.8 S1–S8. Mount `/api/marketing/intelligence`; 7 sites.

**Parent task P4.4: `ai-agents.ts`** — [ ] pending — `_Requirements: R5–R10, R11–R17, R22, R29–R32`

- [ ] P4.4.1–P4.4.8 S1–S8. Mount `/api/ai-agents`; ~30 sites; "compliant-by-flag" spread pattern → strict `data`-nesting (R6); `server/routes/__tests__/ai-agents-create*` assertion updates.

**Parent task P4.5: Omni cluster — `omni-tasks.ts` + `omni-workspaces.ts` + `mcp.ts` (cluster commit)** — [ ] pending — `_Requirements: R5–R10, R11–R17, R19, R22, R29–R32`

- [ ] P4.5.1–P4.5.8 S1–S8 applied to all three files in ONE commit — they share consumer `client/lib/omni-workspace-api.ts` (Req 22 cluster rule).
  - `omni-tasks.ts`: mount `/api/omni/tasks`; 9 sites; `partial:1-sse`
    (`GET /:id/stream` exempt); rewrite `handleError` (`:88-97`) and
    rate-limit `handler` (`:37-40`) to take `req` and delegate to
    `sendError`; flat `{success:false,error:err.message,code:err.code}`
    → merged `error.code` (§2.3).
  - `omni-workspaces.ts`: mount `/api/omni/workspaces`; 21 sites;
    compliant-by-flag spreads → `data`-nesting; audit for SSE endpoints
    (if found → `partial:<n>-sse`).
  - `mcp.ts`: mount `/api/mcp`; 34 sites; verified REST-shaped (no
    JSON-RPC wire endpoint) → full `migrate`; inline `{success,data}` →
    helpers.
  - **Hard case:** rewrite `unwrap()` (`omni-workspace-api.ts:115-126`) to
    strict `res.data` read per §3.4 — generic becomes the payload object;
    page-level call sites adjusted in same commit.

**Parent task P4.6: `lab-voice.ts` (partial: `/muse-think` exempt)** — [ ] pending — `_Requirements: R5–R10, R11–R17, R18–R20, R22, R29–R32`

- [ ] P4.6.1–P4.6.8 S1–S8 with partial scope. Mount `/api/lab/voice`; ~44 sites (largest partial-file risk after security/devops — if review shows a natural consumer boundary, Req-25-style endpoint-cluster sub-commits permitted with register `partial:<remaining>` tracking). `POST /muse-think` → `ENVELOPE-EXEMPT: non-spa-agent-facing` (Deepgram proxy verbatim, §5.2); consumers `client/lib/lab/*runtime*.ts`, `useConversationalSpeech.ts`.

**Checkpoint G2 — GO/NO-GO after Wave M** — [ ] pending

- [ ] G2.1 `npm run audit:envelope -- --check` → 25 files dispositioned; all `migrate` rows at 0 non-envelope; all `partial` rows enumerate exempt endpoints. `_Requirements: R30, R34`
- [ ] G2.2 `npm run typecheck` clean; targeted vitest green (incl. omni cluster consumer tests + MSW mocks); `npm run build` clean. `_Requirements: R31–R33`
- [ ] G2.3 Smoke `/omni`, `/dashboard`, `/navigator` — omni surfaces are the highest-churn consumers so far; verify no `undefined` field reads. `_Requirements: R11`
- [ ] G2.4 **GO criteria:** all green. NO-GO → hold Phases 5–6; the remaining files are the highest blast-radius and must not stack on a broken tree.

---

## Phase 5 — Wave H1: High Blast-Radius, Cluster-Split Files

**Goal:** the three largest remaining files, each allowed Req-25
endpoint-cluster sub-commits that each leave the tree green.

**Parent task P5.1: `security.ts` — endpoint-cluster sub-commits** — [ ] pending — `_Requirements: R5–R17, R22, R25, R29–R32`

- [ ] P5.1.1 S1 for whole file: audit (~161 sites), enumerate all consumers (security dashboard pages, `client/lib` security modules, scan/vuln/ compliance UI, route tests); set register `partial:<remaining-sites>`. `_Requirements: R2, R12, R28`
- [ ] P5.1.2–P5.1.7 Sub-commit per endpoint cluster (scans CRUD / vulnerabilities / compliance / recurring scans / CVE lookup / stats-analytics — final split fixed at S1 audit): each sub-commit runs S2–S8 for its endpoints + their consumers atomically; register tracks remaining sites between sub-commits. `_Requirements: R22, R25`
- [ ] P5.1.8 Final sub-commit verification: audit → 0 non-envelope; register → `migrate`. `_Requirements: R29, R30`

**Parent task P5.2: `devops.ts` (partial: `/webhooks/:provider` exempt)** — [ ] pending — `_Requirements: R5–R10, R11–R17, R18–R20, R22, R25, R29–R32`

- [ ] P5.2.1–P5.2.8 S1–S8 with partial scope + optional cluster split (repositories / pipelines / deployments / analytics per design §4.4). Mount `/api/devops`; 86 sites. `POST /webhooks/:provider` → `ENVELOPE-EXEMPT: webhook-receiver` (git-provider HMAC, registered pre-auth); devops dashboard consumers.

**Parent task P5.3: `ai.ts`** — [ ] pending — `_Requirements: R5–R17, R22, R29–R32`

- [ ] P5.3.1–P5.3.8 S1–S8. Mount `/api/ai`; 46 sites; AI services dashboard
  - navigator/omni consumers — enumerate broadly (provider-neutral
  `aiService` paths may fetch internally; check `server/` fetchers).
  Single commit unless audit reveals a consumer boundary justifying split
  (design §4.4).

---

## Phase 6 — Wave H2: Highest-Risk Files (last, per Req 26)

**Goal:** `auth.ts` (login/session blast radius, Req 21) and the
`world-model.ts` remainder (mixed file, ~40 JSON sites + 3 exempt
endpoints) — migrated last so all lower-risk surfaces are proven stable.

**Parent task P6.1: `auth.ts` — per-endpoint dispositions** — [ ] pending — `_Requirements: R5–R17, R21, R22, R29–R32`

- [ ] P6.1.1 S1: audit (11 sites across 4 routers); enumerate consumers — `firebase-auth.tsx`, `auth-state.ts`, `use-auth.ts`, Login/Register pages, dashboard auth flows, MSW auth mocks. `_Requirements: R11, R12, R21`
- [ ] P6.1.2–P6.1.8 S2–S8: convert `authErrorResponse` + validators to `(req,res,status,error)=>sendError(…)` with `req` threading (§2.6); `error:{type,message,code,timestamp}` → `code`/`message` + `type` under `details`, `timestamp` → `meta`. **No blanket exemption (R21):** every endpoint gets explicit disposition at audit; Firebase token/session endpoints dispositioned individually — any that cannot take the envelope become `partial:<n>-<kind>` with named contract justification. `/health` at `:253` is a public auth-subsystem probe but JSON — migrate unless audit shows an orchestrator contract (§5.2).

**Parent task P6.2: `world-model.ts` remainder (partial: mixed)** — [ ] pending — `_Requirements: R5–R10, R11–R17, R18–R20, R22, R29–R32`

- [ ] P6.2.1 S1: audit remaining ~40 JSON sites (navigator/metadata already compliant — reference pattern, verify not rework); enumerate consumers — `worldModelClient.ts`, `worldModelMutations.ts`, `/world`, `/navigator`, `/evidence`, `/projects` pages, sovereign telemetry hooks. `_Requirements: R11, R12`
- [ ] P6.2.2–P6.2.8 S2–S8: apply §2.2 edge cases carefully — `{success:true,source,data:graph}` → `AMBIGUOUS-NEST` default `data:{source,data:{…}}` (E1, record in commit); `{success:true,data:X}` pure-slot → `sendOk(req,res,X)`; pagination `meta` stays in `data` (E3); `:137-142` spread → `data:{source,projects,count}`.
- [ ] P6.2.9 Exempt endpoints (register `partial:mixed`, `ENVELOPE-EXEMPT:` markers, zero diff): `POST /webhook` (GitHub HMAC), `POST /evidence/build-attestation` + `POST /evidence/runtime-event` (HMAC evidence ingest for Dagger CI / `ratchet_runner.py`) → `webhook-receiver`. `_Requirements: R10, R18–R20`
- [ ] P6.2.10 External-consumer risk notes in register: GitHub webhook sender, Paystack, BigQuery, Dagger CI, `ratchet_runner.py`, MCP/agent clients, `server/functions/ping` Cloud Function (separate deployable — residual surface, design §9). `_Requirements: R16`

---

## Phase 7 — Final Reconciliation & DoD Close-Out

**Goal:** prove 100% register coverage, zero non-envelope sites in
`migrate` files, all DoD gates green, and archive the spec.

**Parent task P7.1: Final audit & register reconciliation** — [ ] pending

- [ ] P7.1.1 `npm run audit:envelope -- --write-tasks` regenerates the full per-file table into this file's Appendix A register (file | disposition | json_sites | nonenvelope_sites | exempt_endpoints | consumers | commit). `_Requirements: R30, R34`
- [ ] P7.1.2 Reconciliation proof: 38 files = 4 exempt + 7 partial + 27 migrate (or audit-corrected counts); every `migrate` row at `nonenvelope_sites=0`; every `partial` row enumerates exempt endpoints; totals reconcile. `_Requirements: R30, R34`
- [ ] P7.1.3 Exempt wire-format proof: `git show`/`git diff` on exempt handler ranges shows zero change; `ENVELOPE-EXEMPT:` markers grep-verified against register entries (no orphan marks either direction). `_Requirements: R19, R20`

**Parent task P7.2: Full verification suite** — [ ] pending

- [ ] P7.2.1 `npm run typecheck` clean. `_Requirements: R31`
- [ ] P7.2.2 `npm test` (full Vitest suite) green. `_Requirements: R32`
- [ ] P7.2.3 `npm run build` clean (client + server); `npm run lint` no new errors. `_Requirements: R33`
- [ ] P7.2.4 Confirm no new client-side normalization helpers exist; `normalizeNavigatorResponse.ts` remains deleted; grep for `body.data ?? body`-style fallbacks returns nothing. `_Requirements: R17`
- [ ] P7.2.5 Manual smoke `/dashboard`, `/navigator`, `/omni`, `/world`, `/evidence` — highest-traffic surfaces. `_Requirements: R11`

**Parent task P7.3: Documentation & archival** — [ ] pending

- [ ] P7.3.1 `CHANGELOG.md` entry for the public API contract change. `_Requirements: R33` (DoD)
- [ ] P7.3.2 Sync `docs/` where route-consumer documentation references old response shapes; mark spec tasks `done`. `_Requirements: R33`
- [ ] P7.3.3 `git mv .claude/specs/api-envelope-migration .claude/specs/archive/api-envelope-migration` per spec hygiene.

---

## Appendix A — Disposition register (seed; regenerated by `audit:envelope --write-tasks`)

Machine-parseable per design §3.3/§4.3. `json_sites` = census emission-site
count (design §1.1; audit refines). `nonenvelope_sites`/`commit` = `pending`
until each file's commit. `disposition` grammar: `pending | migrate |
exempt:<category>:<reason> | partial:<n>-<kind>`.

| file | mount | disposition | json_sites | nonenvelope_sites | exempt_endpoints | consumers | commit |
| ------ | ------- | ------------- | -----------: | ------------------: | ------------------ | ----------- | -------- |
| demo.ts | /api/demo | migrate | 1 | pending | — | TBD at audit | pending |
| chat.ts | /api/chat | migrate | 3 | pending | — | TBD at audit | pending |
| error-reporting.ts | /api/errors | migrate | 3 | pending | — | error-handler.ts; ErrorBoundary.tsx; performance-monitor.ts (body-ignoring beacons) | pending |
| farm.ts | /api/farm | migrate | 38 | pending | — | TBD at audit | pending |
| rental.ts | /api/rental | migrate | 39 | pending | — | TBD at audit | pending |
| e2b.ts | /api/e2b | migrate | ~17 | pending | — | client/lib/lab/*; server/sandbox fetchers | pending |
| knowledge.ts | /api/knowledge | migrate | 18 | pending | — | TBD at audit | pending |
| robotics.ts | /api/robotics | migrate (→partial if SSE found) | 8 | pending | — | TBD at audit | pending |
| world-model-intelligence.ts | /api/world-model/intelligence | migrate | 8 | pending | — | client/lib/worldModel* | pending |
| health.ts | /health* | exempt:infra-probe:Nomad/Caddy/orchestrator probes expect bare {status,timestamp,services} | 7 | n/a | all 5 handlers | none (SPA) | pending |
| metrics.ts | /metrics | partial:1-non-json | 3 | pending | GET / (Prometheus text/plain) | Prometheus scraper | pending |
| world-model-telemetry-stream.ts | /api/world-model/telemetry | exempt:sse-stream:Sovereign HUD SSE client | 0 | n/a | GET /stream | useProductionServerTelemetry.ts | pending |
| bq-remote.ts | /api/bq-remote | exempt:non-spa-agent-facing:BigQuery remote-function contract | 7 | n/a | all endpoints (:54-157) | GCP BigQuery | pending |
| analytics.ts | /api/analytics/performance | exempt:already-compliant:sendOk/sendError at :9-31 | ~3 | n/a | — | web-vitals beacon (body-ignoring) | pending |
| omni-command.ts | /api/world-model/omni-command | partial:1-sse | ~6 | pending | POST /stream (SSE) | omni pages; sovereign HUD | pending |
| usage.ts | /api/usage | migrate | 18 | pending | — | client/lib usage/billing modules | pending |
| billing.ts | /api/billing | migrate | 20 | pending | — | billing client modules; paystack-client.ts | pending |
| subscriptions.ts | /api/subscriptions | migrate | 37 | pending | — | subscription client modules | pending |
| paystack.ts | /api/paystack | partial:1-webhook | 12 | pending | POST /webhook (Paystack HMAC ack) | paystack-client.ts; Paystack (external) | pending |
| users.ts | /api/users | migrate | 26 | pending | — | admin/user pages; firebase-auth.tsx; auth-state.ts | pending |
| teams.ts | /api/teams | migrate | 67 | pending | — | client/lib/api/teams.api.ts; teams pages | pending |
| operations.ts | /api/operations | migrate | 18 | pending | — | devops/operations dashboard | pending |
| admin.ts | /api/admin | migrate | 27 | pending | — | admin pages; **tests**/admin* | pending |
| omni-projects.ts | /api/omni/projects | migrate | ~11 | pending | — | omni-workspace-api.ts | pending |
| omni-tasks.ts | /api/omni/tasks | partial:1-sse | 9 | pending | GET /:id/stream (SSE) | omni-workspace-api.ts | pending |
| omni-workspaces.ts | /api/omni/workspaces | migrate (→partial if SSE found) | 21 | pending | — | omni-workspace-api.ts | pending |
| mcp.ts | /api/mcp | migrate | 34 | pending | — | MCP/agent clients (REST-shaped, verified) | pending |
| marketing.ts | /api/marketing | migrate | 28 | pending | — | marketing pages (cluster w/ marketing.routes) | pending |
| marketing.routes.ts | /api/marketing | migrate | 17 | pending | — | shared w/ marketing.ts (one commit) | pending |
| marketing-telemetry.ts | /api/marketing/telemetry | migrate | 8 | pending | — | telemetry beacons (body-ignoring?) | pending |
| marketing-intelligence.ts | /api/marketing/intelligence | migrate | 7 | pending | — | marketing intelligence UI | pending |
| ai-agents.ts | /api/ai-agents | migrate | ~30 | pending | — | ai-agents dashboard; **tests**/ai-agents-create | pending |
| lab-voice.ts | /api/lab/voice | partial:muse-think | ~44 | pending | POST /muse-think (Deepgram proxy) | client/lib/lab/*runtime*; useConversationalSpeech.ts | pending |
| security.ts | /api/security | migrate | 161 | pending | — | security dashboard; scan/vuln/compliance UI | pending |
| devops.ts | /api/devops | partial:1-webhook | 86 | pending | POST /webhooks/:provider (git-provider HMAC) | devops dashboard | pending |
| ai.ts | /api/ai | migrate | 46 | pending | — | ai-services dashboard; navigator/omni | pending |
| auth.ts | /api/auth | migrate (per-endpoint dispositions at audit; partial only if a Firebase/session contract requires) | 11 | pending | TBD per-endpoint | firebase-auth.tsx; auth-state.ts; use-auth.ts; Login/Register | pending |
| world-model.ts | /api/world-model | partial:mixed | 49 | pending | POST /webhook; POST /evidence/build-attestation; POST /evidence/runtime-event | worldModelClient.ts; worldModelMutations.ts; /world; /navigator; /evidence; /projects | pending |

**Reconciliation target (design §5.2):** 38 files = 4 `exempt`
(health, world-model-telemetry-stream, bq-remote, analytics) + 7 `partial`
(metrics, omni-command, omni-tasks, lab-voice, devops, paystack,
world-model) + 27 `migrate` — final counts produced by the audit script;
`robotics.ts`, `omni-workspaces.ts`, and `auth.ts` may shift to `partial`
only if the audit surfaces SSE/webhook/Firebase-contract endpoints
(Req 19–21).

---

## Phase Status

| Phase | Name | Grouping logic | Status |
| ------- | ------ | ---------------- | -------- |
| 0 | Evidence & foundation | tooling-first: audit/codemod/test/register before any route edit | pending |
| 1 | Exemption lock-in | all zero-consumer-churn dispositions frozen early | pending |
| 2 | Wave L — low risk | client-lib-concentrated first (Req 27) | pending |
| G1 | Checkpoint | go/no-go gate | pending |
| 3 | Wave M1 — mid risk, domain clients | `client/lib/*` single-point consumers | pending |
| 4 | Wave M2 — mid risk, ad-hoc/cluster | marketing pair, omni cluster, agents, lab-voice | pending |
| G2 | Checkpoint | go/no-go gate | pending |
| 5 | Wave H1 — high blast radius | security/devops/ai cluster-splits (Req 25) | pending |
| 6 | Wave H2 — highest risk | auth.ts + world-model.ts remainder, last (Req 26) | pending |
| 7 | Final reconciliation & DoD | audit `--write-tasks`, full suite, archive | pending |

---

**Status:** draft — awaiting your approval at the tasks gate before implementation begins.
