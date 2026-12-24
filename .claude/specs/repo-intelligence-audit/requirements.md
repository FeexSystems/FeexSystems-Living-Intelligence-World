# Repository Intelligence Audit Remediation — Requirements

**Status:** draft
**Updated:** 2026-12-24

## 1. Purpose

This specification defines requirements for verifying and remediating the findings in the attached *FeexSystems Repo Intelligence Audit — Review & Agent Playbook*. The audit is a starting point, not proof of current behavior. Current source, tests, repository history, and available live evidence are authoritative.

The work shall prevent user-facing screens and API responses from presenting unsupported states as verified, persisted, compliant, relevant, or live. It shall also improve the product and release gaps identified by the playbook, without claiming that an unverified feature is complete.

## 2. Scope

### 2.1 In scope

- Re-establish current repository and test evidence before remediation.
- Verify each finding against current source and record whether it is present, already resolved, not applicable, or blocked by unavailable evidence.
- Address F01–F08 where current evidence confirms the reported issue.
- Review F00b, the OMNI/MCP execution-governance parity concern, and remediate it if a real authorization gap is confirmed.
- Investigate and address F09–F12 according to evidence and the applicable product, security, and release constraints.
- Add regression checks for confirmed code defects and keep the relevant audit and readiness records accurate.
- Produce all seven Stage 4 catalogue documents listed in REQ-AUD-065, using current verified evidence for every claim.

### 2.2 Out of scope

- Blindly applying illustrative snippets from the audit without reviewing the current implementation.
- Treating the audit's historical commit, CI statements, PR status, file counts, or example data as current evidence.
- Claiming compliance, production readiness, provider connectivity, data integration, or end-to-end workflows without evidence that supports the claim.
- Changing authorization or tenant-isolation behavior without a documented authorization model and appropriate human review.
- Deploying, publishing, or changing production data as part of implementation.

## 3. Definitions

- **Ground truth:** current repository state or live evidence that can be reproduced and cited.
- **Fabricated state:** a success, verification, confidence, compliance, or persistence claim that is not supported by a real check or canonical record.
- **Mock data:** placeholder or hardcoded values presented in a production surface as if they describe live customer or system state.
- **Finding status:** one of `open`, `closed`, `no_change_needed`, `blocked`, or `not_applicable`, with evidence and date recorded.
- **Evidence record:** a test result, source reference, workflow result, API response, or other reproducible artifact that supports a finding's status.

## 4. Requirements

### 4.1 Baseline and evidence

- **REQ-AUD-001 (Precondition):** Before remediation begins, the team shall record the checked-out commit, branch, working-tree state, and repository file inventory.
- **REQ-AUD-002 (Precondition):** The team shall run the repository's applicable baseline typecheck and tests, record their commands and outcomes, and distinguish failures that existed before remediation from new failures.
- **REQ-AUD-003 (Event-driven):** WHEN GitHub CLI access and credentials are available, the team shall retrieve current workflow-run and pull-request state from GitHub and record the retrieval time and results. IF access is unavailable, the team shall record the check as environment-bound and shall not infer a workflow result or PR state.
- **REQ-AUD-004 (Ubiquitous):** Each finding shall be checked against current source before changes are made. A finding that is absent shall be marked `no_change_needed` with a source or commit reference; a finding that cannot be checked shall be marked `blocked` with the missing evidence stated.
- **REQ-AUD-005 (Ubiquitous):** The team shall not use code examples in the audit as patches unless the current file confirms the described behavior and the patch fits the existing contracts and authorization model.
- **REQ-AUD-006 (Ubiquitous):** Each closed code finding shall have a regression test or a documented reason why a test is not feasible. The test shall exercise the reported failure path, not only a successful path.

### 4.2 P0 trust and integrity findings

- **REQ-AUD-010 (Event-driven — F01):** WHEN evidence content or metadata cannot be fetched, the Evidence Explorer shall show an unavailable or unverified state. It shall not synthesize artifact content, counts, hashes, provenance, or a verified state as if they came from the evidence service.
- **REQ-AUD-011 (Event-driven — F01):** WHEN the Evidence Explorer displays a verified state, that state shall be based on actual content and a successful integrity check using the correct hash algorithm and canonical hash representation. A mismatch shall be distinct from unavailable data.
- **REQ-AUD-012 (Event-driven — F02):** WHEN no current security scan record supports a dashboard metric or compliance badge, the security dashboard shall show an explicit no-data or unavailable state. It shall not show hardcoded assurance scores, vulnerability counts, or compliance claims as current results.
- **REQ-AUD-013 (Event-driven — F02):** WHEN a scan-backed security value is shown, the UI shall identify its source and scan time, and only show compliance claims that a real, relevant scan or record supports.
- **REQ-AUD-014 (Event-driven — F03):** IF agent persistence fails, the agent-creation API shall return a failure response and shall not return HTTP 201 or an object that implies the agent was saved.
- **REQ-AUD-015 (Ubiquitous — F03):** Agent creation shall preserve the existing authentication, ownership, validation, and response contracts. Any change to tenant or owner assignment shall follow the current authorization model and shall not be inferred from the audit's illustrative snippet.
- **REQ-AUD-016 (Event-driven — F04):** WHEN a marketing claim has no canonical evidence record, its UI shall not present a fabricated confidence value, verification timestamp, evidence hash, or verified status. It shall show an explicit unverified state or omit the unsupported claim.
- **REQ-AUD-017 (Ubiquitous — F04):** Marketing claim data presented as canonical shall come from a real source with traceable evidence. If no suitable service or endpoint exists, the implementation shall not invent one or imply that a proposed endpoint is already available.

### 4.3 Execution authorization parity

- **REQ-AUD-020 (Precondition — F00b):** Before relying on OMNI or MCP execution controls, the team shall inspect the current execution paths, profile definitions, approval checks, and audit records for both systems.
- **REQ-AUD-021 (Event-driven — F00b):** IF OMNI execution profiles lack an explicit approval gate equivalent in intent to the MCP registry's default-deny executable control, the system shall reject unapproved execution before any workspace action occurs.
- **REQ-AUD-022 (Ubiquitous — F00b):** Any confirmed execution authorization change shall use the project's established identity, workspace, approval, and audit model. It shall not authorize a profile based only on prompt text or a client-supplied claim.
- **REQ-AUD-023 (Ubiquitous — F00b):** The team shall add tests that show unapproved execution is denied and approved execution follows the existing authorized path. If no gap exists, the finding shall be marked `no_change_needed` with evidence.

### 4.4 P1 commercial and governance findings

- **REQ-AUD-030 (Event-driven — F05):** WHEN knowledge retrieval returns multiple candidate chunks, it shall rank results using query relevance rather than creation time alone. It shall reuse an existing relevant scorer where possible and preserve tenant scoping.
- **REQ-AUD-031 (Event-driven — F05):** IF semantic retrieval is unavailable or not configured, retrieval shall use a clearly defined lexical or other available relevance method, or return an explicit no-result state. It shall not imply semantic ranking occurred when it did not.
- **REQ-AUD-032 (Ubiquitous — F05):** Retrieval tests shall show that a relevant older chunk can rank ahead of a newer unrelated chunk, while preventing cross-tenant results.
- **REQ-AUD-033 (Ubiquitous — F06):** The AI service registry shall not silently replace a service definition when a duplicate identifier is registered. Duplicate identifiers shall be rejected or reported clearly.
- **REQ-AUD-034 (Event-driven — F06):** WHEN a service health check is labelled healthy, it shall represent a real provider connectivity check. Configuration-only checks shall be labelled as configuration status, not live health.
- **REQ-AUD-035 (Ubiquitous — F06):** Registry and health-check changes shall preserve the provider-neutral AI contract and existing provider fallback behavior. Legacy identifiers shall only be changed after their callers and compatibility requirements are verified.
- **REQ-AUD-036 (Ubiquitous — F07):** Marketing data reads shall apply every documented tenant and product filter. A caller shall not receive or modify records outside its authorized tenant or role.
- **REQ-AUD-037 (Precondition — F07):** Before changing marketing route authorization, the team shall document the intended access rules for canonical records, tenant workspaces, and telemetry. A named human reviewer shall approve changes to tenant isolation or authorization before merge.
- **REQ-AUD-038 (Event-driven — F07):** WHEN telemetry data is read, the route shall enforce the access policy established for that data. Public ingestion, if retained, shall have explicit input validation and abuse controls appropriate to the existing system.
- **REQ-AUD-039 (Event-driven — F08):** WHEN a production UI surface has no live data source for a value, it shall show an explicit loading, empty, unavailable, or not-configured state instead of plausible mock customer data.
- **REQ-AUD-040 (Ubiquitous — F08):** Billing, team invitations, security metrics, and marketing claims shall each be traced to the real data source or explicitly marked as unavailable. This requirement does not require creation of new backend capabilities unless separately specified and approved.
- **REQ-AUD-041 (Ubiquitous — F08):** Any check for mock data markers shall distinguish intentional test fixtures and demo content from production runtime data so that the check does not create false failures or hide real mock values.

### 4.5 P2 readiness findings

- **REQ-AUD-050 (Event-driven — F09):** WHEN a PDF contains little or no extractable native text and OCR capability is in scope and available, ingestion shall use a verified OCR path or report a clear unsupported/unavailable result. It shall not silently claim successful text ingestion when no text was extracted.
- **REQ-AUD-051 (Ubiquitous — F09):** OCR changes shall preserve document access controls and tenant scoping. Any external OCR service shall be treated as environment-bound until its configuration and data handling are verified.
- **REQ-AUD-052 (Precondition — F10):** Before describing RentAll rent collection as integrated, the team shall trace the payment event through tenancy balance updates, reconciliation records, and the landlord-facing view using current code and tests or live evidence.
- **REQ-AUD-053 (Event-driven — F10):** IF any link in the rent-payment workflow is missing, the system's documentation and user-facing claims shall describe the capability as partial or blocked. Changes to payment processing shall preserve existing billing safeguards and require focused tests.
- **REQ-AUD-054 (Precondition — F11):** Before describing FarmPlug advice as sensor-, imagery-, or weather-grounded, the team shall verify a real data source is connected and traceable in the advice path.
- **REQ-AUD-055 (Event-driven — F11):** IF no such data source is connected, FarmPlug shall label its advice and provenance to make clear that it is not sensor-backed. Existing safety guidance shall remain in effect.
- **REQ-AUD-056 (Event-driven — F12):** WHEN workflow status is reported, it shall come from current CI evidence for the relevant commit or branch. The system shall not carry forward blank or stale workflow results as current failures or successes.
- **REQ-AUD-057 (Event-driven — F12):** WHEN a workflow failure is investigated, the team shall inspect the actual failed job or log before assigning a cause. Any workflow that cannot be checked shall be listed as environment-bound, not assumed green or red.

### 4.6 Remediation tracking and documentation

- **REQ-AUD-060 (Ubiquitous):** The remediation record shall list every finding F01–F12 and conditional finding F00b with status, evidence, date, and any related change or pull request reference when one exists.
- **REQ-AUD-061 (Event-driven):** WHEN a customer-facing value or badge changes because of remediation, the change record shall state what users now see and why. It shall not silently downgrade a claim.
- **REQ-AUD-062 (Ubiquitous):** Documentation created from the audit shall describe verified current capabilities, not repeat unverified audit prose. Each API or architecture statement shall be checked against current routes, contracts, and imports.
- **REQ-AUD-063 (Ubiquitous):** Readiness status shall distinguish implemented, partial, blocked, unverified, and verified capabilities. No readiness row shall cite the original audit as its only evidence.
- **REQ-AUD-064 (Ubiquitous):** The scope shall be split into independently reviewable findings or stages where practical. Changes that touch auth, tenant isolation, security controls, billing, shared contracts, database schema, or more than five files shall follow the repository's spec and review gates before implementation.
- **REQ-AUD-065 (Ubiquitous):** Stage 4 shall produce all seven catalogue documents under `docs/`: `FEEXSYSTEMS-SERVICE-CATALOGUE.md`, `FEEXSYSTEMS-FEATURE-MATRIX.md`, `FEEXSYSTEMS-API-CATALOGUE.md`, `FEEXSYSTEMS-ARCHITECTURE-MAP.md`, `FEEXSYSTEMS-COMMERCIAL-READINESS.md`, `FEEXSYSTEMS-REMEDIATION-PLAN.md`, and `FEEXSYSTEMS-LLM-SERVICE-MAP.md`. Each document shall use current verified evidence from the repository and applicable Stage 0–3 checks. The original audit may guide investigation, but shall not be the sole evidence for any stated capability, API, architecture, readiness status, or remediation outcome. Any unverified statement shall be labelled as unverified or omitted.

## 5. Verification and acceptance

The work is acceptable only when all applicable conditions below are met:

1. Baseline evidence records the current commit and working-tree state, inventory, and locally available typecheck and test results.
2. Each finding has a current-source disposition. No finding is closed solely because a patch was made.
3. Each changed defect has a focused regression check that exercises the reported failure path.
4. Applicable typecheck, targeted tests, and build checks pass for changed code. Failures are fixed or reported; they are not hidden by weakening checks.
5. Security and tenant-boundary changes have the documented authorization model and named human review described above.
6. Customer-facing claims and fallback states do not present fabricated or unsupported data as verified, live, persisted, compliant, or evidence-backed.
7. Environment-bound checks, including live provider, database, external OCR, GitHub, and CI access, are reported separately and are not represented as locally verified.
8. Remediation and readiness records match the evidence observed during implementation.
9. All seven Stage 4 catalogue documents exist under `docs/`, cite current verified evidence for their claims, and label or omit unverified statements.

## 6. Dependencies and constraints

- The attached audit playbook supplies candidate findings and suggested verification paths. Its descriptions and snippets are not authoritative implementation instructions.
- Existing project architecture, API contracts, route mounts, tests, and current authorization rules take precedence over examples in the audit.
- External services and credentials may not be available in the local environment. Their status must be marked environment-bound where applicable.
- This requirements draft does not authorize implementation. Design and task planning follow only after this requirements document is reviewed and explicitly approved.
