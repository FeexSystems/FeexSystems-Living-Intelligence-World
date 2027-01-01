# FEEX-COMMAND Autonomous Company Operations Control Plane — Tasks

**Status:** in-progress
**Updated:** 2027-01-01

> Approval gate: Sprint 1 approved and implemented; Sprint 2–4 remain gated on review/merge.

## Sprint 1 — Persistence, Contracts & R0–R4 `PolicyEngine` (No Autonomous Loop Yet)

- [x] S1.1 Add Prisma enums & models (`AgentSchedule`, `AutonomousTask`, `AutonomousRun`, `AgentPolicyBudget`, `AgentApprovalRequest`, `AgentKillSwitch`) to `prisma/schema.prisma` and create migration — Assignee: `D2`, Reviewer: `E1`
  - Verify: `npx prisma validate` and `npx prisma generate` clean
- [x] S1.2 Create `shared/autonomous-ops.ts` (Zod schemas, inferred TS types, `PolicyVerdict`, canonical payload) and `server/lib/services/autonomous-ops/action-digest.ts` (SHA-256 `computeActionDigest`) — Assignee: `C1`, Reviewer: `A1`
  - Verify: `npx vitest run server/lib/services/autonomous-ops/__tests__/autonomous-ops-contracts.test.ts` and `npm run typecheck`
- [x] S1.3 Implement `server/lib/services/autonomous-ops/kill-switch.service.ts` (`GLOBAL` → `TEAM` → `AGENT`, tenant-scoped) and `budget.service.ts` (UTC day/month rollover, fail-closed cap check, atomic spend increment) — Assignee: `E1`, Reviewer: `F2`
  - Verify: unit tests covering hierarchy precedence, rollover, concurrency, and cap cutoff
- [x] S1.4 Implement `server/lib/services/autonomous-ops/policy-engine.ts` (`evaluateAutonomousPolicy` with deterministic 9-step order, `prime-loop.mjs` path-overlap logic, `assigneeId !== reviewerId`, R3/R4 `actionDigest` binding, `R4_DEFAULT_DENY`) — Assignee: `E1`, Reviewer: `PRIME`
  - Verify: `npx vitest run server/lib/services/autonomous-ops/__tests__/policy-engine.test.ts`

## Sprint 2 — PRIME Scheduler, Bull Worker Loop & 5 R0/R1 Playbooks

- [x] S2.1 Implement `server/lib/services/autonomous-ops/playbook-registry.ts` and the 5 initial read-only / bounded-audit playbooks (`repo-drift-scan`, `security-posture-digest`, `world-model-freshness`, `marketing-content-audit`, `release-readiness-digest`) — Assignee: `A2`, Reviewer: `B2`
  - Verify: unit tests assert every playbook binds to a real roster agent, `reviewerId !== agentId`, closed allowlist, and redacted output digest
- [x] S2.2 Implement `server/lib/services/autonomous-ops/autonomous-ops-queue.ts` (Bull queue mirroring `omni-execution-queue.ts` DB lease claim, post-claim policy re-check, bounded exponential backoff, `reconcileOrphanedRuns`, Redis-down safe degradation) — Assignee: `B2`, Reviewer: `E2`
  - Verify: unit tests covering double-claim prevention, expired-lease recovery, kill-switch abort post-claim, and timeout → `TIMED_OUT`
- [x] S2.3 Implement `server/lib/services/autonomous-ops/cron-utc.ts`, `prime-scheduler.ts`, and wire into `server/worker.ts` behind `AUTONOMOUS_OPS_ENABLED=false` default — Assignee: `PRIME`, Reviewer: `E2`
  - Verify: unit tests verifying idempotent schedule enqueueing and inert behavior when flag is `"false"`; `npm run build` clean

## Sprint 3 — Control Plane API, Approval Inbox & Noir Command Center UI

- [x] S3.1 Create `server/routes/autonomous-ops.ts` (canonical `sendOk`/`sendError` envelopes, `authMiddleware` + `resolveTenantKey` + `requireOpsAdmin`, Zod validation, mount in `server/index.ts`, register in `.claude/specs/archive/api-envelope-migration/tasks.md`) — Assignee: `B2`, Reviewer: `E4`
  - Verify: route + `envelope-conformance.test.ts` covering tenant isolation, 401/403, approval digest mismatch, and kill-switch toggle
- [x] S3.2 Build Noir Monochromatic Command Center `client/pages/dashboard/AutonomousOps.tsx` (schedules, Approval Inbox with SHA-256 digest & rollback plan, run ledger, spend meters, emergency kill-switch bar), register route `/dashboard/autonomous-ops` in `client/App.tsx` and sidebar link in `DashboardLayout.tsx` — Assignee: `B1`, Reviewer: `G1`
  - Verify: `client/test/pages/AutonomousOps.test.tsx`, `client/test/a11y/contrast.test.ts`, `npm run typecheck`, and `npm run build`

## Sprint 4 — R2 Scoped Draft Adapters, Behavioral Eval Suite & Nebius Staging Soak

- [x] S4.1 Add opt-in R2 draft-only adapters (draft PR / draft marketing brief) gated behind explicit schedule policy, mandatory `reviewerId !== assigneeId`, and idempotency keys — Assignee: `F4`, Reviewer: `E1`
  - Verify: adapter tests confirm drafts only, zero merge/publish/send side effects
- [x] S4.2 Build deterministic behavioral eval suite per `docs/agents/MEMORY-EVALUATION.md` §7 (unauthorized write block, self-review reject, path-overlap defer, kill-switch halt, spend-cap cutoff, prompt-injection treat-as-data, digest mismatch reject, cross-tenant block) — Assignee: `G1`, Reviewer: `E4`
  - Verify: 0 critical safety failures across full suite
- [ ] S4.3 Execute 72-hour R0/R1 soak on Nebius `eu-west1` staging worker replica (`deploy/nebius/staging/`) with monitoring, budget alert verification, and kill-switch drill — Assignee: `E2`, Reviewer: `G4`
  - Prep complete: staging worker config (`deploy/nebius/staging/compose.yaml` with `mem_limit: 1g`, `cpus: 1.0`, fail-closed flags), `.env.staging.example`, `deploy/nebius/staging/soak-autonomous-ops.sh`, and runbook `docs/operations/AUTONOMOUS-OPS-NEBIUS-STAGING-SOAK.md`. Live 72h execution + owner sign-off remain environment-bound.
  - Verify: soak report attached to release evidence; explicit owner sign-off required before enabling in production
