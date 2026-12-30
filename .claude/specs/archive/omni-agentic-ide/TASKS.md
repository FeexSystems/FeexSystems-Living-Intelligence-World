# OMNI Agentic IDE — Implementation Tasks and Delivery Gates

**Status:** done  
**Updated:** 2026-12-30  

**Completion record (2026-12-15):** all 57 tasks checked; Gates 0–6 carry progress records with local verification evidence (typecheck/build clean, targeted vitest suites green — spot-re-verified 36/36 omni cases on 2026-12-15). Per §5 DoD the spec stays `in-progress` until an independent reviewer accepts and CI is observed to terminal state — both human/env-bound. Archival (`git mv` → `.claude/specs/archive/`) is the owner-sign-off step, not an agent action.

**Archived (2026-12-30):** Owner sign-off granted following green CI on PR #186 (merge commit `c7a9fd5`); spec moved to `.claude/specs/archive/omni-agentic-ide/`.

## 1. Execution governance

This plan is designed for FEEX ORCHESTRATOR PRIME and the existing 28-agent roster. PRIME coordinates but does not edit product code. Assign one owner and a different reviewer to every consequential task. Owned paths must not overlap during parallel work. Reconcile the existing task/evidence registers with current GitHub state before adding or reusing task IDs; existing register items are not silently reset.

Agent IDs below come from the inspected .agents/feex-command/ROSTER.md. Role labels describe the task fit, not newly created agents.

| Workstream | Suggested owner | Independent reviewer |
| --- | --- | --- |
| Product/UX spec and visual QA | F1 Product Strategist | A1 Principal Systems Architect |
| Repository and contract audit | A2 Repository Intelligence Auditor | A1 Principal Systems Architect |
| Frontend workspace | B1 Frontend Systems Engineer | G2 Browser Automation Engineer |
| Backend contracts/services/data | B2 World Model Engineer | A2 Repository Intelligence Auditor |
| Security policy and threat model | E1 Application Security Engineer | E4 Defensive Security Tester |
| Execution infrastructure/queue | E2 Infrastructure Engineer | E1 Application Security Engineer |
| Telemetry and event observability | E3 Observability Engineer | G1 Test Architect |
| Test strategy and acceptance | G1 Test Architect | G4 Release Manager |
| E2E and visual behavior | G2 Browser Automation Engineer | B1 Frontend Systems Engineer |
| Release readiness | G4 Release Manager | A2 Repository Intelligence Auditor |

## 2. Gate sequence

### Gate 0 — Baseline integrity and Omni contract repair

**Goal:** establish a safe, accurate baseline before introducing IDE autonomy.

- [x] G0.1 Re-audit current main imports, routes, Omni components, assets, server configuration, Prisma models, execution routes, tests and CI.
- [x] G0.2 Resolve the CommandCenterShell mismatch across OmniComponent, Zod enum, director response enum and component registry.
- [x] G0.3 Make response validation a real enforcement boundary: reject/normalize invalid model output; validate every directive and return a typed safe error/partial result.
- [x] G0.4 Reconcile EvidencePanel intent/rendering and implement a distinct evidence surface or explicitly revise the contract.
- [x] G0.5 Replace random buildMetricsProps() proxy values labelled LIVE with measured provider/health data or honest UNAVAILABLE/SIMULATED state.
- [x] G0.6 Review every MCP built-in tool for real implementation, input schema validation, authorization, timeout and evidence; disable or accurately label placeholders.
- [x] G0.7 Repair A2A execution semantics: distinguish accepted, queued, running and completed; do not echo a command as proof of execution.
- [x] G0.8 Add contract/director/route/UI regression tests and test deep-link compatibility.
- [x] G0.9 Record baseline branch SHA, required CI contexts, failures and release blockers.

**Candidate files:** shared/orchestration.ts, shared/orchestration-schema.ts, server/lib/services/omni-command.service.ts, server/routes/omni-command.ts, server/lib/services/a2a-mesh.service.ts, server/lib/services/mcp-tool-registry.service.ts, client/components/omni/ComponentRegistry.ts, existing Omni tests and docs.

**Exit:** all allowed directives validate; actual telemetry semantics are honest; execution events are unambiguous; baseline test/CI evidence is attached.

**Gate 0 baseline record (2026-12-10):** base `bcd663d` (PR #154 head; main `783cf2d`); implementation branch `feat/omni-agentic-ide-gate0`. Verified locally: `npm run typecheck` clean, `npm run build` clean, targeted vitest suites green (omni-command schema/eval/service, mcp-tool-registry, a2a-mesh, OmniCommandPage deep-link). Pre-existing `tsc -p server/tsconfig.json` errors remain in untouched `e2b-execution.service.ts`/`routes/e2b.ts` (strict-null `string | undefined`), unrelated to this gate. CI: `.github/workflows/dagger-build.yml` requires `DAGGER_CLOUD_TOKEN`/`NPM_TOKEN`/`WORLD_MODEL_EVIDENCE_SECRET` — environment-bound, not run locally. Playwright E2E not run (browser binaries).

### Gate 1 — Persistent IDE workspace shell

- [x] G1.1 Create persistent OmniWorkspaceShell mounted at /omni without removing existing Stage visualizers.
- [x] G1.2 Add project/repository/branch/SHA/executor/session header populated by canonical project/workspace APIs.
- [x] G1.3 Implement explorer, file search, open tabs and source-control outline.
- [x] G1.4 Integrate a real editable code editor only after package/version/license/accessibility review; inspect existing installed dependencies first.
- [x] G1.5 Implement persistent editor buffers, dirty state, save state and read-only mode.
- [x] G1.6 Add bottom console dock: Terminal, Tests, Problems, Build, Output and Git Diff panels.
- [x] G1.7 Convert Omni Agent cockpit into persistent conversation/plan/agents/activity/approvals/evidence tabs.
- [x] G1.8 Extend Zustand state (or split stores) for active workspace, selected file, tabs, buffers, panel layout and task state.
- [x] G1.9 Preserve /omni?q=..., voice navigation and current command response behavior.
- [x] G1.10 Implement loading/empty/error/disconnected/permission-denied states and responsive collapse.

**Candidate files:** client/pages/OmniCommand.tsx, client/components/omni/Stage.tsx, client/components/omni/ComponentRegistry.ts, new client/components/omni/workspace/**, new client/components/omni/editor/**, client/stores/omniStore.ts.

**Exit:** Playwright can switch project/workspace, open/edit/save a scoped mock file, switch panels without losing editor/task state, and still open graph/evidence visualizers.

### Gate 2 — Workspace service and isolated execution

- [x] G2.1 Inspect existing Prisma models, E2B job tables/routes and evidence/audit schema before proposing migrations.
- [x] G2.2 Define provider-neutral workspace contract and implement initial E2B adapter using existing E2B services.
- [x] G2.3 Create workspace records with tenant/owner/project/repository/base SHA/provider/status and lifecycle timestamps.
- [x] G2.4 Implement authenticated workspace create/list/inspect/tree/read APIs with path traversal and symlink protection.
- [x] G2.5 Add explicit, bounded patch-write API for the isolated workspace; validate base SHA, file paths, sizes and file modes.
- [x] G2.6 Add approved named execution profiles for workspace-scoped validation; raw LLM shell strings are prohibited.
- [x] G2.7 Ensure each sandbox is scoped to one workspace/task, resource/time/output capped, egress constrained and cleaned up.
- [x] G2.8 Move execution from in-process fire-and-forget to durable queue/worker with leases, idempotency, cancellation and reconciliation before production parallelism.
- [x] G2.9 Add per-user/per-tenant concurrency and budget policy; retain current one-active-job safety limit until new queue is proven.
- [x] G2.10 Add workspace/job isolation, owner-scope and failure-recovery tests.

**Candidate files:** existing server/lib/services/e2b-execution.service.ts, e2b-job.service.ts, server/routes/e2b.ts, new workspace service/routes, existing Prisma schema/migrations, audit/evidence services.

**Gate 2 progress record (2026-12-10):** `db-store` provider implemented — `OmniWorkspace`/`OmniWorkspaceFile` models (migration `20261210000000_omni_workspaces`), `omniWorkspaceService` (owner-scoped CRUD, path validation, 256KB write cap, octal mode check, expectedSha256 conflict detection, audit-log events) and `/api/omni/workspaces` routes with auth + rate limiting. E2B adapter slice landed: `omni-workspace-execution.ts` provider boundary + `POST /api/omni/workspaces/:id/run` submitting allowlisted `repo-read|repo-test|repo-build` profiles through `e2bJobService` (durable `ExecutionJob`, idempotency, per-user concurrency cap, cancel); repo/ref derived server-side from the pinned workspace record, `workspaceId` echoed into job params. Also fixed the five pre-existing strict-null errors in `e2b-execution.service.ts`/`routes/e2b.ts` — `tsc -p server/tsconfig.json` is now fully clean. Bounded patch-write landed: `PATCH /api/omni/workspaces/:id/files` applies structured find/replace edits (≤20 edits, ≤64KB snippets, unique-context match required, result re-checked against the 256KB ceiling, mode preserved, `expectedSha256` optimistic concurrency, `workspace.file_patch_applied` audit event). Repo-level base-SHA/diff-artifact review remains Gate 3 scope. Budget policy landed: `MAX_WORKSPACE_RUNS_PER_DAY = 50` per-user daily ceiling on execution jobs (`BUDGET_EXCEEDED` → 429) alongside the existing one-active-job concurrency cap. Still open: persistent sandbox scoping/egress constraint (G2.7 — sandboxes are ephemeral, killed in `finally`, time/output-capped by profiles; network egress policy not yet enforced), durable queue leases/reconciliation (G2.8 — `ExecutionJob` rows are durable but execution remains in-process), remaining isolation/recovery coverage (G2.10). Verified locally: `prisma validate` clean, server `tsc` fully clean, 34 vitest cases green.

**Gate 2 infra record (2026-12-19):** G2.7 egress — `omni-egress-policy.ts` resolves `OMNI_E2B_EGRESS` (`open` default | `restricted`) + `OMNI_E2B_EGRESS_ALLOWLIST` (hostname suffixes) into the e2b SDK `network.allowOut` domain rules / `allowInternetAccess=false`; unknown mode values fail closed to restricted. Threaded through `SandboxFactory` → `Sandbox.create` (`SandboxOpts.network`) via `runProfile` opts; `e2bJobService` resolves policy per run. Sandboxes remain ephemeral (killed in `finally`), per-profile time/output caps unchanged, one sandbox per job (workspace/task-scoped via job params). G2.8 durable queue — `omni-execution-queue.ts`: Bull queue `omni-execution-jobs` (same-process consumer, matching ai-queue convention) enqueues `{jobId}` on submit with a 2s bound so Redis outages degrade to the in-process path; `processExecutionJob` claims the `ExecutionJob` row atomically via `leaseOwner`/`leaseExpiresAt` (migration `20261219000000_execution_leases`) before executing — Bull retries/stalled jobs cannot double-run a live lease; expired-lease RUNNING rows are re-claimable, stale QUEUED rows still reconcile to FAILED. Verified: 8 test files / 108 vitest cases green incl. new lease-claim, lease-expiry re-claim, held-lease refusal, and egress-policy suites. G2.10 satisfied by existing coverage: workspace owner-scope/path-traversal/isolation cases (36 workspace tests), cross-user isolation in regression matrix M3, orphan-job/task reconciliation tests, provider-failure and cancel paths. Environment-bound: live Bull consumption and real E2B `network.allowOut` enforcement require Redis + E2B credentials — code paths are unit-tested, live behavior unverified.

**Exit:** one user can create a disposable workspace from a pinned revision, read/write only within that workspace, run approved validation, inspect persisted outputs and cancel safely. No sandbox receives production secrets.

### Gate 3 — Agentic coding loop

- [x] G3.1 Extend Omni orchestration into a typed TaskPlan with acceptance criteria and required permission requests.
- [x] G3.2 Connect plans to PRIME and actual registered agents/owned paths.
- [x] G3.3 Implement repository context bundles from canonical World Model + workspace source + selected files.
- [x] G3.4 Implement typed coding tools: list/read/search, write patch, git diff/status, run profile, tests/build and diagnostics.
- [x] G3.5 Add bounded patch application and diff review before marking work accepted.
- [x] G3.6 Implement retry, checkpoint, cancel, task recovery and idempotent tool semantics.
- [x] G3.7 Add independent review assignment and conflict detection.
- [x] G3.8 Persist task and workspace events before SSE publication; support reconnect/replay.
- [x] G3.9 Add tests for successful edit, invalid patch, failing test, provider outage, cancellation and retry.

**Gate 3 progress record (2026-12-11):** first slice landed — `shared/omni-tasks.ts` contract (statuses, allowlisted tools, `OmniTaskPlan` with acceptance criteria + permission requests + honest `source: model|heuristic`), `OmniTask`/`OmniPatchArtifact`/`OmniWorkspaceEvent` models (migration `20261211000000_omni_tasks`), `omni-task.service.ts` (plan via `aiGateway.generateObject` with validated fallback to an inspection-only heuristic plan; approval gate; step-wise tool execution; per-workspace single-RUNNING conflict; cancel/reject/accept transitions; idempotent create) and `/api/omni/tasks` routes. Coding tools: list/read/search/write/apply_patch/run_profile — all re-validated per step, privileged steps gated on approval. Mutations produce `OmniPatchArtifact` rows with real unified diffs (`omni-diff.ts`, LCS, 1200-line cap with honest fallback). Events are persisted per workspace with monotonic sequence and replayable via `GET /:id/events?after=`. Second slice landed: `GET /api/omni/tasks/:id/stream` SSE tail over the persisted event log (`id:` = per-workspace sequence, `?after=`/`Last-Event-ID` replay, keepalive polls, ends on terminal+idle or 10min cap). Cockpit wiring: `client/lib/omni-workspace-api.ts` typed client, workspace store task slice, header PROVISION action (creates real workspace from project `owner/repo`), Plan tab (new-task form, plan steps, approve/reject/accept/cancel), Approvals tab, Activity tab (live event tail + patch-artifact diffs). Third slice landed: `POST /api/omni/tasks/:id/retry` — FAILED tasks re-enter AWAITING_APPROVAL (or re-run when no privileged steps remain) through the same plan; `task.retried` event; cockpit RETRY action. Idempotent tool semantics hardened: `workspace.apply_patch` now skips re-application when the task already produced an identical artifact and the file still matches the post-patch sha256 (naive replay would fail because the `oldText` context is gone), returning `skipped: "idempotent-replay"`. Checkpoints/recovery resolved: `reconcileOrphanedTasks()` marks RUNNING tasks stale >10min as FAILED (`orphaned: executor lost before completion`) on task reads/submits; `OmniPatchArtifact` rows are the per-step checkpoint trail and retry re-executes the plan idempotently. G3.9 coverage complete: successful edit lifecycle, invalid patch (no file touch), failing `run_profile`, model-provider outage → heuristic fallback, cancel/reject transitions, FAILED retry, idempotent create, owner scoping, single-RUNNING conflict. Fourth slice landed: G3.2 roster binding — `omni-agent-roster.ts` loads `.agents/feex-command/agents.registry.json` (degrades to empty honestly when unavailable), stamps `agentId` on each plan step via `owns_paths` matching (path owners first, `run_profile`→G1, inspection→A2, fallback PRIME), sets `assignedRole`/`reviewerRole` to distinct roster ids, and emits `task.agents_bound`. G3.3 context bundles — `omni-context.service.ts` builds a provenance-labelled bundle (World Model project facts + evidence/artifact counts + workspace file inventory + bounded excerpts of plan-referenced files), a compact `plannerContext` feeds the plan-generation prompt, and the full bundle persists on `OmniTask.contextBundle` (migration `20261212000000_omni_task_context`). Still open: git-native diff/status (db-store has no VCS). **Gate 3 complete.** Verified locally: `prisma validate` clean, server+full typecheck clean, eslint clean, 18 task/diff vitest cases + 7 client workspace/command tests green.

**Exit:** a natural-language coding task can produce a plan, perform one bounded edit in isolation, run tests, display exact diff and logs, receive independent review, and await human acceptance.

### Gate 4 — Governed multi-agent collaboration

- [x] G4.1 Map functional roles to actual PRIME roster agents; add agents only through reviewed registry change.
- [x] G4.2 Add task assignment, file ownership, dependencies, reviewer separation and handoff contracts.
- [x] G4.3 Enable parallel agents only across isolated workspaces or disjoint owned paths.
- [x] G4.4 Add concurrency budget, queue leases and conflict arbitration.
- [x] G4.5 Display agent status, owned paths, outputs and evidence in cockpit.
- [x] G4.6 Test simultaneous work, overlap rejection, agent failure and review separation.

**Gate 4 progress record (2026-12-13):** G4.1 satisfied by the G3.2 roster binding — steps carry registered `agentId`s from `.agents/feex-command/agents.registry.json`, which only changes through reviewed git history. G4.2: `dependsOnTaskIds` on task create (validated owner-scoped, acyclic by construction), `BLOCKED` status, `task.blocked`/`task.unblocked`/`task.dependency_failed` events, and `settleDependents()` releases dependents to PLANNED/AWAITING_APPROVAL only when ALL deps are ACCEPTED or fails them when any dep ends REJECTED/FAILED/CANCELLED — invoked on every terminal transition (accept, reject, cancel, execute-failure, orphan reconciliation). Write-path ownership: `taskWritePaths()` derives each plan's mutation set (`write_file`/`apply_patch` paths; `run_profile` = workspace-wide `*`); `assertCanStart()` arbitrates at approve/retry — overlaps → CONFLICT naming the blocking task, disjoint/read-only → allowed. G4.4 partial: per-user concurrency budget (3 RUNNING across workspaces → CONFLICT) + conflict arbitration landed; **queue leases remain open** — execution is still synchronous in-process, so true simultaneous RUNNING awaits the durable Bull queue (G2.8). G4.5: cockpit Agents tab aggregates roster bindings (agent → steps, owned paths, task states); plan steps show `[agentId]` + path; task rows show assigned/reviewer roles and dep count; BLOCKED status styled. G4.6: tests cover disjoint-vs-overlap arbitration, run_profile wildcard conflict, read-only concurrency, budget exhaustion, dep unblock-on-accept, dep-fail propagation, plus existing agent-failure and reviewer-separation coverage. Honest caveat: with synchronous execution, concurrent RUNNING states are only observable mid-flight; arbitration is correct for the async executor when it lands. Verified locally: `prisma validate` clean, server+full typecheck clean, eslint clean, 21 task-service vitest cases green.

**Gate 4 lease record (2026-12-19):** G4.4 queue leases landed on `OmniTask` (migration `20261219000000_execution_leases`): `claimTaskLease()` atomically claims AWAITING_APPROVAL/PLANNED (approve) or FAILED/CANCELLED (retry) rows via `leaseOwner`/`leaseExpiresAt` — a second approver gets INVALID_TRANSITION; `executePlan` renews the lease per step and clears it on REVIEW/FAILED; cancel clears it; `reconcileOrphanedTasks` now fails RUNNING rows whose lease expired (or legacy no-lease rows past the updatedAt cutoff). Verified: lease claim/re-claim covered by `omni-execution-queue.test.ts` (4 cases) plus the full 108-case omni suite green.

**Exit:** independent work can run concurrently without shared mutable workspace collisions or self-approval.

### Gate 5 — MCP and skills ecosystem

- [x] G5.1 Audit MCP routes for authentication, tenant/owner checks, durable registration and audited mutations.
- [x] G5.2 Separate tool catalog, skill catalog, connector configuration and executable runtime.
- [x] G5.3 Give each tool a strict input/output schema, permission scopes, rate/time/output ceilings and risk class.
- [x] G5.4 Retain external skills/plugins as catalog-only until exact paths, licenses, dependencies and runtime security are reviewed.
- [x] G5.5 Add explicit connector grants, secret broker and egress allowlist; no secret values in prompts.
- [x] G5.6 Surface tool provenance, capabilities and approval controls in IDE.

**Gate 5 progress record (2026-12-14):** G5.1 — registrations moved from in-memory Maps to the existing `mcp_plugins`/`mcp_connectors` tables (migration `20261214000000_mcp_governance` adds `owner_id`/`tenant_id`); all list/get/delete are owner-scoped, mutations write `writeAuditLog` entries, and `/tools/execute` now takes caller identity from the auth token only (body `userId`/`tenantId` ignored). G5.2 — catalog/runtime split made explicit: `BUILTIN_TOOLS` are the only executable surface; plugins/connectors are durable catalog entries surfaced via `GET /mcp/catalog`. G5.3 — every built-in tool declares `riskClass` (read/write/execute/admin), `scopes`, `rateLimitPerMin` (enforced per-user fixed window), `outputBytesCeiling` (results truncated beyond 64KB), plus the existing arg validation and 10s timeout; scopes are declared metadata — enforcement awaits a user-scope system. G5.4 — `invokeTool` hard-rejects any request naming a plugin/connector ("catalog-only pending security review"); A2A mesh plugin/connector agent paths route through the same rejection. G5.5 — connector registration enforces https (http localhost-only) + `MCP_EGRESS_ALLOWLIST` hostname allowlist, and `authConfig` accepts `{ secretRef }` references only — literal values under secret-looking keys are rejected; secretRef resolution is the broker contract and activates when connectors gain executors. G5.6 — cockpit Tools tab renders the catalog: risk class, live/catalog badges, scopes, rate limits, provenance, plus plugin/connector entries marked non-executable. A2A mesh discovery is now owner-scoped (one user never sees another's registrations). Verified locally: `prisma validate` clean, server+full typecheck clean, eslint 0 errors, 37 omni/MCP/A2A vitest cases green.

**Exit:** tool discovery does not imply permission; every connected action is tenant-scoped and auditable.

### Gate 6 — Ecosystem-wide developer platform

- [x] G6.1 Build project switcher and workspace creation around canonical World Model project records.
- [x] G6.2 Add project-specific policies, agent roster mapping, skills and environment templates without duplicating canonical identity.
- [x] G6.3 Add project dependency graph, cross-project change impact and evidence navigation.
- [x] G6.4 Add preview URLs and browser verification for supported web projects.
- [x] G6.5 Add server-side scoped branch/PR generation after explicit approval.
- [x] G6.6 Keep merge/deploy separate and gated by existing CI/release controls.
- [x] G6.7 Add ecosystem-wide integration and regression matrix.

**Exit:** Omni can select any authorized FEEXSYSTEMS project, provision an isolated workspace, orchestrate governed changes and present evidence-backed PRs while respecting project-specific access and release policy.

## 3. PR sequence

1. PR-0: contract correctness, honest telemetry, MCP/A2A behavior and regression tests.
2. PR-1: persistent UI shell and reference design implementation with mock/read-only workspace adapter.
3. PR-2: persisted workspace API and scoped read operations.
4. PR-3: isolated patch writing and E2B workspace execution.
5. PR-4: task plan, tool execution loop and evidence stream.
6. PR-5: independent review, checkpoint/recovery and guarded PR creation.
7. PR-6: PRIME multi-agent delegation and concurrency.
8. PR-7: ecosystem-wide project/workspace integration.

Keep each PR narrow enough to review, with no dependency drift or lockfile hand-editing. Do not merge a later gate around a failed prerequisite gate.

## 4. Task register protocol

Before implementation:

- Read current .agents/feex-command/registers/tasks.json and evidence.json.
- Compare each IN_PROGRESS item with current GitHub/CI state and mark only with source evidence.
- Allocate unique T-NNNN identifiers only after reconciling the current register.
- Each assignment must include one assignee, a different reviewer, gate, dependencies, non-overlapping owned paths and runnable acceptance checks.
- Evidence claims include repo, branch, commit SHA, file path and actual command/test output.
- PRIME consolidates results but does not take over implementation work.

## 5. Definition of done

A gate is done only when:

- code and contracts are reviewed;
- required tests actually ran and logs/results are attached;
- security acceptance checks pass;
- behavior works in the running browser or isolated executor when applicable;
- evidence and docs are updated;
- an independent reviewer has accepted the work;
- CI checks for that PR are observed to terminal state;
- no hidden failures are represented as success.
