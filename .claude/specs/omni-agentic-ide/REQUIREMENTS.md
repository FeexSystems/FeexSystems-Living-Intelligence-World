# OMNI Agentic IDE — Requirements Specification

**Status:** draft  
**Updated:** 2026-12-10  

## 1. Scope

Transform the existing /omni command Stage into a persistent, repository-aware Agentic IDE for the entire FeexSystems ecosystem. Deliver a staged system using the current React/TypeScript frontend, Express backend, PostgreSQL/Prisma, World Model retrieval, FEEX ORCHESTRATOR PRIME, A2A/MCP boundaries, existing E2B Execution Fabric and Evidence Fabric.

### In scope
- Persistent workspace shell and editor experience.
- Canonical project/repository selection through the World Model.
- Workspace/file/symbol browsing and scoped editing.
- Structured plans and asynchronous agent tasks.
- Governed tool invocation and isolated execution.
- Git diff/patch generation, test/typecheck/build validation and independent review.
- Evidence-linked task history, cancellation and recovery.
- Human-controlled promotion to branch/PR and later release stages.
- Preservation of existing graph, evidence, metrics and other Omni Stage visualizers.

### Out of scope for initial delivery
- Direct editing on the user's physical machine.
- Automatic merge to main, force-push or deployment.
- Production credentials or unrestricted GitHub write tokens inside sandboxes.
- Automatic installation/execution of unreviewed third-party plugins or MCP servers.
- A new agent registry or replacement for PRIME.
- A second generic terminal or sandbox implementation.
- Unsupervised destructive database, payment, security or infrastructure operations.
- Claiming parallel agent execution before queue, concurrency, isolation and ownership guarantees are implemented.
- Full mobile IDE editing; mobile inspection and task steering are sufficient initially.

## 2. Functional requirements

### Project and workspace lifecycle

- **FR-001:** User can select a project by canonical World Model identity.
- **FR-002:** Omni resolves repository URL, allowed refs, base SHA and project metadata from canonical records and authorization policy.
- **FR-003:** User can create, inspect, stop and resume an isolated workspace where the chosen executor supports persistence.
- **FR-004:** Every workspace records owner/tenant, project, repository, pinned base SHA, branch/worktree identity, executor, provider sandbox ID, lifecycle status and timestamps.
- **FR-005:** Multiple workspaces for one project must remain isolated; workspace ownership and resource quotas are server enforced.
- **FR-006:** Workspace deep links restore selected project/session after authorization; no sensitive context is placed in query strings.

### Repository exploration and editing

- **FR-010:** User can browse a workspace-scoped file tree and search files.
- **FR-011:** User can read files at a pinned workspace revision.
- **FR-012:** User can edit files in client buffers and save changes through a server-authorized workspace API.
- **FR-013:** File operations reject traversal, absolute-path escape, symlink escape, disallowed file types and over-limit files.
- **FR-014:** User can view syntax-highlighted source, tabs, diagnostics, unsaved state and line/column.
- **FR-015:** User can inspect staged/unstaged diff and revert an unaccepted workspace edit.
- **FR-016:** Agent edits are applied as bounded patch artifacts; the UI shows affected paths and exact diff before acceptance.
- **FR-017:** Existing CodeViewer remains available for read-only code display; do not misrepresent it as an editable IDE.

### Planning and agent orchestration

- **FR-020:** User can ask Omni to inspect, explain, plan, edit, validate or review a selected project.
- **FR-021:** Omni resolves task context from World Model, source evidence and active workspace before planning.
- **FR-022:** Omni returns a typed task plan with task IDs, ordered steps, dependencies, acceptance criteria, agent assignment and required permissions.
- **FR-023:** PRIME remains the supervisory coordinator and uses the existing roster/register protocols.
- **FR-024:** Specialist assignments map to registered agents and their owned paths; proposed roles are not new agents until added through governed registry updates.
- **FR-025:** Concurrent agent work requires disjoint owned paths or explicit conflict coordination; two agents may not silently write the same file.
- **FR-026:** An agent may not review/approve its own consequential patch.
- **FR-027:** Each action and task can be paused/cancelled where the underlying executor supports it.
- **FR-028:** Failed work can be retried from a known checkpoint without duplicating non-idempotent side effects.

### Tools and execution

- **FR-030:** All coding tools use typed schemas and a central server-side policy decision.
- **FR-031:** Tools are classified by capability, scope, data sensitivity, side effect and risk.
- **FR-032:** Tool discovery is distinct from tool authorization; an advertised tool is not automatically executable.
- **FR-033:** Initial execution uses the existing /api/e2b boundary and its named profiles, not arbitrary client-supplied shell commands.
- **FR-034:** Add edit-capable workspace execution only through an explicit, reviewed execution profile and workspace API; do not widen current E2B commands by accepting raw LLM text.
- **FR-035:** Every execution job persists status, owner, profile, task reference, sandbox identity, timestamps, exit status, bounded output, digest and error classification.
- **FR-036:** User can inspect and cancel their own jobs; authorization scopes every lookup/mutation to the owner/tenant.
- **FR-037:** Add a durable worker/queue boundary before multi-instance production execution or parallel per-user jobs. The current E2B job service executes in-process and currently limits a user to one active job.
- **FR-038:** Results and artifacts from a sandbox are untrusted until validated.

### Git, validation and delivery

- **FR-040:** Workspace starts from a pinned commit SHA; branch names/refs are validated and canonicalized.
- **FR-041:** Tests, typecheck, lint and build execute as separately recorded validation runs using named profiles.
- **FR-042:** A validation report records command profile, environment/template identity, commit SHA, start/end time, exit code, output digest, truncation and result.
- **FR-043:** Agent-generated changes are returned as a patch and remain unaccepted until user or authorized reviewer acceptance.
- **FR-044:** PR creation requires explicit approval and a scoped server-side GitHub integration; no sandbox receives broad write credentials.
- **FR-045:** Merge, release and deploy remain separate actions with their own approval gates and existing repository CI requirements.

### Evidence and workspace UX

- **FR-050:** UI streams task events but persisted job/task records remain authoritative.
- **FR-051:** Every substantive completion claim links to repository revision, file paths, diff, run result or evidence record.
- **FR-052:** Actual, cached, fallback, unavailable, error and simulated data must be distinguishable.
- **FR-053:** Existing Omni v1 intent routes, Stage components, command input and /omni?q=... deep links remain supported during migration.
- **FR-054:** Persistent shell supports explorer, editor, agent cockpit, console and command dock without losing active task when switching panels.
- **FR-055:** User can inspect history and reconstruct plan, tool invocation, execution, validation and review events.

## 3. Non-functional requirements

- **NFR-001 Security:** Tenant and user isolation are enforced at every workspace, job, file and artifact operation.
- **NFR-002 Security:** No secrets are placed in browser bundles, source files, task prompts, sandbox logs or untrusted model context.
- **NFR-003 Security:** Sandbox workspace root, path validation, resource limits, timeouts, output caps, egress policy and cleanup are enforced server-side.
- **NFR-004 Safety:** High-risk or irreversible actions require explicit user approval with a human-readable scope preview.
- **NFR-005 Reliability:** Workspace/job states are persisted; disconnecting the browser must not silently lose an accepted job.
- **NFR-006 Reliability:** Idempotency keys protect job submission and safe retry operations.
- **NFR-007 Reliability:** Cancellation and orphan recovery are observable and tested.
- **NFR-008 Performance:** File explorer, log stream and editor remain responsive on repositories within declared limits.
- **NFR-009 Accessibility:** Core workflows are keyboard accessible and expose accessible names/focus states.
- **NFR-010 Compatibility:** Existing /omni route and v1 response contract remain usable until explicit migration.
- **NFR-011 Observability:** Job execution, tool usage, queue latency, sandbox lifecycle, cancellations and failures have structured, redacted telemetry.
- **NFR-012 Cost:** Per-user/per-tenant budgets, concurrency ceilings, maximum duration and sandbox cleanup are configurable.
- **NFR-013 Portability:** Execution provider is behind a provider-neutral adapter; E2B is the initial configured provider, not the canonical workspace model.
- **NFR-014 Evidence:** Metrics and statuses are based on actual measurements. Do not emit random proxy numbers and label them LIVE.

## 4. Approval policy

| Operation | Default policy |
|---|---|
| Read World Model, repo metadata and scoped source | L0 read permission |
| Generate plan, explanation or patch proposal | L1 prepare permission |
| Write within disposable workspace | L2, explicit workspace write grant |
| Run named tests/typecheck/build | L2, policy-approved profile |
| Add/remove dependencies or execute install scripts | L2 elevated; disclose scripts/network and isolation |
| Access external account or connected tool | Tool-specific grant and scope |
| Create branch or pull request | Explicit approval and server-side limited credential |
| Merge, deploy, delete production data or mutate billing | Separate explicit human approval; never model-only |

## 5. Status and evidence semantics

Use canonical states from existing models where available. At minimum, distinguish:
- Task: CREATED, PLANNING, READY, RUNNING, BLOCKED, AWAITING_APPROVAL, REVIEWING, SUCCEEDED, FAILED, CANCELLED.
- Workspace: CREATING, READY, BUSY, STOPPING, STOPPED, EXPIRED, FAILED.
- Validation: PENDING, RUNNING, PASSED, FAILED, TIMED_OUT, UNAVAILABLE.
- Evidence status: VERIFIED, CACHED, FALLBACK, UNAVAILABLE, ERROR, SIMULATED.

Do not label a process-memory proxy as production health, a queued task as running, a returned patch as applied, or a model assertion as a verified test result.
