# API Envelope Migration — Requirements

**Spec:** api-envelope-migration  
**Status:** draft  
**Updated:** 2026-12-27  
**Owner:** Backend / API Platform  
**Source of truth:** `.claude/specs/archive/ui-ux-design-refinement/tasks.md` (Phase 4 audit, 2026-12-27); `.claude/specs/archive/ui-ux-design-refinement/design.md` §7; `shared/api.ts` (`ApiEnvelope`/`ApiSuccess`/`ApiFailure`/`ApiErrorBody`/`ApiMeta`); `server/lib/api-response.ts` (`sendOk`/`sendError`)

## 1. Overview

The `ui-ux-design-refinement` spec (Phase 4, P4.1) established the canonical API envelope `{ success: boolean, data?, error?: { code, message, details? }, meta?: { timestamp, requestId? } }` and landed the shared types (`shared/api.ts`) plus the `sendOk`/`sendError` helpers (`server/lib/api-response.ts`). Two route files were fully migrated (`omni-command.ts`, `analytics.ts`) and `world-model.ts` navigator/metadata routes were already compliant as the reference pattern. That phase was explicitly sliced: **~640 non-envelope JSON response sites remain across ~30 server route files**, and an unknown number of `success`-flagged routes spread payload fields at the top level instead of nesting under `data` (e.g. omni-tasks, omni-workspaces, mcp, ai-agents).

This spec completes the migration. Its central difficulty is not the server-side reshaping — `sendOk`/`sendError` make that mechanical — but the **coordinated client-consumer updates**: every migrated response changes the shape the SPA reads, so server and client changes for a given route file must land in the same commit or the build breaks. The audit counted ~59+ SPA call sites that consume these responses; auth routes, webhook HMAC receivers, SSE streams, and infra probes are legitimate non-SPA surfaces that need an explicit per-file disposition rather than silent skips.

## 2. Scope

In scope:

- Every file under `server/routes/` that returns JSON to any consumer, either migrated to the canonical envelope or explicitly dispositioned as exempt-with-reason in a spec-maintained register.
- Restructuring "compliant-by-flag" responses that spread payload fields at top level (`{ success: true, task }`) into strict envelope form (`{ success: true, data: { task } }`), per the audit note.
- Coordinated updates to every client/SPA call site (and any other in-repo consumer) that reads the migrated routes.
- Verification tooling/audit commands proving zero non-envelope `res.json` sites remain in files marked migrated.
- Keeping `CHANGELOG.md`, spec `tasks.md`, and route-consumer documentation in sync per repo DoD.

Out of scope:

- Changing the envelope contract itself (`shared/api.ts` types, `sendOk`/`sendError` semantics) — that contract is already canonical.
- Changing route paths, HTTP methods, auth middleware, business logic, status-code semantics, or payload field names inside `data`.
- Versioning the API (`/api/v2`) or adding backward-compat response-shape negotiation.
- Third-party/agent-facing protocol changes beyond recording their disposition (e.g., MCP wire protocol, webhook contracts consumed by GitHub).
- Performance/load testing of the new envelope; `meta.timestamp` per-response cost is negligible but no benchmarking is required.

## 3. Assumptions

- `sendOk(req, res, data, init?)` and `sendError(req, res, status, error, init?)` in `server/lib/api-response.ts` are the mandated emission path; routes may use them directly or through a thin per-file wrapper, but every JSON success/error response must conform to `ApiEnvelope`.
- `client/lib/api-client.ts` `request()` returns raw `response.json()` and `handleApiError` already tolerates string or `{ code, message }` error bodies — no client HTTP-layer change is expected; consumer changes are field-access changes.
- `client/lib/worldModelClient.ts` is the reference client pattern: it unwraps `.data` explicitly.
- `world-model.ts`, `omni-command.ts`, and `analytics.ts` are already compliant (or partially — remaining sites in `world-model.ts` are in scope for completion, not rework).
- The SPA is the primary consumer of `server/routes/*`; secondary in-repo consumers (scripts, workers, tests, Playwright E2E, `e2e/`) are enumerated during the per-file audit.
- No route file has external consumers whose contract we control; external webhook senders (e.g., GitHub) define the contract for inbound webhook receivers.

## 4. Requirements

### 4.1 Per-file disposition register

1. The spec SHALL maintain a disposition register (in `tasks.md` or a dedicated table in `design.md`) listing **every** file in `server/routes/` with exactly one disposition: `migrate`, `exempt:<category>:<reason>`, or `partial:<remaining-sites>`. No file may be absent from the register and no file may carry two dispositions.
2. WHEN a route file is audited, the audit SHALL count every JSON-emitting site (`res.json`, `res.send` with object, `res.status(...).json`, `sendOk`, `sendError`, streaming `res.write` JSON frames) and record the count of non-conforming sites before migration begins.
3. IF a file is dispositioned `exempt`, THEN the exemption SHALL name the category (`infra-probe`, `sse-stream`, `webhook-receiver`, `non-spa-agent-facing`, `already-compliant`) and a one-line justification citing the consumer that requires the non-envelope shape.
4. The register SHALL be updated in the same commit that lands each file's migration or exemption decision — no bulk "all files exempt" entries and no retroactive silent skips.

### 4.2 Server-side envelope conformance

5. WHEN a `migrate`-dispositioned route file is changed, THEN every JSON response SHALL be emitted via `sendOk`/`sendError` (or an equivalent helper producing byte-identical envelope semantics) such that success bodies match `{ success: true, data: <payload>, meta: { timestamp, requestId? } }` and error bodies match `{ success: false, error: { code, message, details? }, meta: {...} }`.
6. WHERE a route currently returns `{ success: true, <field>: <value>, ... }` with payload fields spread at top level (the "compliant-by-flag" pattern flagged in the Phase 4 audit: omni-tasks, omni-workspaces, mcp, ai-agents, and similar), THEN the migration SHALL restructure the body to `{ success: true, data: { <field>: <value>, ... } }` — nesting all payload fields under `data` — rather than merely adding `data` alongside the spread fields.
7. WHERE a route returns bare payloads with no `success` flag (e.g., `res.json({ items })`, `res.json(array)`, `res.json({ message })`), THEN the migration SHALL wrap the entire prior payload as `data` — the payload's internal field names SHALL NOT be renamed.
8. WHERE a route emits an error via `res.status(n).json({ error: "..." })` or `{ message: "..." }`, THEN the migration SHALL route it through `sendError` so `error.code` is populated (explicit domain code preferred; status-derived default acceptable) and `error.message` preserves the prior user-facing text.
9. The migration SHALL preserve HTTP status codes, response headers, content types, and any non-JSON responses (file downloads, redirects, raw text) exactly as they are today.
10. WHEN a route file contains SSE or streaming endpoints mixed with JSON endpoints, THEN only the JSON endpoints SHALL be migrated in that commit; streaming endpoints remain governed by their disposition entry (typically `exempt:sse-stream`) and are not converted.

### 4.3 Coordinated client-consumer updates

11. FOR EACH route file migrated, the same commit SHALL include updates to **every** in-repo consumer of that route's responses: `client/` call sites (pages, components, `client/lib/*Client.ts` modules, hooks), plus `e2e/`, `scripts/`, `workers/`, and `server/` internal fetchers where applicable.
12. BEFORE editing a route file, the implementer SHALL enumerate its consumers by grepping for the route's path/mount prefix (e.g., `/api/teams`, `/api/security`) across `client/`, `e2e/`, `scripts/`, `workers/`, and record the call-site list in the commit message or `tasks.md` entry for that file.
13. WHEN a consumer previously read a top-level field (e.g., `body.tasks`, `body.user`, `body.message`), THEN it SHALL be updated to read `body.data.tasks`, `body.data.user`, `body.data.message` respectively — or to use the established client-module unwrap pattern (`worldModelClient.ts` style) where one exists for that domain.
14. WHEN a consumer previously branched on `body.success === false` or read `body.error` as a string, THEN it SHALL be updated for `ApiFailure` shape: `body.error.message` / `body.error.code`, relying on `handleApiError` for status→message mapping without regression.
15. IF a migrated route has **no** SPA consumer (verified by the consumer enumeration in Req 12 returning empty for `client/` and `e2e/`), THEN the file may be migrated server-side only, but the commit SHALL state "no client consumers found — audit evidence: <grep command + result>" so the exemption-by-absence is auditable rather than assumed.
16. WHEN a consumer lives outside `client/` (e.g., a script or worker calling the API with `fetch`), THEN it SHALL be updated in the same commit as the server change; cross-repo or third-party consumers SHALL be recorded as a risk note in the disposition register since they cannot be updated atomically.
17. The migration SHALL NOT introduce a client-side normalization shim (no new `normalize*Response` helpers, no dual-shape `body.data ?? body` fallbacks) — the point of the spec is to delete ambiguity, matching the Phase 4 removal of `normalizeNavigatorResponse.ts`.

### 4.4 Exemptions policy

18. The following categories SHALL be eligible for `exempt` disposition, each requiring the named consumer/justification: `/health/*`, `/health/ready`, `/health/live`, `/health/metrics`, `/health/capabilities` (infra probes consumed by orchestrators/load balancers expecting raw status); SSE/streaming endpoints (`world-model-telemetry-stream`, omni-command `/stream`, and any `text/event-stream` responder); webhook receivers that define their own contract (e.g., `world-model.ts` GitHub webhook with HMAC SHA-256 verification, Paystack webhook verification callbacks); and endpoints consumed only by non-SPA agents/protocols (e.g., MCP JSON-RPC wire format in `mcp.ts`, error-reporting ingestion in `error-reporting.ts` if it is a beacon endpoint).
19. IF a file mixes exempt and migrate endpoints, THEN the file's disposition SHALL be `partial` and each endpoint's status recorded; the migrate endpoints SHALL be converted without altering the exempt endpoints' wire format.
20. WHEN an exemption is claimed, THEN the justification SHALL name the external consumer contract (e.g., "GitHub webhook expects `{ zen }`-style ack", "Nomad/Caddy health check expects 200 + plain body") — "not worth it" or "internal only" are NOT valid exemption reasons for SPA-consumed routes.
21. Auth routes (`auth.ts`) SHALL NOT be blanket-exempted: they are SPA-consumed (`/login`, `/register`, dashboard auth flows). They SHALL be migrated like any other file, with Firebase token/session endpoints given explicit per-endpoint disposition where a non-envelope shape is contractually required.

### 4.5 Backward-compatibility & commit strategy

22. The migration SHALL proceed **per route file**, one commit per file (or per coherent file cluster only where files share consumers, e.g., `marketing.ts` + `marketing.routes.ts`), with server changes and that file's consumer updates in the **same commit** — eliminating any window where the server emits the new shape and the client still reads the old.
23. The migration SHALL NOT use a big-bang single commit across all ~30 files; intermediate commits MUST leave `npm run typecheck` and targeted tests green.
24. The migration SHALL NOT ship a transitional dual-shape response (e.g., both top-level fields and `data`, or a `?envelope=1` query flag) — each route file flips atomically.
25. IF a route file cannot be migrated and its consumers updated in one commit due to size (e.g., `security.ts` with 159 sites), THEN it SHALL be split into endpoint-cluster commits that each leave the tree green, with `tasks.md` tracking sub-progress — but each sub-commit still updates its consumers atomically.

### 4.6 Ordering

26. Files SHALL be migrated in ascending risk order: start with low-traffic, few-consumer files (`demo.ts`, `metrics.ts`, `farm.ts`, `rental.ts`, `chat.ts`, `e2b.ts`, `knowledge.ts`, `robotics.ts`), proceed through mid-traffic files (`usage`, `billing`, `subscriptions`, `paystack`, `users`, `teams`, `admin`, `operations`, `bq-remote`, `world-model-intelligence`, `omni-*` completions, `marketing*`), and finish with the highest-traffic/highest-blast-radius files (`security.ts`, `devops.ts`, `ai.ts`, `auth.ts`, `world-model.ts` remainder).
27. Within the ordering, files whose consumers are concentrated in `client/lib/*Client.ts` modules SHALL be preferred early (single-point updates) over files consumed ad-hoc across many page components.
28. The ordering SHALL be recorded as an explicit checklist in `tasks.md` before the first migration commit, so progress and remaining files are visible at every gate.

### 4.7 Verification

29. FOR EACH migrated file, a grep audit SHALL show zero remaining non-envelope JSON emission: no bare `res.json(`, `res.send(`, or `res.status(...).json(` calls that bypass `sendOk`/`sendError` (or the file's sanctioned wrapper) — verified by a recorded grep command and output in the commit or `tasks.md`.
30. The disposition register SHALL reconcile: `migrate` files have zero non-envelope sites; `exempt`/`partial` files have their exempt endpoints enumerated; total audited files = total files in `server/routes/`.
31. `npm run typecheck` SHALL be clean after every commit.
32. Targeted `npx vitest run` SHALL cover: `server/lib/api-response` tests (regression), any route-level tests touched, and client tests for updated consumer modules — green before each commit.
33. `npm run build` SHALL be clean (client + server) at minimum at each phase boundary and at spec completion; `npm run lint` SHALL introduce no new errors.
34. A final full-repo grep audit SHALL be recorded in `tasks.md` listing, per file, the disposition and the post-migration non-envelope site count (expected: 0 for `migrate`, enumerated for `partial`/`exempt`).

## 5. Non-Goals

- No changes to the envelope contract, `sendOk`/`sendError` signatures, or `shared/api.ts` envelope types.
- No API versioning, dual-shape transition windows, or client-side normalization shims.
- No changes to route paths, methods, auth, business logic, status codes, or payload field names inside `data`.
- No migration of SSE streams, webhook receiver contracts, or infra probes — these are dispositioned, not converted.
- No third-party consumer coordination beyond documenting the risk; this spec covers in-repo consumers only.
- No performance benchmarking or load testing of envelope overhead.
- No changes to `client/lib/api-client.ts` unless a consumer audit reveals an actual defect (its `handleApiError` already tolerates both error shapes).
- No spec for GraphQL/gRPC or new endpoint design — this is a response-shape migration only.

## 6. Risks

- **Regression on ~59+ SPA call sites.** A missed consumer reads `undefined` at runtime, not compile time, where responses are typed loosely (`any`). Mitigation: Req 11–12 mandatory consumer enumeration per file; typecheck catches typed consumers; targeted vitest + manual smoke of the highest-traffic pages (`/dashboard`, `/navigator`, `/omni`) at phase boundaries.
- **Auth routes (`auth.ts`)** touch login/session flows — highest user-visible blast radius. Mitigation: migrate late (Req 26), with explicit per-endpoint disposition for any Firebase/session contract that cannot take the envelope.
- **Webhook HMAC endpoints** (`world-model.ts` GitHub webhook, Paystack verify) are not SPA-consumed; converting them would break external senders. Mitigation: Req 18–21 force explicit exemption with named consumer justification.
- **"Compliant-by-flag" files** (omni-tasks, omni-workspaces, mcp, ai-agents) look done in the audit table but aren't strict-envelope; consumers may already read top-level fields. Mitigation: Req 6 mandates the `data`-nesting restructure with consumer updates in the same commit.
- **Shared response types in `shared/api.ts`** (e.g., `CreateTeamResponse { team, success }`) encode the old top-level shape; updating them is a cross-cutting contract change. Mitigation: treat `shared/` type updates as part of each file's commit; flag any type that would force consumer rewrites beyond field-access as a design.md decision.
- **Partial files** (e.g., `world-model.ts` 15/49, `robotics.ts` 3/8) require per-endpoint bookkeeping; risk of an exempt endpoint accidentally converted. Mitigation: Req 19–20 per-endpoint disposition records.

## 7. Acceptance Criteria

- Every file in `server/routes/` appears in the disposition register with `migrate`, `exempt:<category>:<reason>`, or `partial:<sites>` — 100% coverage, zero silent skips.
- Every `migrate` file emits only envelope-shaped JSON via `sendOk`/`sendError`; grep audit shows 0 non-envelope sites per migrated file.
- Every "compliant-by-flag" payload-spread route is nested under `data`; consumers updated in the same commit.
- `npm run typecheck` clean; targeted vitest green; `npm run build` clean; `npm run lint` no new errors — at every commit and at completion.
- `CHANGELOG.md` updated (public API contract change); spec `tasks.md` synced per commit; spec archived via `git mv` to `.claude/specs/archive/` on completion.
- No new client-side response-normalization helpers exist; `normalizeNavigatorResponse.ts` remains deleted.
- Exempt endpoints (health probes, SSE, webhooks, agent-facing protocols) verifiably unchanged in wire format.

---

**Status:** draft — awaiting your approval at the requirements gate before proceeding to `design.md`.
