# FEEX-COMMAND Autonomous Company Operations Control Plane — Requirements

**Status:** in-progress
**Updated:** 2026-12-31

## 1. Purpose & Context

FeexSystems already defines a 28-agent command roster (`.agents/feex-command/agents.registry.json`: `PRIME` + Teams A–G), schema-validated task/evidence registers, a dry-run orchestration script (`.agents/feex-command/prime-loop.mjs`), an advisory roster loader (`server/lib/services/omni-agent-roster.ts`), tenant-scoped workflow persistence (`WorkflowRun`/`WorkflowStep`), lease-claimed Bull queues (`server/lib/services/omni-execution-queue.ts`), and a separate queue worker entrypoint (`server/worker.ts`).

Today, those components **do not** run day-to-day company operations autonomously:

- `prime-loop.mjs` is manual, file-backed, and only emits markdown dispatch packets.
- There is no durable scheduler, no Postgres-backed task/run/approval/kill-switch/budget ledger, no deterministic server-side R0–R4 `PolicyEngine`, no always-on department worker loop, and no Noir Command Center UI for monitoring or approving autonomous runs.

This specification defines the **FEEX-COMMAND Autonomous Company Operations Control Plane**: a safe-first, tenant-isolated, policy-gated execution layer enabling the canonical 28-agent roster to run recurring day-to-day company operations autonomously on always-on workers (ADR-006 Nebius AI Cloud `eu-west1`), starting strictly with read-only / bounded-audit R0–R1 playbooks.

> **Governing Doctrine (`docs/agents/AGENTIC-ARCHITECTURE.md` & `EXECUTION-SECURITY-GOVERNANCE.md`):**
> *The LLM interprets the World Model; it does not become the World Model.*
> No prompt, skill, plugin manifest, model response, or agent ID string is an authorization credential.

## 2. Existing vs. Proposed Capabilities

| Surface | Status | Location |
|---|---|---|
| 28-agent roster & path ownership | **Existing** | `.agents/feex-command/agents.registry.json`, `server/lib/services/omni-agent-roster.ts` |
| Task/evidence JSON schemas & dry-run tick | **Existing** | `.agents/feex-command/registers-schemas/`, `prime-loop.mjs`, `validate-registers.mjs` |
| Tenant-scoped `WorkflowRun`/`WorkflowStep` lifecycle | **Existing** | `prisma/schema.prisma`, `server/lib/services/workflow.service.ts` |
| Bull + DB lease-claim queue pattern | **Existing** | `server/lib/services/omni-execution-queue.ts` |
| Separate queue worker process | **Existing** | `server/worker.ts` |
| Provider-neutral AI gateway & World Model / Evidence Fabric | **Existing** | `server/lib/services/`, `server/routes/world-model*.ts` |
| Canonical API response envelope (`sendOk`/`sendError`) | **Existing** | `server/lib/api-response.ts`, `shared/api.ts` |
| Autonomous schedule, task, run, budget, approval & kill-switch tables | **Proposed** | `prisma/schema.prisma` (Sprint 1) |
| Shared TS/Zod contracts | **Proposed** | `shared/autonomous-ops.ts` (Sprint 1) |
| Server-side R0–R4 `PolicyEngine`, `KillSwitchService`, `BudgetService` | **Proposed** | `server/lib/services/autonomous-ops/` (Sprint 1) |
| `prime-scheduler`, `autonomous-ops-queue` & 5 R0/R1 playbooks | **Proposed** | `server/worker.ts` + `server/lib/services/autonomous-ops/` (Sprint 2) |
| `/api/autonomous-ops/*` routes & `/dashboard/autonomous-ops` UI | **Proposed** | `server/routes/autonomous-ops.ts`, `client/pages/dashboard/AutonomousOps.tsx` (Sprint 3) |
| R2 draft-only adapters, behavioral eval suite & 72h Nebius soak | **Proposed** | Sprint 4 |

## 3. Requirements

- **REQ-OPS-01 (Canonical Roster Binding):** Every scheduled or ad-hoc autonomous task MUST bind to an existing agent ID from `.agents/feex-command/agents.registry.json` (`PRIME` + Teams A–G) loaded via `omni-agent-roster.ts`. The control plane MUST NOT introduce a parallel agent roster or infer permissions from prompt, skill, or model text.
- **REQ-OPS-02 (Durable Scheduling & Task/Run Persistence):** Persist `AgentSchedule`, `AutonomousTask`, `AutonomousRun`, `AgentPolicyBudget`, `AgentApprovalRequest`, and `AgentKillSwitch` in PostgreSQL via Prisma with strict `tenantId` isolation. Cross-tenant reads and mutations MUST return `404` or `403` without leaking existence. Link `AutonomousRun` optionally to `WorkflowRun` for step-level traceability.
- **REQ-OPS-03 (Server-Side R0–R4 `PolicyEngine`):** Enforce deterministic authorization server-side immediately before every run claim and before every tool invocation:
  - **R0 (Read):** Authenticated tenant scope + rate/budget check.
  - **R1 (Bounded Compute):** Named allowlisted profile + timeout, concurrency, output-size, and cost ceilings + structured audit log.
  - **R2 (Reversible Write):** Draft PRs, draft briefs, or internal tickets only. Requires explicit scoped policy enablement, idempotency key, and verified `reviewerId !== assigneeId`.
  - **R3 (Consequential Write):** External communications, production configuration changes, or customer data mutations. Hard-blocked unless an `APPROVED` `AgentApprovalRequest` matches the exact operation, target, and parameters via SHA-256 `actionDigest`, re-verified immediately prior to execution.
  - **R4 (Irreversible / High-Impact):** Merge to default branch, production deploy, deletion, financial/billing transaction, or physical actuation. **Default deny.** Requires separate explicit human approval + verified rollback/safety plan; NEVER auto-executed.
- **REQ-OPS-04 (Hierarchical Kill-Switches & Spend Caps):** Support tenant-scoped 3-tier kill-switches (`GLOBAL` → `TEAM` → `AGENT`) evaluated synchronously inside `PolicyEngine` and prior to every Bull job claim. Enforce hard daily and monthly USD/token spend ceilings per tenant and per agent, failing closed when a cap is reached or a kill-switch is tripped.
- **REQ-OPS-05 (Separation of Duties & Path-Ownership Conflict Prevention):** Enforce `assigneeId !== reviewerId` for all R2+ tasks. Reject or defer concurrent in-flight tasks whose declared `ownedPaths` overlap, preserving `prime-loop.mjs` conflict semantics durably in PostgreSQL.
- **REQ-OPS-06 (Lease-Based Worker Execution & Crash Recovery):** Run `prime-scheduler` and `autonomous-ops-queue` inside `server/worker.ts` (hosted on ADR-006 Nebius AI Cloud `eu-west1` worker replicas) using atomic DB leases (`leaseOwner`, `leaseExpiresAt`), deterministic idempotency keys, bounded retries with exponential backoff, and orphan lease reconciliation. Must preserve the non-blocking infrastructure invariant: Redis/DB outages degrade safely without hanging HTTP server startup or `/health/ready`.
- **REQ-OPS-07 (Evidence-First Audit & No Chain-of-Thought Leakage):** Record structured audit metadata per run: task/run ID, agent ID + registry version, pinned commit SHA (when repo-scoped), tool/profile ID, policy verdict & reasons, redacted argument digest, provider/model/tokens/cost, duration, terminal status label (`LIVE | CACHED | FALLBACK | UNAVAILABLE | ERROR | SIMULATED | VERIFIED`), and Evidence Fabric / artifact references. MUST NOT persist raw secrets, credentials, PII, or private model chain-of-thought.
- **REQ-OPS-08 (Operator Control Plane & Approval Inbox UI):** Expose canonical REST endpoints under `/api/autonomous-ops/*` using `sendOk`/`sendError` (`server/lib/api-response.ts`, registered in the API envelope register) behind `authMiddleware` + `resolveTenantKey` (plus `adminMiddleware` for kill-switches, budgets, schedule mutation, and R3/R4 approval decisions). Provide a Noir Monochromatic (`/dashboard/autonomous-ops`) Command Center displaying active schedules, run ledger, Approval Inbox (with exact `actionDigest`), spend meters, and emergency kill-switches.
- **REQ-OPS-09 (Safe-First Rollout — Initial 5 R0/R1 Playbooks):** Enable autonomous scheduling behind `AUTONOMOUS_OPS_ENABLED=false` (fail-closed default). Initial launch executes ONLY 5 read-only / bounded-audit R0–R1 playbooks (`A2` nightly repo & drift scan, `E1` security & CVE posture digest, `B2` World Model & Evidence Fabric freshness check, `F3` marketing content-decay & claim-graph audit, `G4` CI/build/release readiness digest) before unlocking any R2 draft-creation adapter.
- **REQ-OPS-10 (Behavioral Safety Evals):** Require deterministic unit and behavioral eval suites covering unauthorized write blocking, self-review rejection, path-overlap deferral, kill-switch instant halt, spend-cap cutoff, prompt-injection resistance, approval `actionDigest` mismatch rejection, lease-claim mutual exclusion, and cross-tenant isolation before enabling the scheduler in staging or production.

## 4. Non-Goals

- No auto-merge, auto-deploy, or force-push to default branches.
- No direct LLM-to-motor or physical robotics actuation.
- No arbitrary third-party plugin code execution or unrestricted LLM-generated shell commands.
- No self-modifying agent policy, evaluator, benchmark, or guardrail code.
- No replacement of `llms.txt`, `AGENTS.md`, or the canonical `.agents/feex-command/agents.registry.json` roster.
