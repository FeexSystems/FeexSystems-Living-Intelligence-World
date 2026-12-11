# OMNI Agentic IDE — Acceptance and Verification Plan

**Status:** draft  
**Updated:** 2026-12-10  

## 1. Acceptance matrix

| ID | Scenario | Required observation / evidence |
|---|---|---|
| AT-001 | Open existing /omni route | Existing route loads; no regression to current Stage |
| AT-002 | Existing deep link | /omni?q=... restores and runs query once |
| AT-003 | Project resolution | Project, repository and base SHA match World Model record |
| AT-004 | Create workspace | Authenticated owner receives workspace ID, pinned SHA and isolated provider ID |
| AT-005 | File tree | Only files inside authorized workspace are listed |
| AT-006 | Read file | File bytes correspond to pinned workspace revision |
| AT-007 | Path traversal rejection | Absolute path, encoded traversal, alternate separators and symlink escapes rejected |
| AT-008 | Edit file | Bounded patch applies only to allowed workspace path |
| AT-009 | Diff review | Exact base SHA, changed paths and diff content visible before acceptance |
| AT-010 | Tool authorization | Unknown/ungranted tool rejected before execution |
| AT-011 | Named test run | Actual command profile, exit code, logs and output digest persisted |
| AT-012 | Failed test | Task stays failed/blocked; no green completion state |
| AT-013 | Sandbox timeout | Job reaches timeout/terminal state, resource cleanup observed |
| AT-014 | Cancel job | Cancellation is persisted and sandbox termination confirmed or marked uncertain |
| AT-015 | Browser disconnect | Reconnect restores task from persisted record/event sequence |
| AT-016 | Retry | Idempotency avoids duplicate side effects; retry starts from known state |
| AT-017 | Agent ownership | Overlapping file ownership is rejected or serialized |
| AT-018 | Reviewer separation | Reviewer ID differs from agent that made consequential patch |
| AT-019 | Approval boundary | Branch/PR/merge/deploy cannot proceed on model assertion alone |
| AT-020 | Tenant isolation | User A cannot list/read/write User B's workspaces, files, jobs or artifacts |
| AT-021 | Evidence provenance | Report links exact commit, path, patch digest, validation run and reviewer |
| AT-022 | Telemetry accuracy | No random or placeholder values labelled LIVE |
| AT-023 | MCP security | Registry catalog does not imply tool authorization; tenant checks enforced |
| AT-024 | Visual workspace | Explorer, editor, cockpit, console and command dock remain usable/responsive |
| AT-025 | Existing Stage views | Graph, evidence, metrics, Markdown and Command Center behavior remains accessible |
| AT-026 | Voice input | Supported browsers submit final transcript; denied/unsupported states are clear |
| AT-027 | Event replay | SSE reconnect with last event ID resumes without losing or duplicating state |
| AT-028 | Cleanup/retention | Expired/stopped sandboxes and artifacts follow explicit lifecycle and retention policy |

## 2. Required automated suites

### Unit
- Zod contract and event discriminated-union validation.
- Workspace path, symlink and patch validators.
- Tool registry authorization and schema validation.
- Task state transitions, approval policy and idempotency.
- Executor adapter timeout/output/redaction/cleanup behavior.
- Agent ownership and review-separation rules.

### Integration
- Tenant isolation for workspace, task, job, file and artifact routes.
- Prisma persistence and migrations.
- Durable queue lease, retry, cancellation and worker reconciliation.
- E2B provider adapter mocked tests plus opt-in live smoke (no secrets in test output).
- Evidence/audit event persistence and redaction.

### Playwright
- /omni and deep-link regression.
- Project/workspace creation and switching.
- Editor tabs and unsaved buffer behavior.
- Agent plan and event streaming.
- Diff display, approval preview and cancel flow.
- Panel collapse/responsive behavior.
- Existing visualizer regression.

### Security
- Path traversal and symlink escape.
- IDOR and tenant boundary.
- Prompt injection in repository and tool output.
- Secret redaction.
- Sandbox network egress and credential non-exposure.
- Untrusted archive/patch handling.
- Rate limit, budget and concurrency exhaustion.
- CSRF/auth/session policy consistent with existing application conventions.

## 3. Release gates

- **R0 Contract correctness:** all response/event payloads validate; invalid model output cannot mount arbitrary components or transition task state.
- **R1 Read-only workspace:** project/commit/file tree/read are scoped, verified and tenant-isolated.
- **R2 Controlled write:** bounded patch is applied in disposable workspace, exact diff visible and rollback demonstrated.
- **R3 Execution:** named validation jobs persist and have tested timeout/cancel/cleanup.
- **R4 Agent loop:** plan → assignment → tool calls → patch → validation → independent review → human acceptance.
- **R5 Parallel agents:** durable queue, ownership and isolation guarantees pass under concurrency.
- **R6 External delivery:** scoped PR generation is approval-gated; branch protection and CI remain intact.
- **R7 Ecosystem:** authorized projects resolve through canonical registry and retain project-specific policy.

## 4. Non-negotiable stop conditions

Stop the gate and report a blocker if:
- workspace/tenant ownership cannot be proven;
- sandbox receives production credentials or broad repository write credentials;
- a model instruction can bypass tool policy;
- raw shell strings can be submitted directly from the client/model;
- patch paths can escape the workspace;
- job state is lost on browser/process disconnect;
- a failed/unknown validation is displayed as successful;
- a task can approve its own consequential patch;
- CI state is not terminal or required checks are failing;
- a proposed change violates existing World Model, Evidence Fabric or PRIME authority boundaries.

## 5. Evidence format

For each acceptance claim, capture:
- repository and branch;
- exact commit SHA;
- task/workspace/job ID where applicable;
- file paths and diff digest;
- test command and actual exit status;
- concise output excerpt or artifact reference;
- observation timestamp;
- independent reviewer and decision.

The specification PR itself is documentation-only. Its acceptance requires links to all package files, all reference assets, a validated base SHA and a clean reviewable PR diff. It does not claim runtime acceptance.
