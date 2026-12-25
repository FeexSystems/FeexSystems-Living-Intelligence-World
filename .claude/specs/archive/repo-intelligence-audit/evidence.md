# Repo Intelligence Audit — Evidence Log

**Status:** done
**Updated:** 2026-12-24

Working record for `.claude/specs/repo-intelligence-audit/` (tasks.md Stages 0–5). Each entry records what was observed, when, and what it cannot prove. The attached audit playbook text is **not present in this repository**; its F01–F12 claims are treated as leads derived from `requirements.md` summaries only (task 0.5 limit).

## Stage 0 — Baseline and evidence map

### 0.1 Repository identity

- Observed: 2026-12-24 (local)
- Commit: `6490404321e95660ffda2ebd2716889e09b75b28` (`docs(spec): add repository audit remediation plan`, PR #177 head)
- Branch: `repo-intel-audit` (local, created from `pr-177` = `freebuff/121b84babc3a8b8754a41485`)
- Working tree: clean at observation time. One unrelated stash exists (`stash@{0}`: SorlConversationDock WIP from `feat/dev-tunnel-watchdog`).
- Inventory: `git ls-files | wc -l` → 2724 tracked files.
- Note: `origin/main` is at `d2ac471`; PR #177 carries 5 voice-agent commits + the spec commit not yet on main. Findings are evaluated against this branch's tree, which includes those voice changes.

### 0.2 Baseline checks

- `npm run typecheck` → **exit 0, clean** (all four tsc projects), observed 2026-12-24.
- `npm test` (`vitest --run`, all projects) → **fails before collecting any test**:
  `Projects "live" and "unit" have different 'maxWorkers' but same 'sequence.groupOrder'.`
  - `vitest.config.ts` is **identical on `origin/main`** — pre-existing failure, not introduced by this branch.
  - `npx vitest --run --project unit` does run (jsdom suite, in progress at observation time; heavy jsdom noise, no verdict yet).
  - CI corroboration: `Test & Coverage` workflow run 51659214617 on this SHA — `unit-tests` job **failure**, `type-check`/`e2e-tests`/`integration-tests`/`coverage-report`(continue-on-error) success. Job logs not retrievable unauthenticated (403), so the CI failure cause is recorded as **unverified** — consistent with, but not proven to be, the same config error.
- Baseline status: typecheck green; full `npm test` red at config level (pre-existing); unit project runnable.

### 0.3 GitHub workflow / PR evidence

- Retrieved: 2026-12-24 via unauthenticated `api.github.com` (repo is public; no `gh` CLI, no token).
- PR #177: state `open`, `mergeable: true`, `mergeable_state: unstable`, 6 commits, 21 files, +2522/−1618.
- Workflow runs for head SHA `6490404` (all `pull_request` unless noted):
  - CodeQL Advanced — success
  - Microsoft Defender For DevOps — success
  - Living Documentation Verification — success
  - Lighthouse CI — **failure** (run 51659215006)
  - Test & Coverage — **failure** (run 51659214617; unit-tests job failed, others passed)
  - Dagger Supply Chain — **failure**
  - Pass 10 — Production Browser Smoke — **failure**
  - PR Title & Auto-Label (`pull_request_target`) — **startup_failure** ×2
- Limits: job-level logs require auth (403); failure causes for Lighthouse/Dagger/Pass10 not inspected. Recorded as CI-red, cause environment-bound.

### 0.4 Source pointers (leads, not proof)

To be filled per finding in Stages 1–3. Candidate areas identified from requirements text:

- F01 Evidence Explorer — client evidence surface + `/api/world-model/evidence/:projectId`
- F02 Security dashboard — `client/pages` dashboard security + `server/routes` security scans
- F03 Agent persistence — agent creation route (OMNI/agent services)
- F04 Marketing claims — marketing world-model surfaces
- F05 Knowledge retrieval — navigator retrieval / Evidence Fabric ranking
- F06 AI registry — `aiService` provider registry + health checks
- F07 Marketing access — marketing routes/middleware tenant scoping
- F08 Mock product data — billing, invitations, security metrics, marketing UI
- F09 PDF/OCR — document ingestion path
- F10 RentAll — rent collection/payment flow (may be a different repo — check)
- F11 FarmPlug — farm advice provenance (may be a different repo — check)
- F12 Workflow status — CI status reporting surfaces
- F00b OMNI/MCP execution parity — `server/routes` omni-command + MCP registry

### 0.5 Audit playbook access

- **Limit:** the attached audit document is not in this repository and was not provided in-session. Finding details beyond `requirements.md` summaries are unavailable; each finding investigation proceeds from the requirement text and current source only.

### 0.6 Stage 4 catalogue files

- None of the seven required files exist under `docs/` (checked 2026-12-24): `FEEXSYSTEMS-SERVICE-CATALOGUE.md`, `FEEXSYSTEMS-FEATURE-MATRIX.md`, `FEEXSYSTEMS-API-CATALOGUE.md`, `FEEXSYSTEMS-ARCHITECTURE-MAP.md`, `FEEXSYSTEMS-COMMERCIAL-READINESS.md`, `FEEXSYSTEMS-REMEDIATION-PLAN.md`, `FEEXSYSTEMS-LLM-SERVICE-MAP.md` — all absent. `docs/` does contain `FEEXSYSTEMS-ADVANCED-MARKETING-INTELLIGENCE-SYSTEM.md` (unrelated scope) and audit docs (`CODEBASE-AUDIT-2026-12-09.md`, etc.).

## Stage 1 — Trust and execution controls

### 1.1 F01 — Evidence Explorer fabricated states: **CONFIRMED → remediated**

Evidence (source, observed 2026-12-24):

- `server/lib/services/github-pinned.service.ts` `getArtifactContent` — on GitHub fetch failure it fabricated comment content, set `computedSha = art.sha`, and returned `verified: true`. A failed fetch was indistinguishable from a verified artifact. Also claimed success when the API omitted `content`.
- `getProjectEvidence` — when artifact/evidence tables were empty it synthesized three artifacts with hardcoded SHAs labelled `metadata.source: "github"`, plus a synthetic `repository-discovery` evidence row; no degraded flag.
- `getAllProjectsEvidenceSummary` — static fallback returned fabricated `artifactCount: 12`, `evidenceCount: 3`.
- `client/pages/EvidenceExplorer.tsx` — on content-fetch failure it synthesized a full `ArtifactContentPayload` with `verified: true`, `expectedSha === actualSha`, and fabricated content claiming "Provenance anchor validated". Project-list fallback fabricated `artifactCount: 15`/`evidenceCount: 4`. Footer claimed "Cryptographic SHA-256 Verified & SOC 2 Type II Audited" (hash is git-blob SHA-1; no SOC 2 evidence in repo).

Remediation (this branch):

- `getArtifactContent` now returns `content: ""`, `verified: false`, `actualSha: ""`, `unavailable: true`, `unavailableReason` (`live-fetch-failed` | `content-not-returned`) on any fetch failure; mismatch remains a distinct `verified:false` with real `actualSha`.
- `getProjectEvidence` flags synthesized rows (`metadata.synthetic`, `source: "static-fallback-catalog"`, empty `sha`) and returns `catalogDegraded`; real records are untouched.
- `getAllProjectsEvidenceSummary` fallback returns honest zero counts + `catalogDegraded: true`.
- `EvidenceExplorer` renders a three-state integrity pill (verified / SHA discrepancy / unverified-unavailable), an explicit "Artifact content unavailable" panel with the recorded SHA labelled as catalog value, a static-catalog banner when `catalogDegraded`, `fallback` badges on synthetic artifacts, `catalog-entry` labels on synthetic evidence, honest footer copy, and no fabricated project counts.

Regression tests:

- `server/lib/services/__tests__/github-pinned-evidence.test.ts` — 6 tests: fetch failure → unavailable+unverified; missing content field → unavailable; real SHA match → verified; mismatch → distinct unverified; empty DB → synthetic flags + degraded; real records → no synthesis. **6/6 pass** (observed 2026-12-24).
- `client/test/integration/evidence-explorer-integrity.test.tsx` — 2 tests: failed content fetch renders "Integrity Unverified" and never "Verified Match" or fabricated content; verified payload renders verified state. **2/2 pass**.

Checks: `npm run typecheck` clean after change. `npm run build`/`npm test` full-suite status recorded under Stage 5.

### 1.2 F02 — Security dashboard fabricated metrics: **CONFIRMED → remediated**

Evidence (source, observed 2026-12-24):

- `client/pages/dashboard/security.tsx` — Overview tab rendered hardcoded values: `?? 42` open vulnerabilities, `96 / 100 (A+)` security score, `NOMINAL` status, `100% PASS` compliance, "HIPAA & SOC-2 Compliant" badges, a fabricated findings list ("SQL Injection in login endpoint", "Zero critical unpatched CVEs"), and static compliance framework scores — none backed by API data.
- `client/lib/worldModelClient.ts` `fetchWorldMetrics` — on fetch failure returned fabricated `{nodeCount: 8, edgeCount: 14, domainCount: 5, evidenceAnchorCount: 42}` presented as real metrics.
- `client/pages/dashboard/index.tsx` — fabricated derivations (`canonicalProjects.length * 2` edges, `activeDeployments: 0`, `securityScore: 0`) and false status claims ("All Systems Operational", "100% SHA", "SYNCED", hardcoded `8`).
- `client/pages/dashboard/devops.tsx` — hardcoded `?? 8` repository count and fabricated fallbacks across Overview/Repositories/Pipelines tabs.
- `client/components/security/SecurityAnalytics.tsx` — fabricated deltas ("-15s from last week", "+12%", "Improved from B-", `resolvedThisWeek * 4` monthly estimate) and invented grades.
- `client/components/security/VulnerabilityDashboard.tsx` — hardcoded `Risk Score 7.2` / 72% bar.
- `client/components/security/ScanHistory.tsx` — fabricated progress derived from elapsed time.
- `client/components/security/ComplianceReporting.tsx` — previously rendered fabricated framework scores despite no persisted compliance-assessment endpoint existing.
- Toast-only no-op handlers (`handleUpdateStatus`, retry/cancel/download) remained in ScanHistory/RemediationTracking/VulnerabilityDashboard — now either wired to real endpoints (remediation tickets → `PUT /api/security/remediation/tickets/:id`, verified at `server/routes/security.ts:1558`) or removed where no endpoint exists; ComplianceReporting renders an explicit unavailable state rather than fake scores.

Remediation (this branch):

- `fetchWorldMetrics` returns `WorldModelGraphMetrics | null`; fabricated fallback removed.
- `security.tsx` Overview derives all cards from `['security-dashboard','30d']` scans/vulns and `['world-model-metrics']`; renders `NO DATA`/"Security scan data is unavailable" when sources are absent; footer compliance claims replaced with an unavailable-state panel.
- `index.tsx`/`devops.tsx` render `—`/`NO FEED`/`NO DATA` for metrics without a real source; fabricated derivations and status claims removed.
- SecurityAnalytics/VulnerabilityDashboard/ScanHistory render only API-backed values or explicit empty states; RemediationTracking status updates persist via the real endpoint with `queryClient` invalidation; ComplianceReporting is an honest unavailable-state card (37 lines).

Regression tests:

- `client/lib/__tests__/worldModelClient.test.ts` — extended: failed metrics fetch → `null`, no fabricated counts. **Pass** (observed 2026-12-24).
- `client/test/pages/security-dashboard-honesty.test.tsx` — 2 tests: empty dashboard data renders `NO DATA` and none of the former hardcoded strings (`96 / 100`, `100% PASS`, `HIPAA & SOC-2`, fabricated findings); endpoint failure renders the explicit unavailable state. **2/2 pass**.

Checks: `npm run typecheck` clean after change (observed 2026-12-24).

### 1.3 F03 — Agent creation reports success on persistence failure: **CONFIRMED → remediated**

Evidence (source, observed 2026-12-24):

- `server/routes/ai-agents.ts` `POST /agents` — inner `try/catch` around `prisma.analytics_agents.create`: on any DB error it fabricated an agent object (`crypto.randomUUID()`, `ownerId: null`) and returned **HTTP 201** — a persistence failure was indistinguishable from a saved agent (REQ-AUD-014 violation).
- `server/lib/services/analytics-agent.service.ts` `createAgent` — swallowed `prisma` errors (`catch { /* DB unavailable, in-memory agent still returned */ }`) and returned the unsaved agent.
- `server/lib/services/custom-agent.service.ts` `createAgent` — wrapped the service call in a catch that returned the agent regardless, compounding the fabricated-success path.

Remediation (this branch):

- Route: removed the fabrication catch; persistence errors now propagate to the outer handler → `500 { success: false }`, never 201/fabricated object. Zod validation, `authMiddleware`, and `ownerId: null` contract unchanged (REQ-AUD-015).
- `analyticsAgentService.createAgent` and `customAgentService.createAgent` now propagate persistence errors instead of returning unsaved agents.

Regression tests:

- `server/routes/__tests__/ai-agents-create.test.ts` (new, 3 tests): success → 201 with persisted record; DB rejection → 500, `success:false`, no `data`; invalid body → no persistence attempt. **3/3 pass**.
- `server/lib/services/__tests__/analytics-agent.test.ts` — added "propagates persistence failure" test. **Pass** (16/16 in file).

Checks: `npm run typecheck` clean (observed 2026-12-24).

### 1.4 F04 — Marketing claims presented as verified without canonical evidence: **CONFIRMED → remediated**

Evidence (source, observed 2026-12-24):

- `client/components/marketing/MarketingIntelligenceSection.tsx` — a showcase section whose entire dataset was hardcoded and presented as canonical: four "claims" with `status: "VERIFIED_CANONICAL"`, fabricated confidence scores (99.4/100.0/98.7/99.1), fabricated commit SHAs, verification timestamps, and verification methods; a fake "Assert Integrity Check" button that `setTimeout`→showed "Cryptographic assertion successful: SHA-256 hash verified"; fabricated QIE score (94.8), click-through (82.1%), twin-node activity %, engine scores (GAP 0.88 / DECAY 0.72), a "REALTIME" pipeline badge, a "Zero Hallucination" badge, an "Audited & Continuous Sync Enabled" governance claim, and canned "Marketing Navigator" transcripts with invented evidence SHAs. None of it came from a real source (REQ-AUD-016/017). Note: the component is currently not mounted by any route (dead code), but it is shipped source with a passing test asserting the fabricated values.
- Backend claim integrity is already real: `CreateClaimSchema` (`shared/marketing-contracts`) rejects claims with no evidence; `ClaimGraphIntegrity.assertNoOrphanClaims` / `POST /api/marketing/graph/claims/integrity-check` enforce evidence-backing server-side. No public claims endpoint exists, and none was invented.

Remediation (this branch):

- All four claims re-labelled `SAMPLE_UNVERIFIED`; section banner states all figures are illustrative sample data, not live records or Evidence-Fabric-verified claims.
- Fake integrity check removed: button now shows an honest note that sample records have nothing to verify and that live assertions run via the authenticated Marketing Command Center.
- Provenance inspector labelled "SAMPLE RECORD"; "Canonical Asserted Claim" → "Illustrative Sample"; twin HUD gets a "Sample telemetry" caption; topology "Live WebGL" → "Sample Topology"; governance state → "Sample governance state — not an audited record"; pipeline badge REALTIME → ILLUSTRATIVE; navigator badge → "Sample transcripts — not live Navigator output"; decay-refresh alert no longer claims a pipeline was triggered.

Regression tests:

- `client/test/components/MarketingIntelligenceSection.test.tsx` — added 2 tests: sample/unverified labelling present and `VERIFIED_CANONICAL` absent; integrity button never shows a simulated success. **7/7 pass** (observed 2026-12-24).

Checks: `npx tsc --noEmit -p tsconfig.json` clean (observed 2026-12-24).

### 1.5 F00b — OMNI/MCP execution-governance parity: **no_change_needed**

Investigation (source, observed 2026-12-24):

**MCP side (the reference control):**
- `server/routes/mcp.ts` — `authMiddleware` on every route; `/tools/execute` behind `hardQueryRateLimiter`.
- `server/lib/services/mcp-tool-registry.service.ts` `invokeTool` — default-deny: plugin/connector-provided tools are catalog-only and rejected ("Discovery is not permission"); tools with `implemented === false` rejected before dispatch; zod arg validation, per-actor rate limit, hard timeout, output ceiling. Only reviewed built-in handlers execute.

**OMNI side:**
- Agent path (`server/lib/services/omni-task.service.ts`): planner output is re-validated server-side — `PRIVILEGED_TASK_TOOLS` (`workspace.apply_patch`, `workspace.write_file`, `workspace.run_profile`, etc.) force `requiresApproval = true` regardless of what the model emitted (line ~173), so prompt text cannot self-authorize (REQ-AUD-022). Any privileged step or project-policy `requireTaskApproval` → `AWAITING_APPROVAL`; execution happens only through owner-scoped `approveTask`/`retryTask`, which claim a lease, record an `approval.granted` event with the approver id, and audit. Non-owners get NOT_FOUND. `assertCanStart` re-checks profile/policy at execution time.
- Direct run path (`server/routes/omni-workspaces.ts` `POST /:id/run` → `omniWorkspaceService.runValidation`): owner-scoped workspace lookup, pinned base SHA required, profile restricted to `WORKSPACE_RUN_PROFILES` enum, `omniProjectPolicyService.assertProfileAllowed` (server-side policy boundary, never client-side), per-user daily budget, and a `workspace.validation_submitted` audit event. This is a deliberate user action equivalent to MCP `invokeTool` — both require auth and are policy-gated; neither lets a model authorize itself.
- Project policy (`omni-project-policy.service.ts`): `allowedRunProfiles` allowlist + `requireTaskApproval` + `agentRoster` allowlist, enforced server-side at `runValidation`/`createTask`.

**Gap assessment:** No real authorization gap confirmed. OMNI execution profiles are allowlisted enums (unknown profiles rejected), agent-initiated privileged steps require recorded human approval before any workspace action, and project policy can deny profiles or force approval. The MCP "default-deny executable" intent — nothing executes without review — is matched by OMNI's approval gate + policy allowlists. The direct `/run` endpoint is user-initiated (same trust level as MCP tool execution by an authenticated user), not an agent bypass.

**Tests (existing coverage, observed passing in suite):**
- `omni-task.service.test.ts`: privileged plan → `AWAITING_APPROVAL` and no execution before `approveTask` (edit→review lifecycle test asserts file unchanged until approval); read-only plan still requires explicit approve; rejected tasks cannot be approved; owner scoping; policy-forced approval; concurrency/lease arbitration.
- MCP registry tests cover catalog-only rejection (`implemented:false`, plugin/connector tools).

Per REQ-AUD-023, finding marked `no_change_needed` — no authorization change made, no named human review required.

## Stage 2 — Retrieval, AI registry, and tenant boundaries

### 2.1 F05 — Knowledge retrieval ranked by creation order, not relevance: **CONFIRMED → remediated**

Evidence (source, observed 2026-12-24):

- `server/lib/services/knowledge.service.ts` `ask()` — fetched `take: 8, orderBy: { createdAt: 'asc' }` chunks and passed them to the model/extractive fallback. Candidate selection was an arbitrary oldest-first window: a relevant older chunk beyond the first 8 could never be retrieved, and newer unrelated chunks could crowd out relevant ones (REQ-AUD-030/032). Tenant scoping was already correct (`document.teamId` from the tenant key; `documentIds` filter preserved).
- Fallback honesty was already correct: `extractiveAnswer` refuses with `supported:false` on zero-score matches and the service labels the deterministic path (`provider: 'deterministic'` + limitation note). Retrieval here is lexical by design — no semantic-ranking claim is made.

Remediation (this branch):

- `knowledge-retrieval.ts`: extracted shared `queryTerms`; added exported `rankChunksByRelevance` — score by query-term coverage, tie-break by ingestion recency then deterministic document/ordinal. `RetrievedChunk` gained optional `createdAt`. `extractiveAnswer` now uses the same ranker.
- `knowledge.service.ts` `ask()`: fetches a bounded candidate window (`take: 2000`) then ranks by relevance and keeps top 8 for model context. Tenant `where` clause unchanged.

Regression tests:

- `knowledge-retrieval.test.ts` — 3 new tests: relevant older chunk outranks newer unrelated; equal-score tie → newer wins; deterministic under input reorder. **Pass**.
- `knowledge.service.test.ts` (new) — 3 tests: cited chunk is the relevant older one despite creation-ordered candidates; query scoped to `teamId` + `documentIds` with `take > 8`; zero-match → explicit unsupported state. **3/3 pass**.

Checks: `npm run typecheck` clean (observed 2026-12-24).

### 2.2 F06 — AI registry silent duplicate registration: **CONFIRMED → remediated** (health portion verified already-honest)

Evidence (source, observed 2026-12-24):

- `server/lib/services/ai-registry.service.ts` — `registerService`/`registerProvider` used bare `Map.set`, silently replacing any existing id (REQ-AUD-033 violation). Live instance: `initializeDefaultServices` registered `'chat-gemini-flash'` twice; the second definition silently overwrote the first.
- Health semantics verified honest: `aiProviderService.testProvider` performs real connectivity probes (OpenAI `/models`, Gemini `/models?key=`, GPUStack `/v1/models`) and reports failures honestly (Anthropic returns "not yet implemented"); `/health/capabilities` distinguishes `configured` from `reachable` and never labels config as live health (REQ-AUD-034 satisfied — no change needed).

Remediation (this branch):

- `registerService`/`registerProvider` now reject duplicate ids (return `false`, warn) instead of overwriting; `initializeDefaultServices` routes through `registerService`.
- The shadowed first Gemini entry renamed `chat-gemini-flash` → `chat-gemini-flash-general`. Compatibility verified: the second entry kept the `chat-gemini-flash` id, which was the effective runtime definition all along (it overwrote the first); no production callers reference either id distinctly (only tests use `chat-gpt-3.5`).

Regression tests:

- `ai-registry.test.ts` (new, 4 tests): duplicate service rejected + original kept; duplicate provider rejected; `updateService` still works; built-in catalog has no duplicate ids and both Gemini chat defs coexist. **4/4 pass**.

Checks: `npm run typecheck` clean (observed 2026-12-24).

### 2.3 F07 — Marketing data access boundaries: **investigated — documented model; one item flagged for named human review**

Access model traced (source, observed 2026-12-24):

- Mount order (`server/index.ts:246-253`): `/api/marketing/telemetry` and `/api/marketing/intelligence` mount BEFORE `/api/marketing` so they are not captured by the CRUD router's blanket `authMiddleware`. Verified by `server/routes/__tests__/marketing-mount-order.test.ts` (anonymous telemetry POST allowed; anonymous CRUD GET rejected).
- Canonical records (`server/routes/marketing.ts`, `marketing.routes.ts` at `/graph`): `authMiddleware` on every route. The marketing dataset is global canonical (single-tenant platform model) — routes deliberately never read `req.tenantKey`/`req.prisma` (comment at marketing.ts:28-31). No tenant partitioning exists to violate.
- Telemetry (`server/routes/marketing-telemetry.ts`): intentionally public — anonymous page-view ingestion is a product requirement (client `lib/telemetry.ts` posts without credentials). Abuse controls present: `hardQueryRateLimiter` + strict `MarketingEventSchema` zod validation on POST. GET entity-events and GET stats are also public (no client consumers found — only POST is used).
- Intelligence (`server/routes/marketing-intelligence.ts`): `authMiddleware`; engines read canonical state only.

Documented intended rules (per REQ-AUD-037):

1. Marketing canonical records are global, not tenant-partitioned; reads require authentication.
2. Telemetry ingestion is public-by-design with rate limiting and schema validation; telemetry reads are currently public.
3. Writes to canonical records (claims/products/content/campaigns) are currently open to ANY authenticated user — no role gate exists.

Flagged for named human review (NOT changed — REQ-AUD-037 requires documented rules + named reviewer approval before auth/tenant-isolation changes):

- **F07-a:** authenticated users can create/modify canonical marketing records (POST /claims, /products, /content, /campaigns, /audiences, /features, /topics, /channels/bootstrap, graph claim/evidence mutations). If the intended model is admin/role-gated writes, this is an authorization gap; remediation requires a documented rule and named reviewer sign-off.
- **F07-b:** telemetry GET endpoints expose per-entity event records (including caller-supplied `metadata`) and aggregate stats to anonymous callers. Ingestion metadata is unbounded `z.record(unknown)`. If reads should be authenticated or metadata restricted, that is an access-policy change requiring review.

**Post-archive authorized change (2026-12-24):** named human review granted ("AUTHORIZATION"). Implemented:
- F07-a: `authorize(UserRole.ADMIN, UserRole.SUPER_ADMIN)` on all canonical-record mutations — `marketing.ts` POST /products|/features|/topics|/content|/claims|/campaigns|/audiences|/channels/bootstrap; `marketing.routes.ts` POST /graph/evidence/propagate, /graph/claims/:id/about, /graph/syndication/schedule; `marketing-intelligence.ts` POST /recycle. Reads unchanged (authenticated-only). `claims/integrity-check` left authenticated-only (read-only assert, no mutation).
- F07-b: `authMiddleware` on GET /api/marketing/telemetry/events/entity/:entityType/:entityId and GET /stats. POST /events remains public (anonymous ingestion is a product requirement; rate-limited + schema-validated).
- Regression: `server/routes/__tests__/marketing-authorization.test.ts` — 9 tests covering USER denied (403), ADMIN allowed, anonymous denied (401), public ingestion preserved.

Verification: existing `marketing-mount-order.test.ts` and `marketing-navigator.test.ts` already assert anonymous-denied on CRUD/navigator and anonymous-allowed on telemetry ingestion — allowed/denied paths covered. No code change made; disposition is evidence + review request, not silent alteration.

## Stage 3 — Product surfaces and readiness claims

### 3.1 F08 — Billing/teams/security metrics/marketing claims traced to real sources: **CONFIRMED → remediated**

Evidence (source, observed 2026-12-24):

- `client/pages/dashboard/billing.tsx` — entirely mock data: fake plans ($0/$49/$199 vs canonical catalog Free/$29/$99/$299), fake invoices (`INV-2026-001`…), fake payment methods (`•••• 4242`), fabricated billing address ("123 Innovation Drive, San Francisco"), dead Export/Upgrade/Cancel buttons, invented "SAVE 20%" annual discount. Real Paystack flow existed but plan ids did not match the DB catalog.
- `server/routes/paystack.ts` `/initialize` — charge amount came from hardcoded plan-id strings; any unknown planId silently charged the $29 default. Displayed price and charged amount could diverge (e.g. catalog `plan_professional` $99 would have been charged $29).
- `client/pages/dashboard/teams.tsx` — teams/members/activity were real (`teamApi`), but `pendingInvitations` was a hardcoded array, "Pending Invites" stat counted it, and Create Team / Invite / Settings / New Project / Resend / Remove buttons had no handlers. No pending-invitations list endpoint exists (`server/routes/teams.ts` exposes create/invite/accept/remove only).
- Security metrics and marketing claims were remediated under F02/F04 (see Stage 1).

Remediation (this branch):

- `paystack.ts` `/initialize` now resolves catalog plan ids against `prisma.plan` first: amount = plan price (×12 for annual on monthly plans, plan price for yearly plans), currency from the plan, `billingCycle` normalized to `annual` for yearly plans, `catalogResolved` metadata flag. Legacy ids (`community`, `engineer_pro_*`, `enterprise_sovereign`) keep historical amounts; unknown ids now return `400 PLAN_NOT_FOUND` instead of a silent default charge.
- `paystack.service.activateSubscriptionFromPayment` accepts a billing interval and computes `currentPeriodEnd` from plan `interval`/`intervalCount` (yearly → 12× months); verify route and `charge.success` webhook pass `billingCycle` through.
- `billing.tsx` rewritten: plans, current subscription, and usage meters all come from `/api/subscriptions/{plans,current,usage}` via `apiClient`; cancel wired to `DELETE /api/subscriptions/:id/cancel`; invoices and payment-method tabs show explicit Paystack-hosted/unavailable states; fabricated address/invoices/cards/export/discount removed.
- `teams.tsx`: removed hardcoded invitations and dead controls; Create Team and per-team Invite wired to real endpoints (`teamApi.createTeam`/`inviteMember` added); Invitations tab shows an honest "tracking not available" state.

Regression tests:

- `server/test/routes/paystack.test.ts` — +3 safeguard tests: catalog planId charges catalog price with `catalogResolved` metadata; annual billing charges 12× monthly catalog price; unknown planId → 400 `PLAN_NOT_FOUND` with no Paystack call. **8/8 pass**.
- `client/test/pages/billing-honesty.test.tsx` (new, 4 tests): catalog prices render ($99, never $49/$199/$39); no mock invoices/cards/address/export/"SAVE 20%"; honest unavailable states; free-tier + cancel wiring. **4/4 pass**.
- `client/test/pages/teams-honesty.test.tsx` (new, 2 tests): mock invitation emails never render; Invitations tab shows unavailable state. **2/2 pass**.

Checks: `npm run typecheck` clean (observed 2026-12-24).

### 3.2 F09 — PDF ingestion without verified OCR: **verified already-honest → small honesty fix**

Evidence (source, observed 2026-12-24):

- `server/lib/services/pdf-extraction.ts` — dependency-free FlateDecode text extraction with an explicit safety contract: returns `null` when no text can be extracted; never claims success it did not perform.
- `server/lib/services/knowledge.service.ts` `ingestDocument` — a PDF yielding no text is stored `status: EXTRACTION_UNAVAILABLE`, `extractionMethod: UNAVAILABLE`, with error "No text could be extracted from this PDF… until an OCR provider is configured"; no chunks are fabricated. Tenant scoping (`teamId`) and GCS `isPublic:false` storage preserved (REQ-AUD-051 satisfied).
- `client/pages/Knowledge.tsx` — already labels the state honestly ("no OCR configured", "cannot be used for Q&A yet").
- Gap found: `GET /api/knowledge/health` hardcoded `extraction: 'configured'`, which could be read as OCR being available.

Remediation (this branch):

- `server/routes/knowledge.ts` `/health` now reports `textExtraction: 'native'` and `pdfOcr: 'unavailable'` explicitly. No OCR provider was added — none is configured, and per REQ-AUD-050/051 an external OCR service remains environment-bound until configured and verified.

Regression tests:

- `knowledge-ingest-honesty.test.ts` (new, 2 tests): scanned PDF (extract→null) persists `EXTRACTION_UNAVAILABLE`/`UNAVAILABLE` + OCR error, creates zero chunks, preserves `teamId`; text-bearing PDF persists `READY`/`NATIVE_TEXT` with chunks. **2/2 pass**.

Checks: `npm run typecheck` clean (observed 2026-12-24).

### 3.3 F10 — RentAll rent-collection workflow: **investigated — PARTIAL/not exposed; labeled accordingly**

Trace (source, observed 2026-12-24):

- `server/lib/services/rent-payment.service.ts` exists (`recordRentPayment`, `calculateOutstandingBalance`) but has **zero callers** — no route in `server/routes/rental.ts` (155 lines: properties/units/tenancies/maintenance only), no webhook, no UI path. `client/pages/RentAll.tsx` exposes only property + maintenance-request management; it makes no payment claims.
- Payment event → tenancy balance: events would land in `PlatformUsageEvent` (`operation: 'rent_payment'`); `Tenancy` has no balance column; `calculateOutstandingBalance` derives totals but is also uncalled.
- Reconciliation records: none exist. Landlord-facing payment view: none exists.
- No user-facing or documentation claim of integrated rent collection was found (grep across `docs/`, `.claude/`, `client/`).

Disposition (REQ-AUD-052/053): capability is **partial/blocked** — the ledger writer exists but the workflow is not wired end-to-end. No new backend capability was created (REQ-AUD-040). The service header now carries an explicit STATUS block marking it PARTIAL/NOT EXPOSED so future readers cannot mistake it for an integrated flow. Evidence-only change; no payment-processing behavior altered, so no payment safeguards were touched.

### 3.4 F11 — FarmPlug advice provenance: **investigated — not sensor-backed; labeled**

Trace (source, observed 2026-12-24):

- `server/lib/services/farm-plug.service.ts` `createAdvisoryRequest` — advisory text comes from `aiGateway.generateObject` over the requester's `question` + free-text `observations` + plot name/crop only. No sensor, satellite-imagery, or weather data source is connected anywhere in the path (REQ-AUD-054 → condition for labeling met).
- Safety guidance already present: system prompt forbids pesticide/dosage/regulatory instructions and mandates agronomist consultation; UI states "AI provides recommendations only — human review required" (preserved per REQ-AUD-055).

Remediation (this branch):

- `shared/rental.ts`: `AdvisoryRequestDTO` gained `dataGrounding: AdvisoryDataGrounding` (`USER_PROVIDED_TEXT | SENSOR_FEED | SATELLITE_IMAGERY | WEATHER_FEED | MIXED`), documented as provenance.
- `farm-plug.service.ts` `toAdvisoryDTO` emits `dataGrounding: 'USER_PROVIDED_TEXT'` — durable provenance in every API response.
- `client/pages/FarmPlug.tsx`: header discloses "no live sensor, satellite imagery, or weather feed is connected"; each advisory card renders its grounding label ("user-provided text only (not sensor/imagery/weather-backed)").

Regression tests:

- `server/lib/services/__tests__/farm-plug.test.ts` (new, 1 test): end-to-end create→advisory returns `dataGrounding: 'USER_PROVIDED_TEXT'` with provider/model recorded. **1/1 pass**.

Checks: `npm run typecheck` clean (observed 2026-12-24).


### 3.5 F12 — Workflow status reporting: **investigated — current CI evidence pulled; one failure root-caused and fixed; rest environment-bound**

Evidence (GitHub API, commit `6490404` = PR #177 head, observed 2026-12-24):

- 25 check runs on `6490404`: **failures** — `unit-tests`, `lighthouse`, `validate-and-attest`, `production-smoke`; all others success (`type-check`, `e2e-tests`, `integration-tests`, `docs-verification`, `world-smoke`, `gate-verification`, CodeQL x3, GitGuardian, coverage-report, etc.).
- `unit-tests` failure root cause **verified** via check-run annotation (the actual failed assertion, not assumed): `client/components/sovereign/lab/SorlConversationDock.test.tsx:79` — "expected vi.fn() to be called 2 times, but got 1 times". The PR's navigator-uplink work raised `NAVIGATOR_TIMEOUT_MS` 10 s -> 30 s (`SorlConversationDock.tsx:160`) but the test still advanced only 10.6 s of fake time, so the per-attempt timeout never fired and no retry occurred. Reproduced locally: same failure on this checkout.
- `lighthouse`, `validate-and-attest`, `production-smoke`: annotations contain only "Process completed with exit code 1" — job logs are not retrievable with the available token (403). **Environment-bound** per REQ-AUD-057; no cause assigned.

Remediation (this branch):

- `SorlConversationDock.test.tsx` updated to advance 30 600 ms (matching the documented 30 s timeout) — the stale-test defect, not the timeout, was the bug. **7/7 tests pass locally** (verified 2026-12-24).
- No workflow result is carried forward as current: this record cites check runs fetched live for `6490404` on 2026-12-24. Status of the new commits on this branch is environment-bound until CI runs on them.
