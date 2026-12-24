# Repository Intelligence Audit Remediation — Tasks

**Status:** in-progress
**Updated:** 2026-12-24

## Execution rules

- This plan does not authorize code changes until the user approves this task document.
- Verify each finding against current source before deciding whether to change code.
- Record exact evidence, dates, status, and limits in the remediation record.
- Keep changes scoped to independently reviewable findings or groups.
- For auth, tenant isolation, security controls, billing, shared contracts, or database schema changes, pause for the required policy and human review.
- For each code change, add a focused regression test for the reported failure path, then run the applicable checks below.
- Mark a finding `closed` only after its required behavior is verified. Use `no_change_needed`, `blocked`, or `not_applicable` where evidence supports those outcomes.
- Do not mark parent tasks complete until every child task is complete.

## Stage 0 — Baseline and evidence map

- [x] **0.1** Record the current commit, branch, working-tree state, and repository file inventory. Record exact commands and output in the remediation record.
- [x] **0.2** Run `npm run typecheck` and `npm test` before remediation. Record exit status and distinguish pre-existing failures from later failures.
- [x] **0.3** Check available current GitHub workflow and pull-request evidence for the relevant commit or branch. Record retrieval time. If unavailable, mark it environment-bound.
- [x] **0.4** Locate current source, tests, routes, contracts, and documentation for F01–F12 and conditional F00b. Record evidence pointers and gaps; do not treat search hits as proof.
- [x] **0.5** Confirm access to the attached audit playbook text and capture its candidate claims as leads only. If it is not available for a specific claim, record the limit.
- [x] **0.6** Recheck whether the seven Stage 4 catalogue files already exist and whether their content is current. Do not overwrite verified useful material without review.

**Stage 0 gate:** Baseline and evidence map are recorded; no remediation finding is closed without current evidence.

## Stage 1 — Trust and execution controls

- [x] **1.1 — F01 Evidence Explorer** Trace evidence fetch, content rendering, metadata, hash algorithm and representation, and unavailable/mismatch states. Reproduce the reported issue or record `no_change_needed`/`blocked`. If changed, add failure-path tests for unavailable data, mismatch, and valid verification as applicable.
- [x] **1.2 — F02 Security dashboard** Trace every displayed metric and compliance badge to scan or canonical records. Check empty and unavailable states. If changed, add tests that prove unsupported values are not shown as current results.
- [x] **1.3 — F03 Agent persistence** Trace the create request, validation, ownership, persistence, and response on failure. Preserve authorization contracts. If changed, test persistence failure and the successful authorized path.
- [x] **1.4 — F04 Marketing claims** Trace claim data to canonical evidence and inspect confidence, timestamp, hash, and verification rendering. Do not add an endpoint unless current architecture and an approved requirement support it. If changed, test unsupported and evidence-backed states.
- [x] **1.5 — F00b OMNI/MCP authorization parity** Trace both execution paths, profile/registry controls, approval checks, identity, workspace boundary, and audit records. Record whether a real gap exists. If a gap exists, document the authorization model and obtain named human review before changing it. Test denial before workspace action and the approved path.

**Stage 1 gate:** Each item has an evidence-backed disposition. Any authorization change has policy documentation, focused tests, and named reviewer approval.

## Stage 2 — Retrieval, AI registry, and tenant boundaries

- [x] **2.1 — F05 Knowledge retrieval** Trace candidate selection, ranking, tenant scoping, and fallback behavior. Test that a relevant older chunk can outrank a newer unrelated chunk and that cross-tenant results are excluded. Label lexical fallback honestly if semantic retrieval is unavailable.
- [x] **2.2 — F06 AI registry and health** Trace duplicate registration behavior, health-check implementation, provider fallback, and legacy callers. Test duplicate handling and distinguish configuration status from real provider connectivity. Do not rename identifiers without compatibility evidence.
- [x] **2.3 — F07 Marketing access** Trace identity and authorization from middleware through routes, services, and queries for canonical records, tenant workspaces, and telemetry. Document intended access rules before edits. Obtain named human review for auth or tenant-isolation changes. Test allowed and denied access and validate public ingestion controls if applicable.

**Stage 2 gate:** Retrieval and service behavior are verified locally where possible. Authorization changes have documented rules and review. External connectivity is separately labelled environment-bound unless observed.

## Stage 3 — Product surfaces and readiness claims

- [x] **3.1 — F08 Mock or unavailable product data** Trace billing, team invitations, security metrics, and marketing claims from UI to data source. Replace unsupported production values with explicit loading, empty, unavailable, or not-configured states only where confirmed. Ensure mock-marker checks do not flag intentional fixtures. Add focused UI or service tests for changed paths.
- [x] **3.2 — F09 PDF text/OCR** Trace extraction and OCR behavior for text-bearing and image-only PDFs. If OCR is in scope and available, verify it. Otherwise report unsupported or unavailable; do not claim successful extraction without text. Preserve access controls and tenant scoping. Mark external OCR checks environment-bound unless verified.
- [x] **3.3 — F10 RentAll payment workflow** Trace payment event, tenancy balance updates, reconciliation records, and landlord-facing view in current code/tests or live evidence. If a link is missing, correct claims to partial or blocked. Any payment processing change requires focused safeguards tests.
- [x] **3.4 — F11 FarmPlug advice provenance** Trace advice inputs to real sensor, imagery, or weather sources and through to provenance. If no source is connected, label advice as not sensor-backed and preserve existing safety guidance.
- [x] **3.5 — F12 Workflow status** Trace status reporting to current CI evidence for the relevant commit or branch. Inspect actual failed job/log before assigning causes. Mark inaccessible CI evidence environment-bound.

**Stage 3 gate:** Product and readiness statements match verified data paths. No unavailable integration is presented as live or complete.

## Stage 4 — Required catalogue documents

- [ ] **4.1** Build the service inventory from verified service code and interfaces; create or update `docs/FEEXSYSTEMS-SERVICE-CATALOGUE.md`.
- [ ] **4.2** Map features to product surfaces and evidence; create or update `docs/FEEXSYSTEMS-FEATURE-MATRIX.md`.
- [ ] **4.3** Verify route mounts, handlers, schemas, and contracts; create or update `docs/FEEXSYSTEMS-API-CATALOGUE.md`.
- [ ] **4.4** Map verified components and flows, marking unknown edges; create or update `docs/FEEXSYSTEMS-ARCHITECTURE-MAP.md`.
- [ ] **4.5** Set commercial readiness from verified capabilities and dependencies; create or update `docs/FEEXSYSTEMS-COMMERCIAL-READINESS.md`.
- [ ] **4.6** Reconcile F01–F12 and F00b status, evidence, changes, and blockers; create or update `docs/FEEXSYSTEMS-REMEDIATION-PLAN.md`.
- [ ] **4.7** Trace model/provider adapters, registry, configuration, and callers; create or update `docs/FEEXSYSTEMS-LLM-SERVICE-MAP.md`.
- [ ] **4.8** Cross-check every catalogue claim against its cited current source or observed result. Label unverified claims or omit them. Confirm all seven paths exist.

**Stage 4 gate:** All seven catalogue files exist, use current evidence, and do not use the original audit as sole support for any claim.

## Stage 5 — Final verification and handoff

- [ ] **5.1** Run focused tests for changed logic and `npm run typecheck`.
- [ ] **5.2** If client or server code changed, run `npm run build`.
- [ ] **5.3** Run `npm run lint` and record whether any errors are new relative to baseline.
- [ ] **5.4** Run `npm test` at phase-final verification and compare with the recorded baseline. Fix failures introduced by the work; report pre-existing or environment-bound failures.
- [ ] **5.5** Reconcile every finding record with implementation, regression evidence, catalogue text, dates, and reviewer decisions.
- [ ] **5.6** Report verified outcomes separately from environment-bound or not-run checks. Do not claim deployment or live readiness.

**Stage 5 gate:** Applicable locally verifiable checks pass or have a clear failure report; no unsupported finding is marked closed; catalogue claims and finding statuses agree.

## Acceptance checklist

- [ ] Every finding F01–F12 and conditional F00b has a current-source disposition, evidence, date, and relevant change reference where one exists.
- [ ] Every changed code defect has a focused regression check for the reported failure path or a documented reason why a test is not feasible.
- [ ] Auth and tenant-boundary changes have documented rules and named human review.
- [ ] Applicable typecheck, focused tests, build, lint, and phase-final test checks are recorded.
- [ ] All seven Stage 4 catalogue documents exist under `docs/` and cite current verified evidence.
- [ ] Unavailable external checks are labelled environment-bound; unsupported claims are labelled or omitted.
- [ ] Final report separates verified outcomes from environment-bound outcomes.
