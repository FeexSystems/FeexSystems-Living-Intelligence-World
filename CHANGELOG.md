# Changelog

All notable changes to the FEEXSYSTEMS Living Intelligence World platform will be documented in this file.

## [unreleased]

### Added

- Initial CHANGELOG creation for the FeexSystems repository
- OMNI Agentic IDE specification package under `.claude/specs/omni-agentic-ide/` (spec-only)
- Dedicated `EvidencePanel` Omni visualizer with a traceable Evidence Fabric ledger
- Contract-level component guard (`isOmniComponent`) for model-proposed UI directives
- Persistent Omni IDE workspace shell at `/omni`: explorer panel, editor surface with dirty/save state, console dock (Terminal/Tests/Problems/Build/Output/Git Diff) and tabbed agent cockpit, backed by a Zustand workspace store (gate 1)
- `OmniWorkspace` / `OmniWorkspaceFile` Prisma models with migration `20261210000000_omni_workspaces`
- Authenticated workspace API under `/api/omni/workspaces` (create/list/inspect/tree/read/bounded-write/patch/stop/run) with owner scoping, idempotent create, path-traversal protection, content-hash conflict detection and bounded find/replace patching (`PATCH /:id/files`, unique-context edits, optimistic concurrency via `expectedSha256`)
- `POST /api/omni/workspaces/:id/run` submits allowlisted E2B validation profiles (`repo-read`, `repo-test`, `repo-build`) bound to the workspace's pinned repo/SHA via the existing durable `ExecutionJob` fabric; repo/ref are derived server-side and `workspaceId` is recorded on the job; per-user daily run budget (50/day, `BUDGET_EXCEEDED` → 429) enforced on top of the existing one-active-job concurrency cap
- Agentic coding tasks (gate 3 slice): `OmniTask`/`OmniPatchArtifact`/`OmniWorkspaceEvent` models + migration, typed `OmniTaskPlan` contract (`shared/omni-tasks.ts`), and `/api/omni/tasks` API — plan generation via the AI gateway with honest heuristic fallback, approval gate, step-wise execution of allowlisted coding tools (list/read/search/write/patch/run-profile), unified-diff patch artifacts for review, per-workspace single-active-task enforcement, and a replayable per-workspace event log (`GET /:id/events?after=`) plus SSE tail (`GET /:id/stream`, reconnect via sequence ids)
- IDE cockpit wiring: workspace provisioning from the header (real `/api/omni/workspaces` records), Plan/Approvals/Activity cockpit tabs backed by the tasks API — plan steps, approval actions, live event tail and patch-artifact diffs
- Task retry (`POST /api/omni/tasks/:id/retry` + cockpit RETRY action): FAILED tasks re-enter the same plan; `workspace.apply_patch` is idempotent on replay — skips re-application when an identical artifact exists and the file still matches the post-patch hash (`skipped: "idempotent-replay"`)
- Agent roster binding (G3.2): plan steps are stamped with registered agent ids from `.agents/feex-command/agents.registry.json` via `owns_paths` matching; `assignedRole`/`reviewerRole` become distinct roster ids; `task.agents_bound` event records the binding
- Repository context bundles (G3.3): `OmniTask.contextBundle` persists a provenance-labelled bundle — canonical World Model project facts, workspace file inventory, and bounded excerpts of plan-referenced files; a compact planner context (World Model + tree) feeds plan generation
- Governed multi-agent collaboration (gate 4): task dependencies (`dependsOnTaskIds` → `BLOCKED` status, unblock on all-accepted, fail on dep failure), write-path ownership arbitration (disjoint plans may run in parallel, `run_profile` is workspace-wide), per-user concurrency budget (3 running), cockpit Agents tab with roster bindings/owned paths/task states
- MCP governance (gate 5): plugin/connector registrations are durable and owner-scoped (`owner_id`/`tenant_id` on `mcp_plugins`/`mcp_connectors`, migration `20261214000000_mcp_governance`), audited via `writeAuditLog`, and `/tools/execute` takes identity from the auth token only; tool catalog/runtime split — plugins/connectors are catalog-only and hard-rejected at invocation; per-tool risk class, scopes, rate limits and output ceilings; connector endpoints require https + `MCP_EGRESS_ALLOWLIST` and `authConfig` accepts `secretRef` references only; new `GET /mcp/catalog` and cockpit Tools tab
- Canonical project binding (gate 6): workspace creation validates `projectId` against `WorldModelProject` and auto-links by repository — workspaces can no longer bind to arbitrary or mismatched project identity; new authenticated `GET /api/omni/projects` returns canonical projects with the caller's workspace binding, and `GET /api/omni/projects/by-repo/:repository/dependencies` exposes the World Model relationship graph for change-impact navigation
- Project governance policies (G6.2): `OmniProjectPolicy` model (migration `20261215000000_omni_project_policies`) + `/api/omni/projects/:projectId/policy` GET/PUT — per-user per-project run-profile allowlist and forced task approval, enforced server-side in `runValidation` (`PROFILE_DENIED` → 403) and `createTask` (policy-forced `AWAITING_APPROVAL`, including after dependency unblock)
- Workspace preview URLs (G6.4): `previewUrl`/`previewLastCheck` on `OmniWorkspace` (migration `20261216000000_omni_workspace_preview`), `PUT/GET /api/omni/workspaces/:id/preview` + `POST /:id/preview/verify` — https-only with loopback/link-local/metadata host blocking and per-hop redirect revalidation; verification records honest httpStatus/latency/error, never a fabricated healthy state; header shows PREVIEW link, verify status chip and SET PREVIEW flow
- Ecosystem regression matrix (G6.7): `omni-regression.matrix.test.ts` — 7 cross-service scenarios covering the full edit lifecycle (project→workspace→task→patch→accept with monotonic event replay), dependency unblock ordering, ownership isolation, policy gating, MCP catalog/runtime boundary, idempotent creation and preview verification honesty
- Project policy extensions (G6.2): `OmniProjectPolicy` gains `agentRoster` (registered-agent allowlist enforced during plan binding — disallowed suggestions are deterministically reassigned and recorded as `policyOverrides` in the `task.agents_bound` event; reviewers are drawn from the allowlist), `skills` (bounded skill identifiers) and `environmentTemplate` (`name` + `secretRefs` — secret-manager references only, never literal secrets; optional `defaultRunProfile`), migration `20261217000000_omni_project_policy_extras`; policy facts feed both the planner prompt context and the persisted task `contextBundle.projectPolicy` with `project-policy` provenance
- Scoped branch/PR publication (G6.5): `POST /api/omni/tasks/:id/publish` on ACCEPTED tasks creates `omni/task-*` branch + PR via the GitHub Git Data API (blobs→tree→commit→ref→pull), gated on `GITHUB_TOKEN` (contents:write + pull_requests:write) and file-integrity — every touched path must still match its latest patch-artifact hash or publish fails `PUBLISH_CONFLICT`; idempotent via `OmniTask.publishResult` (migration `20261218000000_omni_task_publish`), `task.published` event, cockpit Publish PR button + PR link. Merge/deploy remain entirely outside this surface — no merge endpoint exists; PRs go through normal CI/release controls (G6.6)
- Sandbox egress policy (G2.7): `OMNI_E2B_EGRESS` (`open` default | `restricted`) + `OMNI_E2B_EGRESS_ALLOWLIST` resolve to e2b SDK `network.allowOut` domain rules / `allowInternetAccess=false`; unknown mode values fail closed to restricted
- Durable execution queue (G2.8): Bull queue `omni-execution-jobs` enqueues `ExecutionJob`s on submit with a bounded 2s enqueue so Redis outages degrade to in-process execution; `processExecutionJob` claims rows atomically via `leaseOwner`/`leaseExpiresAt` (migration `20261219000000_execution_leases`) — expired-lease RUNNING rows are re-claimable, held leases refuse double-execution, stale QUEUED rows still reconcile to FAILED
- Task execution leases (G4.4): `OmniTask` gains `leaseOwner`/`leaseExpiresAt`; approve/retry atomically claim the task before RUNNING, `executePlan` renews per step and clears on terminal transitions, and orphan reconciliation fails RUNNING rows whose lease expired

### Changed

- Omni contract: `CommandCenterShell` added to `OmniComponentSchema` (was selectable by the director but rejected by validation)
- Omni service: model-proposed components are validated against the contract enum before use; invalid directives fall back to the heuristic with a trace entry
- Omni service: contract validation failures now return a typed `CONTRACT_VALIDATION_FAILED` partial response with an `ErrorStage` directive instead of emitting an invalid payload
- MCP tool registry: catalog-only tools (`get_metrics`, `graph_traverse`) are explicitly marked `implemented: false` and rejected at invocation; built-in tool arguments are validated and clamped; invocations are bounded by a 10s timeout
- A2A mesh: `grounded-qna` now calls retrieval services directly (the relative `fetch()` always threw in Node); `execution` agent responses report `accepted`/`executed: false` instead of echoing commands as if run

### Fixed

- MCP tool dispatcher passed the tool *name* to the handler switch (which expects handler ids), so every built-in tool silently returned `{ handler }`; now dispatches on `tool.handler`
- Omni `MetricsDashboard` no longer emits randomized values labelled `LIVE`; data points are real measured process RSS samples and the summary states their provenance
- Metrics dashboard UI: removed fabricated "2.4M EVENTS/SEC" counter and "SOC 2 TYPE II AUDITED" label; service health cards now show `UNKNOWN` instead of defaulting to healthy when `/health` data is absent

## [2.0.0] - 2026-09-14

### Added

- Full OpenAPI 3.0 specification (`docs/openapi.3.0.yaml`) with 50+ endpoints
- Swagger UI at `GET /api/docs`
- API Quick Reference (`docs/API_QUICK_REFERENCE.md`)
- Authentication system with Firebase JWT and mock auth support
- World Model endpoints: /projects, /graph, /evidence/*, /navigator
- Omni-Command orchestration with SSE streaming
- Admin dashboard endpoints: /metrics, /users, /audit-logs, /system-health
- Marketing CRUD endpoints under /api/marketing
- Usage tracking and bandwidth monitoring
- GitHub webhook integration with HMAC SHA-256 verification
- Non-blocking infrastructure initialization (invariant #3 compliance)
- WebGL dpr clamping `[1, 2]` for high-DPI display protection

### Changed

- Infrastructure initialization: database and Redis connections are non-blocking
- Authentication: legacy JWT endpoints removed; Firebase Auth is the single source of truth
- World Model: evidence verification gate added before anchoring commit SHAs

### Fixed

- Removed guaranteed-session fallback that minted hard-coded SUPER_ADMIN user on auth failure
- Fixed mock auth flow to require backend reachability for Google login in development
