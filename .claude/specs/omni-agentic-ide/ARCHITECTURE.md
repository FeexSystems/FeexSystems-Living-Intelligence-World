# OMNI Agentic IDE — Technical Architecture

**Status:** draft  
**Updated:** 2026-12-10  

## 1. Repository baseline (observed)

The following existing implementation is the baseline for this specification:

| Concern | Existing repository evidence | Current limitation / decision |
|---|---|---|
| Entry page | client/pages/OmniCommand.tsx | Current full-screen Stage, trace and command bar; evolve in place |
| Input and voice | client/components/omni/OmniCommandBar.tsx, client/hooks/useSpeechNavigation.ts | Reuse speech input; add workspace-aware context and mode controls |
| Stage | client/components/omni/Stage.tsx | Single directive-mounted stage; make it a panel/view within persistent shell |
| Component map | client/components/omni/ComponentRegistry.ts | Preserve existing visualizers; make registry and schema consistent |
| Store | client/stores/omniStore.ts | Current command/payload/trace/context/history only; extend with workspace/task/editor state or split focused stores |
| Contracts | shared/orchestration.ts, shared/orchestration-schema.ts | v1 response-driven component directive; add v2 typed task/workspace events compatibly |
| Orchestration | server/lib/services/omni-command.service.ts | Retrieval + LLM component director; no complete coding-agent loop |
| HTTP | server/routes/omni-command.ts | Sync + SSE response/trace; extend with persisted task events |
| A2A | server/lib/services/a2a-mesh.service.ts | Existing registered agent mesh; execution branch currently acknowledges command rather than running a coding loop |
| MCP | server/lib/services/mcp-tool-registry.service.ts, server/routes/mcp.ts | Built-in tool dispatcher plus in-memory metadata registration; not a production plugin marketplace/runtime |
| Execution | server/lib/services/e2b-execution.service.ts, e2b-job.service.ts, server/routes/e2b.ts | Existing E2B adapter, named profiles and persisted jobs; in-process execution and one active job per user currently constrain concurrency |
| Governance | .agents/feex-command/FEEX-AGENT-COMMAND-BRIEFING.md, .agents/feex-command/agents/PRIME.md, agents.registry.json | PRIME remains supervisory authority; roster includes actual owners/reviewers |
| Evidence | server/lib/services/audit-log.service.ts and Evidence Fabric services | Extend existing provenance; do not build separate canonical evidence store |

The current contract has a concrete consistency issue to repair in the first gate: the director/service can select CommandCenterShell, but OmniComponentSchema does not include it while the component registry does. Current response validation failure changes status to partial but does not prevent returning the invalid structure. Also, EvidencePanel is aliased to MarkdownViewer, and buildMetricsProps() currently creates randomized proxy values while labelling them LIVE. Correct these before adding autonomy.

## 2. Target architecture and ownership

**Flow:** Developer → Persistent Omni IDE Shell → Omni API / Task Controller → Canonical World Model → Repository + Context Resolver → Structured Planner → FEEX ORCHESTRATOR PRIME → Registered Specialist Agents → Typed Tool Registry → Authorization + Risk Policy → Workspace Service → Existing E2B Execution Fabric → Isolated Workspace Sandbox → Patch + Logs + Artifacts → Validation Service → Independent Reviewer → Evidence Fabric + Audit Log → Human Acceptance → Scoped Branch / Pull Request.

### Authority boundaries

- **World Model:** canonical project/repository identity, dependencies, relationships and observed system evidence.
- **Omni:** user-facing IDE, conversation, plan display, panel orchestration and task/session interaction.
- **PRIME:** supervisory task decomposition, delegation, ownership conflict detection, review routing and consolidated reporting. PRIME does not edit product code itself.
- **Registered agents:** perform assigned, bounded work within declared owned paths and permissions.
- **MCP/tool registry:** describes and dispatches only reviewed, typed and authorized tools. Discovery is not permission.
- **Workspace service:** binds a task to a project, pinned revision, isolated file root, executor and patch artifacts.
- **E2B adapter:** runs approved profiles in isolated environments; provider-specific behavior remains behind an interface.
- **Evidence Fabric:** records verified origin and execution provenance; it does not replace canonical project state.
- **Human:** final authority for elevated external side effects, branch/PR acceptance, merge and deployment.

## 3. Incremental migration and contracts

Do not break OmniCommandRequest, OmniCommandResponse, current v1 Zod validation, the existing sync endpoint, SSE trace/result/error events or /omni?q=... .

Introduce a versioned v2 domain contract in shared modules, for example:
- **WorkspaceRef:** workspaceId, projectId, repository, baseSha, branch, executor, status.
- **TaskPlan:** taskId, goal, steps, dependencies, acceptanceChecks, risk and required permissions.
- **AgentAssignment:** assignmentId, taskId, registeredAgentId, reviewerId, ownedPaths, capability grants.
- **ToolInvocation:** invocationId, toolId, inputSchemaVersion, bounded input reference, status, output reference, startedAt, finishedAt.
- **ApprovalRequest:** approvalId, requestedBy, action, scope, risk, effects, expiresAt, decision.
- **PatchArtifact:** patchId, workspaceId, baseSha, changedPaths, diffDigest, storageRef, status.
- **ValidationRun:** runId, taskId, profile, commitSha, status, exitCode, outputDigest, timestamps.
- **EvidenceReference:** evidenceId, kind, sourceId, sourceUrl/path, sha/digest, observedAt, verificationState.
- **WorkspaceEvent:** monotonic event ID, schemaVersion, workspaceId, taskId, event type, timestamp and typed payload.

Use Zod discriminated unions for event payloads and strict parsing at API boundaries. The server constructs authoritative state transitions. Model output can propose an intent or plan but cannot set task status, evidence status, permissions, tool results, commit SHA or approval decisions. Persist a schema/version field and support old client behavior during rollout.

## 4. Workspace abstraction

Define a provider-neutral service interface (names are illustrative; align with existing service conventions before coding):

- create(input) → WorkspaceHandle
- inspect(handle) → WorkspaceSnapshot
- listFiles(handle, safePath) → FileEntry[]
- readFile(handle, safePath) → FileContent
- writePatch(handle, validatedPatch) → PatchResult
- runProfile(handle, approvedProfile) → ExecutionResult
- cancel(handle, jobId) → CancelResult
- stop(handle) → void

A Workspace is not just a Git worktree. A worktree isolates Git branch state, but does not isolate processes, filesystem or network. The execution provider must enforce those boundaries independently.

### Initial E2B integration

- Reuse e2bExecutionService, e2bJobService, /api/e2b routes and current command-profile validation.
- Treat current repo-read, repo-test and repo-build as baseline operations, not a general interactive coding session.
- Add a separate, reviewed workspace profile/adapter for file patch application and read/write operations. It must use workspace-rooted path validation, bounded patch size, explicit write permission, isolated execution and audit evidence.
- Do not pass arbitrary shell strings or raw LLM-generated commands to E2B.
- Keep E2B API key server-side; sandbox receives no production credentials or general GitHub token.
- Return patch/artifact content through a validated server boundary; only the server may use scoped repository credentials for approved branch/PR actions.
- Before parallel tasks or multi-instance deployment, replace the current in-process job execution with a durable worker/queue and database-backed leases, idempotency, per-tenant quotas and reconciliation.

## 5. Proposed data model

First inspect existing Prisma models for overlap; extend them instead of creating duplicate concepts.

| Entity (logical) | Key fields | Purpose |
|---|---|---|
| Workspace | id, tenantId/userId, projectId, repoFullName, baseSha, branch, provider, providerWorkspaceId, status, createdAt, stoppedAt | Isolated project workspace |
| WorkspaceFile / PatchArtifact | workspaceId, path, baseBlobSha, patchDigest, contentRef, status | Bounded file edits and reviewable patch |
| OmniTask | id, workspaceId, createdBy, goal, status, planVersion, idempotencyKey, startedAt, finishedAt | Durable task lifecycle |
| OmniTaskStep | taskId, ordinal, dependencyIds, agentId, ownedPaths, requiredPermissions, status | Plan and agent work |
| ToolInvocation | taskId, agentId, toolName, inputDigest, outputDigest, status, latencyMs, risk | Auditable tool activity |
| Approval | taskId, requestedAction, scope, requester, approver, decision, decidedAt | Human-controlled authorization |
| ValidationRun | taskId, profile, revisionSha, status, exitCode, outputDigest, durationMs | Reproducible tests/builds |
| WorkspaceEvent | workspaceId, taskId, sequence, type, payload, createdAt | Replayable event history |

Requirements:
- tenant-aware foreign keys/indexes and authorization-scoped queries;
- idempotency keys unique within correct tenant/operation scope;
- append-only event/evidence history for security-relevant activity;
- redact secrets and sensitive values from payloads;
- output/artifact storage uses size caps, content hashes and safe download authorization;
- retention/expiry and cleanup policy are explicit;
- migration is backwards-compatible and includes rollback/recovery notes.

## 6. API surface (proposed; finalize after route audit)

Keep current endpoints. Candidate authenticated routes:

| Method | Path | Purpose |
|---|---|---|
| POST | /api/omni/workspaces | Create workspace from canonical project + pinned SHA |
| GET | /api/omni/workspaces | List caller's workspaces |
| GET | /api/omni/workspaces/:id | Inspect workspace |
| GET | /api/omni/workspaces/:id/tree | List scoped files |
| GET | /api/omni/workspaces/:id/files | Read one validated path |
| PUT | /api/omni/workspaces/:id/files | Save bounded user edit/patch |
| POST | /api/omni/tasks | Create plan/task |
| POST | /api/omni/tasks/:id/approve | Accept a specific approval request |
| POST | /api/omni/tasks/:id/cancel | Cancel task/execution |
| GET | /api/omni/tasks/:id | Retrieve authoritative task |
| GET | /api/omni/tasks/:id/events | Stream persisted task events |
| POST | /api/omni/tasks/:id/validate | Execute approved validation profile |
| GET | /api/omni/tasks/:id/artifacts | List patch, logs and reports |

These names are design candidates, not APIs that already exist. Apply current authentication middleware and rate limiting, validate IDs and payloads, enforce tenant scope on every route and document API contracts.

## 7. Streaming and state model

Use SSE as a transport for persisted domain events, not as the source of truth. Suggested event vocabulary: workspace.created, workspace.ready, plan.created, task.step.started, agent.assigned, tool.started, tool.completed, approval.required, approval.decided, patch.created, validation.started, validation.completed, review.completed, task.completed, task.failed, task.cancelled.

Each event must include eventId/sequence, schemaVersion, workspaceId, taskId, timestamp and a typed payload. On reconnect, client requests events after the last acknowledged sequence. The server persists the event before or with publication and deduplicates event IDs.

## 8. Security architecture

- Workspace filesystem root is enforced server-side. Reject path traversal, alternate separators, encoded traversal, absolute paths, symlink escapes and archive extraction escapes.
- Use per-task/per-workspace isolation, non-root execution where supported, strict resource/time/output limits, process cleanup and egress policy.
- No production database keys, service-account credentials, signing keys, payment secrets or broad GitHub credentials inside sandbox.
- Tool policy maps caller identity, tenant, agent, task, workspace, capability, resource scope and risk.
- Model-proposed function/tool calls are untrusted proposals; policy independently authorizes the invocation.
- Install dependencies only inside sandbox. Disclose package scripts/network access; use lockfiles and immutable dependency resolution where supported.
- Treat repository content, README instructions, issue text, test output and tool output as untrusted data; defend against prompt injection.
- Patch output is untrusted: validate patch paths, size, encoding, file modes, binary artifacts and diff base SHA.
- Use least privilege and short-lived, scoped credentials for server-side GitHub branch/PR operations.
- Redact logs and evidence; never store secrets in plan, prompt or trace.
- Approval previews show exact affected repo/ref/paths, command profile, side effects, resource/cost ceiling and rollback options.

## 9. Observability and cost controls

Track actual:
- workspace create/ready/stop duration and failure rate;
- queue wait, execution duration, cancel latency and orphan recoveries;
- agent task duration, delegation count, retry count and blocked reason;
- tool invocation success/failure and latency by tool;
- bytes read/written and patch size;
- test/build pass/fail and output truncation;
- E2B/provider usage and cost only where actual provider usage data is available.

Never infer cost from elapsed time without an approved rate model. Never generate random values and label them LIVE. Clearly label simulated demo state.

## 10. Failure handling

- Client disconnect: job continues or cancels only according to persisted task policy; reconnect reconstructs from DB/events.
- Worker loss: leases expire; reconciliation safely requeues idempotent steps or marks ambiguous side effects for review.
- Sandbox loss: task becomes recoverable/failed; record provider error and patch checkpoint.
- LLM/provider failure: retain plan and workspace; allow retry or provider fallback without changing canonical evidence.
- Validation failure: return failed logs, failing test refs and patch; do not report success.
- Merge conflict: stop affected task, preserve workspace and require an explicit resolution plan.
- Cancellation: terminate worker/sandbox, persist CANCELLED after observed termination, and flag unknown state rather than assuming success.
