-- FEEX-COMMAND Autonomous Company Operations Control Plane (Sprint 1 / S1.1)
-- Spec: .claude/specs/feex-command-autonomous-ops/
--
-- Rollback:
--   DROP TABLE IF EXISTS "agent_kill_switches";
--   DROP TABLE IF EXISTS "agent_approval_requests";
--   DROP TABLE IF EXISTS "agent_policy_budgets";
--   DROP TABLE IF EXISTS "autonomous_runs";
--   DROP TABLE IF EXISTS "autonomous_tasks";
--   DROP TABLE IF EXISTS "agent_schedules";
--   DROP TYPE IF EXISTS "KillSwitchScope";
--   DROP TYPE IF EXISTS "ApprovalRequestStatus";
--   DROP TYPE IF EXISTS "AutonomousRunStatus";
--   DROP TYPE IF EXISTS "AutonomousTaskStatus";
--   DROP TYPE IF EXISTS "AutonomousRiskClass";

-- CreateEnum
CREATE TYPE "AutonomousRiskClass" AS ENUM (
  'R0_READ',
  'R1_COMPUTE',
  'R2_REVERSIBLE_WRITE',
  'R3_CONSEQUENTIAL_WRITE',
  'R4_IRREVERSIBLE'
);

-- CreateEnum
CREATE TYPE "AutonomousTaskStatus" AS ENUM (
  'PENDING',
  'QUEUED',
  'AWAITING_APPROVAL',
  'RUNNING',
  'COMPLETED',
  'BLOCKED',
  'FAILED',
  'CANCELLED'
);

-- CreateEnum
CREATE TYPE "AutonomousRunStatus" AS ENUM (
  'CLAIMED',
  'RUNNING',
  'COMPLETED',
  'DENIED',
  'FAILED',
  'TIMED_OUT',
  'CANCELLED'
);

-- CreateEnum
CREATE TYPE "ApprovalRequestStatus" AS ENUM (
  'PENDING',
  'APPROVED',
  'REJECTED',
  'EXPIRED'
);

-- CreateEnum
CREATE TYPE "KillSwitchScope" AS ENUM (
  'GLOBAL',
  'TEAM',
  'AGENT'
);

-- CreateTable
CREATE TABLE "agent_schedules" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "playbook_key" TEXT NOT NULL,
  "agent_id" TEXT NOT NULL,
  "reviewer_id" TEXT NOT NULL,
  "cron_expression" TEXT NOT NULL,
  "timezone" TEXT NOT NULL DEFAULT 'UTC',
  "risk_class" "AutonomousRiskClass" NOT NULL DEFAULT 'R0_READ',
  "owned_paths" JSONB NOT NULL DEFAULT '[]',
  "allowed_tools" JSONB NOT NULL DEFAULT '[]',
  "input_template" JSONB NOT NULL DEFAULT '{}',
  "max_cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0.25,
  "timeout_sec" INTEGER NOT NULL DEFAULT 180,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "last_enqueued_at" TIMESTAMP(3),
  "next_run_at" TIMESTAMP(3),
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "agent_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "autonomous_tasks" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "schedule_id" TEXT,
  "idempotency_key" TEXT NOT NULL,
  "playbook_key" TEXT NOT NULL,
  "agent_id" TEXT NOT NULL,
  "reviewer_id" TEXT NOT NULL,
  "risk_class" "AutonomousRiskClass" NOT NULL,
  "status" "AutonomousTaskStatus" NOT NULL DEFAULT 'PENDING',
  "owned_paths" JSONB NOT NULL DEFAULT '[]',
  "allowed_tools" JSONB NOT NULL DEFAULT '[]',
  "objective" TEXT NOT NULL,
  "input" JSONB NOT NULL DEFAULT '{}',
  "action_digest" TEXT NOT NULL,
  "budget_cap_usd" DOUBLE PRECISION NOT NULL DEFAULT 0.25,
  "timeout_sec" INTEGER NOT NULL DEFAULT 180,
  "max_attempts" INTEGER NOT NULL DEFAULT 2,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "evidence_refs" JSONB NOT NULL DEFAULT '[]',
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "autonomous_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "autonomous_runs" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "workflow_run_id" TEXT,
  "agent_id" TEXT NOT NULL,
  "registry_version" TEXT NOT NULL,
  "attempt" INTEGER NOT NULL DEFAULT 1,
  "status" "AutonomousRunStatus" NOT NULL DEFAULT 'CLAIMED',
  "lease_owner" TEXT,
  "lease_expires_at" TIMESTAMP(3),
  "policy_verdict" JSONB NOT NULL,
  "commit_sha" TEXT,
  "provider" TEXT,
  "model" TEXT,
  "tokens_used" INTEGER,
  "cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "duration_ms" INTEGER,
  "source_label" TEXT NOT NULL DEFAULT 'UNAVAILABLE',
  "summary" TEXT,
  "output_digest" TEXT,
  "evidence_refs" JSONB NOT NULL DEFAULT '[]',
  "error" TEXT,
  "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at" TIMESTAMP(3),

  CONSTRAINT "autonomous_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_policy_budgets" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "scope_key" TEXT NOT NULL,
  "daily_cap_usd" DOUBLE PRECISION NOT NULL DEFAULT 5.0,
  "monthly_cap_usd" DOUBLE PRECISION NOT NULL DEFAULT 50.0,
  "daily_spent_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "monthly_spent_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "max_concurrent" INTEGER NOT NULL DEFAULT 2,
  "day_window" TEXT NOT NULL,
  "month_window" TEXT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "agent_policy_budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_approval_requests" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "risk_class" "AutonomousRiskClass" NOT NULL,
  "action_digest" TEXT NOT NULL,
  "action_summary" TEXT NOT NULL,
  "rollback_plan" TEXT,
  "status" "ApprovalRequestStatus" NOT NULL DEFAULT 'PENDING',
  "requested_by" TEXT NOT NULL,
  "decided_by" TEXT,
  "decision_note" TEXT,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "decided_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "agent_approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_kill_switches" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "scope" "KillSwitchScope" NOT NULL,
  "target_id" TEXT NOT NULL DEFAULT '*',
  "active" BOOLEAN NOT NULL DEFAULT false,
  "reason" TEXT,
  "updated_by" TEXT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "agent_kill_switches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_schedules_tenant_id_playbook_key_name_key" ON "agent_schedules"("tenant_id", "playbook_key", "name");
CREATE INDEX "agent_schedules_tenant_id_enabled_next_run_at_idx" ON "agent_schedules"("tenant_id", "enabled", "next_run_at");
CREATE INDEX "agent_schedules_agent_id_idx" ON "agent_schedules"("agent_id");

CREATE UNIQUE INDEX "autonomous_tasks_tenant_id_idempotency_key_key" ON "autonomous_tasks"("tenant_id", "idempotency_key");
CREATE INDEX "autonomous_tasks_tenant_id_status_created_at_idx" ON "autonomous_tasks"("tenant_id", "status", "created_at");
CREATE INDEX "autonomous_tasks_schedule_id_idx" ON "autonomous_tasks"("schedule_id");
CREATE INDEX "autonomous_tasks_agent_id_status_idx" ON "autonomous_tasks"("agent_id", "status");

CREATE INDEX "autonomous_runs_tenant_id_task_id_attempt_idx" ON "autonomous_runs"("tenant_id", "task_id", "attempt");
CREATE INDEX "autonomous_runs_task_id_idx" ON "autonomous_runs"("task_id");
CREATE INDEX "autonomous_runs_status_lease_expires_at_idx" ON "autonomous_runs"("status", "lease_expires_at");
CREATE INDEX "autonomous_runs_agent_id_started_at_idx" ON "autonomous_runs"("agent_id", "started_at");

CREATE UNIQUE INDEX "agent_policy_budgets_tenant_id_scope_key_key" ON "agent_policy_budgets"("tenant_id", "scope_key");

CREATE INDEX "agent_approval_requests_tenant_id_status_expires_at_idx" ON "agent_approval_requests"("tenant_id", "status", "expires_at");
CREATE INDEX "agent_approval_requests_task_id_idx" ON "agent_approval_requests"("task_id");
CREATE INDEX "agent_approval_requests_task_id_action_digest_idx" ON "agent_approval_requests"("task_id", "action_digest");

CREATE UNIQUE INDEX "agent_kill_switches_tenant_id_scope_target_id_key" ON "agent_kill_switches"("tenant_id", "scope", "target_id");
CREATE INDEX "agent_kill_switches_tenant_id_active_idx" ON "agent_kill_switches"("tenant_id", "active");

-- AddForeignKey
ALTER TABLE "autonomous_tasks"
  ADD CONSTRAINT "autonomous_tasks_schedule_id_fkey"
  FOREIGN KEY ("schedule_id") REFERENCES "agent_schedules"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "autonomous_runs"
  ADD CONSTRAINT "autonomous_runs_task_id_fkey"
  FOREIGN KEY ("task_id") REFERENCES "autonomous_tasks"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "agent_approval_requests"
  ADD CONSTRAINT "agent_approval_requests_task_id_fkey"
  FOREIGN KEY ("task_id") REFERENCES "autonomous_tasks"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
