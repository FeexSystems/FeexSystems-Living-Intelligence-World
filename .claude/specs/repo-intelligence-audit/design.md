# Repository Intelligence Audit Remediation — Design

**Status:** draft
**Updated:** 2026-12-24

## Overview

This design turns the approved requirements into an evidence-led audit and remediation plan. The audit playbook gives candidate findings. It does not prove current behavior. The team must check each finding against current source, tests, contracts, and available live evidence before choosing a change.

The work will separate evidence gathering from remediation. It will avoid claims that a feature is live, connected, compliant, or complete unless the evidence supports them. It will also produce all seven required Stage 4 catalogue documents from checked evidence.

This document defines the proposed approach. It does not authorize implementation. Implementation stays paused until the tasks document is approved through the repository’s spec workflow.

## Architecture

### System architecture

The work uses the repository and available runtime evidence as inputs. A finding register records what was checked and what the evidence supports. Confirmed defects may lead to scoped source and test changes. Stage 4 catalogue documents use the finding register and verified source references as their evidence base.

```mermaid
graph TD
    A[Approved requirements] --> B[Audit playbook findings]
    C[Current source and contracts] --> D[Evidence checks]
    E[Tests and local command results] --> D
    F[Live or external evidence] --> D
    B --> D
    D --> G[Finding register]
    G --> H{Disposition}
    H -->|Confirmed defect| I[Scoped remediation and regression test]
    H -->|No change needed| G
    H -->|Blocked or not applicable| G
    I --> J[Focused and project checks]
    J --> G
    G --> K[Seven Stage 4 catalogues]
    C --> K
    J --> L[Final evidence report]
    K --> L
```

### Data flow

```mermaid
flowchart LR
    A[Finding] --> B[Locate source routes contracts and tests]
    B --> C[Reproduce or falsify reported behavior]
    C --> D[Record evidence and limits]
    D --> E{Decision}
    E -->|Defect confirmed| F[Scoped code and regression test]
    E -->|No change needed| G[Document evidence-backed disposition]
    E -->|Evidence missing| H[Mark blocked or environment-bound]
    F --> I[Run focused checks]
    I --> J[Update finding record]
    G --> J
    H --> J
    J --> K[Update affected catalogue entries]
```

A repository reference can show that code exists. It cannot by itself prove that an external provider is connected, a deployed workflow succeeds, or live data is current. The evidence record must state what kind of evidence was observed and what it cannot prove.

## Components and Interfaces

### 1. Evidence collector

- **Responsibilities:** Record repository identity, working-tree state, inventory, relevant source references, test outcomes, and external-check limits.
- **Inputs:** Approved requirements, audit findings, current repository, available credentials and services.
- **Outputs:** Dated evidence entries with exact command or observation and result.
- **Boundary:** Do not infer remote state from local configuration or old audit statements.

### 2. Finding register

- **Responsibilities:** Track each finding F01–F12 and conditional F00b through investigation, decision, remediation, and verification.
- **Inputs:** Evidence collector results and focused checks.
- **Outputs:** Finding status, rationale, source references, change references, dates, and reviewer details.
- **Boundary:** A finding cannot be closed because a patch exists. Closure needs evidence that the required behavior is met.

### 3. Remediation and regression checks

- **Responsibilities:** Apply the smallest change for a confirmed defect and test the reported failure path.
- **Inputs:** Confirmed finding, applicable requirement, current contracts, authorization model.
- **Outputs:** Scoped code change and focused regression test, or documented no-change/block decision.
- **Boundary:** Do not change tenant or authorization behavior without a documented policy and named human review. Do not add a new backend capability unless the approved requirements and current architecture support it.

### 4. Catalogue writer

- **Responsibilities:** Produce the required seven Stage 4 documents from the finding register and current verified source.
- **Inputs:** Verified route, service, feature, architecture, AI-routing, and readiness evidence.
- **Outputs:** The seven required Markdown files under `docs/`.
- **Boundary:** Do not use the original audit as the only evidence for a claim. Label unverified statements or omit them.

### 5. Verification and handoff

- **Responsibilities:** Run applicable local checks, compare results with baseline, reconcile finding statuses, and report limits.
- **Inputs:** Changes, tests, finding register, catalogue documents.
- **Outputs:** Verified outcomes and separately labelled environment-bound or not-run outcomes.
- **Boundary:** No deployment or production data change is included.

## Data Models

These are design-time record shapes for the audit work. They do not add application database tables or API contracts.

### Finding record

```ts
interface FindingRecord {
  id: "F00b" | `F${string}`;
  status: "open" | "closed" | "no_change_needed" | "blocked" | "not_applicable";
  checkedAt: string;
  summary: string;
  sourceReferences: string[];
  evidence: EvidenceEntry[];
  decisionReason?: string;
  changeReferences?: string[];
  reviewer?: string;
  environmentLimits?: string[];
}

interface EvidenceEntry {
  kind: "source" | "test" | "command" | "api" | "live" | "workflow";
  reference: string;
  observedAt: string;
  outcome: string;
  limits?: string[];
}
```

The exact storage format for these records will be set in the approved task plan. The design does not assume a new database, service, or automated evidence system.

### Evidence relationship

```mermaid
classDiagram
    class FindingRecord {
      id
      status
      checkedAt
      summary
      decisionReason
      reviewer
    }
    class EvidenceEntry {
      kind
      reference
      observedAt
      outcome
      limits
    }
    class CatalogueEntry {
      title
      status
      evidenceReferences
      limits
    }
    FindingRecord "1" --> "many" EvidenceEntry : supported by
    FindingRecord "1" --> "many" CatalogueEntry : summarized in
```

### Catalogue evidence convention

Each catalogue entry must include a concise claim, status, repository or observation reference, and verification limit. Use `implemented`, `partial`, `blocked`, `unverified`, or `verified` where suitable. A `verified` label must say what was verified; it must not imply production verification unless that was observed. Distinguish implemented code, configured services, enabled paths, live-verified behavior, and proposed work.

## Business Process

### Finding investigation and disposition

```mermaid
flowchart TD
    A[Select finding] --> B[Inspect current source tests and contracts]
    B --> C[Run focused reproduction or falsification check]
    C --> D[Record observed evidence and limits]
    D --> E{Does evidence confirm a defect?}
    E -->|No| F[Record no change needed or not applicable]
    E -->|Evidence unavailable| G[Record blocked or environment-bound]
    E -->|Yes| H[Check authorization and contract constraints]
    H --> I{Human review required?}
    I -->|Yes| J[Document policy and obtain named review]
    I -->|No| K[Make scoped change and failure-path test]
    J --> K
    K --> L[Run focused checks]
    L --> M{Checks support required behavior?}
    M -->|Yes| N[Close finding with evidence]
    M -->|No| O[Fix or report unresolved status]
```

### Stage sequence

1. **Stage 0 — Baseline and evidence map:** Record commit, branch, working-tree state, inventory, applicable baseline typecheck and tests, and current evidence locations. No product code changes.
2. **Stage 1 — Trust and execution controls:** Investigate F01–F04 and conditional F00b. Trace evidence integrity, security values, agent persistence, marketing evidence, and OMNI/MCP authorization paths.
3. **Stage 2 — Retrieval, AI registry, and tenant boundaries:** Investigate F05–F07. Trace ranking and fallback behavior, registry and health semantics, and marketing data access.
4. **Stage 3 — Product surfaces and readiness claims:** Investigate F08–F12. Trace product data, OCR, RentAll payment flow, FarmPlug data provenance, and workflow status evidence.
5. **Stage 4 — Catalogue documents:** Create or update all seven specified documents from evidence gathered in Stages 0–3. Recheck each statement against its reference.
6. **Stage 5 — Final verification and handoff:** Run applicable checks, reconcile statuses and catalogue claims, and separate verified outcomes from environment-bound checks.

Each stage must stop if its evidence gate fails. Work on later stages must not turn an unresolved claim into an assumed fact.

## Required Stage 4 documents

1. `docs/FEEXSYSTEMS-SERVICE-CATALOGUE.md` — service responsibilities, interfaces, dependencies, and evidence status.
2. `docs/FEEXSYSTEMS-FEATURE-MATRIX.md` — features by surface, with evidence and limits.
3. `docs/FEEXSYSTEMS-API-CATALOGUE.md` — current routes and contracts checked against mounts, handlers, and schemas.
4. `docs/FEEXSYSTEMS-ARCHITECTURE-MAP.md` — verified components and data/control flows, with unknown edges marked.
5. `docs/FEEXSYSTEMS-COMMERCIAL-READINESS.md` — readiness based on verified capabilities and dependencies, not a blanket launch claim.
6. `docs/FEEXSYSTEMS-REMEDIATION-PLAN.md` — finding statuses, evidence, decisions, changes, and blockers.
7. `docs/FEEXSYSTEMS-LLM-SERVICE-MAP.md` — model and AI routing checked against adapters, registry, configuration, and callers. Configuration alone does not prove provider connectivity.

The existence and contents of these paths must be checked again when Stage 4 begins. Any claim without current evidence must be labelled unverified or omitted.

## Error Handling

- **Source or test path not found:** Record the search scope and mark the finding blocked or not applicable only when evidence supports that status. Do not treat a failed broad search as proof of absence.
- **Reproduction does not match the audit:** Record the current behavior and evidence. Mark `no_change_needed` only when the applicable requirement is met.
- **Persistence or service failure:** Preserve the real failure response. Do not return success-shaped values or fabricated fallback data.
- **Hash mismatch:** Show mismatch separately from unavailable evidence. Do not label unavailable content as verified.
- **Missing credentials or external service:** Mark the check environment-bound. Do not infer healthy, failed, connected, or disconnected state without evidence.
- **Authorization ambiguity:** Pause the affected change. Document the intended access policy and obtain named human review before proceeding.
- **Regression check failure:** Keep the finding open. Fix the cause or report the failure; do not weaken the test to pass.
- **Catalogue evidence conflict:** Prefer current source, contracts, tests, and observed results over older prose. Record the conflict and update the catalogue wording.

## Testing Strategy

Run the smallest check that covers each change:

- Add a focused regression test for each confirmed code defect. It must exercise the reported failure path, not only a successful path.
- For F01, cover unavailable data and integrity mismatch; cover a valid verification path where the implementation supports it.
- For F02 and F04, check that unsupported states do not appear as verified or current claims.
- For F03, test persistence failure and the authorized success path.
- For F00b and F07, test denied and allowed paths where access behavior changes. Require documented policy and named review for auth or tenant-boundary changes.
- For F05, test relevance ordering and tenant isolation.
- For F06, test duplicate registration and accurate health-state labels.
- For F08–F12, test each changed product or workflow path and avoid claiming live integration from a local test alone.
- Run `npm run typecheck` for TypeScript changes.
- Run `npm run build` when client or server code changes.
- Run `npm run lint` and compare new errors with the baseline.
- Run `npm test` at phase-final verification as required by the project DoD.
- For documentation-only work, check file presence, links/references, and consistency against current source; do not claim code behavior was tested.
- Record external or live checks as environment-bound when access is unavailable.

Do not weaken checks to make them pass. Compare all results with the baseline captured before remediation.

## Design decisions and open limits

- **Evidence before patching:** This follows REQ-AUD-001 through REQ-AUD-006 and prevents the audit from being treated as current proof.
- **No assumed new backend:** This follows REQ-AUD-017 and REQ-AUD-040. Add services or endpoints only if approved requirements and current architecture support them.
- **Separate security review:** This follows REQ-AUD-015, REQ-AUD-022, and REQ-AUD-037. Authorization changes require a documented model and named human review.
- **Catalogue generation after findings:** This follows REQ-AUD-062 through REQ-AUD-065 and keeps documentation tied to current evidence.
- **Unknown environment state remains unknown:** Live provider, database, OCR, payment, GitHub, and CI checks may need credentials or external access. The team must mark these limits rather than infer results.
- **Evidence record storage:** The requirements specify record contents, but not a dedicated application format. The task plan must choose a simple repository artifact or existing documentation location without adding a new backend.
