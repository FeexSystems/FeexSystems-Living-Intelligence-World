# FEEX-COMMAND Autonomous Company Operations Control Plane — Design

**Status:** in-progress
**Updated:** 2026-12-31

## 1. System Architecture

```mermaid
flowchart TB
  UI["Noir Command Center (/dashboard/autonomous-ops)"] --> API["Express API (/api/autonomous-ops/*)"]
  API --> MW["authMiddleware + resolveTenantKey + adminMiddleware"]
  MW --> PE["PolicyEngine (R0-R4, KillSwitch, Budget, Paths, Reviewer)"]
  PE --> DB[("PostgreSQL (Prisma)\nAgentSchedule, AutonomousTask, AutonomousRun,\nAgentPolicyBudget, AgentApprovalRequest, AgentKillSwitch")]
  PE --> WF["WorkflowRun / WorkflowStep (Existing)"]
  Worker["server/worker.ts (Nebius eu-west1)\nprime-scheduler + autonomous-ops-queue"] --> PE
  Worker --> DB
  Worker --> Redis[("Redis / Bull Queue\n(degrades safely if down)")]
  Worker --> Adapters["Allowlisted Department Playbook Adapters\n(A2, E1, B2, F3, G4 — R0/R1 first)"]
  Adapters --> AI["Provider-Neutral aiService"]
  Adapters --> WM["World Model & Evidence Fabric"]
  Worker --> SSE["WorldModelEvent / Telemetry SSE"]
  SSE --> UI
```

### Runtime Boundary
- **HTTP API (`server/index.ts`):** Handles operator reads, schedule CRUD, manual dispatch, budget updates, kill-switches, and approval decisions. Never runs long agent loops inline.
- **Worker (`server/worker.ts`):** Runs `prime-scheduler` (cron/interval tick creating due `AutonomousTask` rows idempotently) and `autonomous-ops-queue` (Bull consumer using atomic DB lease claims matching `omni-execution-queue.ts`).
- **Fail-Closed Default:** Controlled by `AUTONOMOUS_OPS_ENABLED` (default `"false"`). When `"false"`, scheduler and queue consumption stay inert while read-only API surfaces still work cleanly.
- **Hosting (ADR-006):** Targets always-on Nebius AI Cloud `eu-west1` worker replicas (Stage 1 Compose + Caddy → Stage 2 MK8s/Nomad + Managed PostgreSQL).

## 2. Proposed Prisma Schema (`prisma/schema.prisma`)

```prisma
enum AutonomousRiskClass {
  R0_READ
  R1_COMPUTE
  R2_REVERSIBLE_WRITE
  R3_CONSEQUENTIAL_WRITE
  R4_IRREVERSIBLE
}

enum AutonomousTaskStatus {
  PENDING
  QUEUED
  AWAITING_APPROVAL
  RUNNING
  COMPLETED
  BLOCKED
  FAILED
  CANCELLED
}

enum AutonomousRunStatus {
  CLAIMED
  RUNNING
  COMPLETED
  DENIED
  FAILED
  TIMED_OUT
  CANCELLED
}

enum ApprovalRequestStatus {
  PENDING
  APPROVED
  REJECTED
  EXPIRED
}

enum KillSwitchScope {
  GLOBAL
  TEAM
  AGENT
}

model AgentSchedule {
  id              String              @id @default(cuid())
  tenantId        String              @map("tenant_id")
  name            String
  playbookKey     String              @map("playbook_key")
  agentId         String              @map("agent_id")
  reviewerId      String              @map("reviewer_id")
  cronExpression  String              @map("cron_expression")
  timezone        String              @default("UTC")
  riskClass       AutonomousRiskClass @default(R0_READ) @map("risk_class")
  ownedPaths      Json                @default("[]") @map("owned_paths")
  allowedTools    Json                @default("[]") @map("allowed_tools")
  inputTemplate   Json                @default("{}") @map("input_template")
  maxCostUsd      Float               @default(0.25) @map("max_cost_usd")
  timeoutSec      Int                 @default(180) @map("timeout_sec")
  enabled         Boolean             @default(false)
  lastEnqueuedAt  DateTime?           @map("last_enqueued_at")
  nextRunAt       DateTime?           @map("next_run_at")
  createdBy       String              @map("created_by")
  createdAt       DateTime            @default(now()) @map("created_at")
  updatedAt       DateTime            @updatedAt @map("updated_at")

  tasks           AutonomousTask[]

  @@unique([tenantId, playbookKey, name])
  @@index([tenantId, enabled, nextRunAt])
  @@index([agentId])
  @@map("agent_schedules")
}

model AutonomousTask {
  id              String               @id @default(cuid())
  tenantId        String               @map("tenant_id")
  scheduleId      String?              @map("schedule_id")
  idempotencyKey  String               @map("idempotency_key")
  playbookKey     String               @map("playbook_key")
  agentId         String               @map("agent_id")
  reviewerId      String               @map("reviewer_id")
  riskClass       AutonomousRiskClass  @map("risk_class")
  status          AutonomousTaskStatus @default(PENDING)
  ownedPaths      Json                 @default("[]") @map("owned_paths")
  allowedTools    Json                 @default("[]") @map("allowed_tools")
  objective       String               @db.Text
  input           Json                 @default("{}")
  actionDigest    String               @map("action_digest")
  budgetCapUsd    Float                @default(0.25) @map("budget_cap_usd")
  timeoutSec      Int                  @default(180) @map("timeout_sec")
  maxAttempts     Int                  @default(2) @map("max_attempts")
  attempts        Int                  @default(0)
  lastError       String?              @map("last_error") @db.Text
  evidenceRefs    Json                 @default("[]") @map("evidence_refs")
  createdBy       String               @map("created_by")
  createdAt       DateTime             @default(now()) @map("created_at")
  updatedAt       DateTime             @updatedAt @map("updated_at")

  schedule        AgentSchedule?       @relation(fields: [scheduleId], references: [id], onDelete: SetNull)
  runs            AutonomousRun[]
  approvals       AgentApprovalRequest[]

  @@unique([tenantId, idempotencyKey])
  @@index([tenantId, status, createdAt])
  @@index([agentId, status])
  @@map("autonomous_tasks")
}

model AutonomousRun {
  id               String              @id @default(cuid())
  tenantId         String              @map("tenant_id")
  taskId           String              @map("task_id")
  workflowRunId    String?             @map("workflow_run_id")
  agentId          String              @map("agent_id")
  registryVersion  String              @map("registry_version")
  attempt          Int                 @default(1)
  status           AutonomousRunStatus @default(CLAIMED)
  leaseOwner       String?             @map("lease_owner")
  leaseExpiresAt   DateTime?           @map("lease_expires_at")
  policyVerdict    Json                @map("policy_verdict")
  commitSha        String?             @map("commit_sha")
  provider         String?
  model            String?
  tokensUsed       Int?                @map("tokens_used")
  costUsd          Float               @default(0) @map("cost_usd")
  durationMs       Int?                @map("duration_ms")
  sourceLabel      String              @default("UNAVAILABLE") @map("source_label")
  summary          String?             @db.Text
  outputDigest     String?             @map("output_digest")
  evidenceRefs     Json                @default("[]") @map("evidence_refs")
  error            String?             @db.Text
  startedAt        DateTime            @default(now()) @map("started_at")
  finishedAt       DateTime?           @map("finished_at")

  task             AutonomousTask      @relation(fields: [taskId], references: [id], onDelete: Cascade)

  @@index([tenantId, taskId, attempt])
  @@index([status, leaseExpiresAt])
  @@index([agentId, startedAt])
  @@map("autonomous_runs")
}

model AgentPolicyBudget {
  id               String   @id @default(cuid())
  tenantId         String   @map("tenant_id")
  scopeKey         String   @map("scope_key") // "tenant" or "agent:<ID>"
  dailyCapUsd      Float    @default(5.0) @map("daily_cap_usd")
  monthlyCapUsd    Float    @default(50.0) @map("monthly_cap_usd")
  dailySpentUsd    Float    @default(0) @map("daily_spent_usd")
  monthlySpentUsd  Float    @default(0) @map("monthly_spent_usd")
  maxConcurrent    Int      @default(2) @map("max_concurrent")
  dayWindow        String   @map("day_window")   // YYYY-MM-DD UTC
  monthWindow      String   @map("month_window") // YYYY-MM UTC
  updatedAt        DateTime @updatedAt @map("updated_at")

  @@unique([tenantId, scopeKey])
  @@map("agent_policy_budgets")
}

model AgentApprovalRequest {
  id              String                @id @default(cuid())
  tenantId        String                @map("tenant_id")
  taskId          String                @map("task_id")
  riskClass       AutonomousRiskClass   @map("risk_class")
  actionDigest    String                @map("action_digest")
  actionSummary   String                @map("action_summary") @db.Text
  rollbackPlan    String?               @map("rollback_plan") @db.Text
  status          ApprovalRequestStatus @default(PENDING)
  requestedBy     String                @map("requested_by")
  decidedBy       String?               @map("decided_by")
  decisionNote    String?               @map("decision_note") @db.Text
  expiresAt       DateTime              @map("expires_at")
  decidedAt       DateTime?             @map("decided_at")
  createdAt       DateTime              @default(now()) @map("created_at")

  task            AutonomousTask        @relation(fields: [taskId], references: [id], onDelete: Cascade)

  @@index([tenantId, status, expiresAt])
  @@index([taskId, actionDigest])
  @@map("agent_approval_requests")
}

model AgentKillSwitch {
  id          String          @id @default(cuid())
  tenantId    String          @map("tenant_id")
  scope       KillSwitchScope
  targetId    String          @default("*") @map("target_id") // "*", team code ("A".."G"), or agentId
  active      Boolean         @default(false)
  reason      String?         @db.Text
  updatedBy   String          @map("updated_by")
  updatedAt   DateTime        @updatedAt @map("updated_at")

  @@unique([tenantId, scope, targetId])
  @@index([tenantId, active])
  @@map("agent_kill_switches")
}
```

## 3. Shared Contracts (`shared/autonomous-ops.ts`)

- Exports Zod schemas and inferred TypeScript types shared between server routes, worker services, and the Noir dashboard:
  - `AutonomousRiskClassSchema`, `AutonomousTaskStatusSchema`, `AutonomousRunStatusSchema`, `KillSwitchScopeSchema`
  - `CreateScheduleInputSchema`, `PatchScheduleInputSchema`
  - `DispatchTaskInputSchema`
  - `ApprovalDecisionInputSchema` (`decision: "APPROVED" | "REJECTED"`, `actionDigest`, optional `note`, required `rollbackPlan` for R4)
  - `KillSwitchToggleInputSchema`
  - `BudgetUpdateInputSchema`
  - `PolicyVerdict` (`{ allowed: boolean; code: string; reasons: string[]; evaluatedAt: string; riskClass: AutonomousRiskClass; checks: PolicyCheckResult[] }`)
  - Canonical `computeActionDigest({ playbookKey, agentId, riskClass, ownedPaths, allowedTools, input })`: SHA-256 over deterministic sorted-key JSON.

## 4. Deterministic R0–R4 `PolicyEngine` Evaluation Order

`evaluateAutonomousPolicy(ctx)` runs synchronously against freshly loaded DB state immediately before task enqueue AND again immediately before run execution / tool invocation:

1. **Feature flag:** Reject if `AUTONOMOUS_OPS_ENABLED !== "true"` (`OPS_DISABLED`).
2. **Kill-switch (hierarchical):** Reject if any active `AgentKillSwitch` matches `(GLOBAL, "*")`, `(TEAM, agent.team)`, or `(AGENT, agent.id)` for the tenant (`KILL_SWITCH_ACTIVE`).
3. **Tenant & role identity:** Verify `tenantId` matches the resource and caller holds required role (`adminMiddleware` for schedule/policy/kill-switch/approval mutations; `TENANT_MISMATCH` / `ROLE_DENIED`).
4. **Canonical roster check:** Verify both `agentId` and `reviewerId` exist in `loadAgentRoster()` (`UNKNOWN_AGENT`), recording `registryVersion`.
5. **Separation of duties:** For `R2_REVERSIBLE_WRITE` and higher, reject when `agentId === reviewerId` (`SELF_REVIEW_FORBIDDEN`).
6. **Risk class & tool allowlist:** Verify every tool in `allowedTools` is registered in the playbook's closed allowlist and does not exceed `riskClass`. `R4_IRREVERSIBLE` returns **default deny** (`R4_DEFAULT_DENY`) unless an explicit, unexpired, non-consumed `APPROVED` approval carries both `actionDigest` and a non-empty `rollbackPlan`.
7. **Budget & concurrency ceilings:** Roll UTC day/month windows if stale; reject when `dailySpentUsd + budgetCapUsd > dailyCapUsd`, `monthlySpentUsd + budgetCapUsd > monthlyCapUsd`, or active `RUNNING` count ≥ `maxConcurrent` (`BUDGET_EXCEEDED` / `CONCURRENCY_LIMIT`).
8. **Path-ownership conflict check:** Query active `RUNNING` / `QUEUED` tasks for the same tenant; reject/defer if any `ownedPaths` prefix overlaps (matching `prime-loop.mjs` `overlaps()` semantics; `PATH_CONFLICT`).
9. **Approval digest binding (R3 / R4):** Verify an `APPROVED`, unexpired `AgentApprovalRequest` exists for `(tenantId, taskId, actionDigest)` (`APPROVAL_REQUIRED` or `APPROVAL_DIGEST_MISMATCH`).

Every failure fails closed and appends a `DENIED` `AutonomousRun` audit record with the structured `PolicyVerdict`.

## 5. Worker Loop & Lease Protocol (`server/worker.ts`)

- **`prime-scheduler.ts`:**
  - Ticks every `60_000 ms` inside `server/worker.ts` when `AUTONOMOUS_OPS_ENABLED === "true"`.
  - Queries enabled `AgentSchedule` rows with `nextRunAt <= now`, computes deterministic `idempotencyKey = "${schedule.id}:${windowIso}"`, inserts `AutonomousTask` via unique constraint (safe across multiple worker replicas), updates `lastEnqueuedAt` / `nextRunAt`, and calls `enqueueAutonomousTask(task.id)`.
- **`autonomous-ops-queue.ts`:**
  - Mirrors `omni-execution-queue.ts`: Bull queue `"autonomous-ops-tasks"`, `concurrency = 2`, atomic `updateMany` DB lease claim (`status: "QUEUED"` or expired `leaseExpiresAt < now`, `leaseOwner = "ops-<uuid>"`, `leaseExpiresAt = now + (timeoutSec + 60) * 1000`).
  - Re-runs `evaluateAutonomousPolicy` post-claim before calling the playbook adapter.
  - Bounds retries (`attempts < maxAttempts`, exponential backoff `10s * 2^attempt`). Timeouts NEVER translate to success (`TIMED_OUT`).
  - Periodically runs `reconcileOrphanedRuns()` to release or fail expired leases.
  - Degrades cleanly when Redis is unavailable without blocking HTTP startup or `/health/ready`.

## 6. Initial 5 Safe-First R0/R1 Department Playbooks

| Playbook Key | Agent | Reviewer | Default Cron (UTC) | Risk | Read-Only Tools | Output Evidence |
|---|---|---|---|---|---|---|
| `repo-drift-scan` | `A2` | `A1` | `0 2 * * *` | `R0_READ` | `git.status`, `world.repo_inventory` | Dead files, route/doc drift count, commit SHA |
| `security-posture-digest` | `E1` | `E4` | `0 3 * * *` | `R0_READ` | `security.findings_summary`, `deps.audit_read` | Open high/crit CVEs, auth/rules drift digest |
| `world-model-freshness` | `B2` | `D2` | `0 4 * * *` | `R0_READ` | `world.freshness_check`, `evidence.coverage` | Stale repos, evidence coverage ratio, sync lag |
| `marketing-content-audit` | `F3` | `F4` | `0 5 * * 1` | `R0_READ` | `marketing.claim_graph_read`, `marketing.decay_scan` | Stale claims, broken evidence links, gap list |
| `release-readiness-digest` | `G4` | `G1` | `0 6 * * *` | `R1_COMPUTE` | `ci.recent_runs`, `build.readiness_check` | CI pass rate, open PR blockers, rollback status |

## 7. Control Plane REST API (`server/routes/autonomous-ops.ts`)

All responses use canonical `{ success, data?, error?, meta? }` via `sendOk`/`sendError` and are registered in the API envelope migration register before merge.

| Method & Path | Middleware | Purpose |
|---|---|---|
| `GET /api/autonomous-ops/overview` | `auth`, `tenant` | Summary counts, active switches, spend totals, recent runs |
| `GET /api/autonomous-ops/schedules` | `auth`, `tenant` | List tenant `AgentSchedule` rows |
| `POST /api/autonomous-ops/schedules` | `auth`, `tenant`, `admin` | Create schedule (validated against roster + playbooks) |
| `PATCH /api/autonomous-ops/schedules/:id` | `auth`, `tenant`, `admin` | Enable/disable/update schedule |
| `GET /api/autonomous-ops/tasks` | `auth`, `tenant` | Filterable task queue & status list |
| `POST /api/autonomous-ops/tasks/dispatch` | `auth`, `tenant`, `admin` | Manually queue an ad-hoc task through `PolicyEngine` |
| `GET /api/autonomous-ops/runs` | `auth`, `tenant` | Run audit ledger with `PolicyVerdict`, cost, evidence refs |
| `GET /api/autonomous-ops/approvals` | `auth`, `tenant` | Pending/historical `AgentApprovalRequest` Inbox |
| `POST /api/autonomous-ops/approvals/:id/decide` | `auth`, `tenant`, `admin` | Approve/reject bound strictly to `actionDigest` |
| `GET /api/autonomous-ops/kill-switches` | `auth`, `tenant` | Read active `GLOBAL`/`TEAM`/`AGENT` kill-switches |
| `PUT /api/autonomous-ops/kill-switches` | `auth`, `tenant`, `admin` | Trip or clear a kill-switch (immediate effect) |
| `GET /api/autonomous-ops/budgets` | `auth`, `tenant` | Daily/monthly spend vs cap |
| `PUT /api/autonomous-ops/budgets` | `auth`, `tenant`, `admin` | Adjust spend caps & concurrency limits |

## 8. Noir Command Center UI (`client/pages/dashboard/AutonomousOps.tsx`)

- Built inside existing `DashboardLayout` using pure Noir Monochromatic tokens (`#000000`–`#171717`, hairline borders, accessible `text-white/60+` contrast, single `<h2>` under layout's `<h1>`).
- Top emergency control strip: `GLOBAL` kill-switch toggle + active spend progress bars (daily/monthly USD).
- Tabs/sections:
  1. **Schedules** (enable/disable, next run UTC, agent → reviewer badge, risk class pill).
  2. **Approval Inbox** (exact `actionDigest`, target, parameters summary, rollback plan for R4, explicit Approve/Reject actions).
  3. **Run Ledger** (terminal status badge `LIVE/CACHED/FALLBACK/UNAVAILABLE/ERROR/SIMULATED/VERIFIED`, cost, duration, commit SHA, redacted verdict reasons).
  4. **Team Switches & Budgets** (Teams A–G + per-agent overrides).

## 9. Deployment & Alert Guardrails (ADR-006 Nebius `eu-west1`)

- Keep `AUTONOMOUS_OPS_ENABLED=false` in production until Sprint 4's 72-hour staging soak passes with **0** critical safety failures.
- Worker resource envelope (Stage 1 Compose): dedicated `worker` container sharing Managed/Compose Postgres + Redis with `mem_limit: 1g`, `cpus: 1.0`.
- Alert conditions: kill-switch tripped, spend ≥ 80% daily cap, ≥ 3 consecutive `FAILED`/`TIMED_OUT` runs on any schedule, or orphan lease reconciliation > 0.
