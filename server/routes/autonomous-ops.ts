/**
 * FEEX-COMMAND Autonomous Company Operations Control Plane API
 * (spec .claude/specs/feex-command-autonomous-ops/, Sprint 3 / S3.1).
 *
 * Canonical `{ success, data?, error?, meta? }` envelopes via `sendOk`/`sendError`.
 * Tenant scope is always derived server-side from `resolveTenantKey` (`req.tenantKey || req.user.id`).
 * Mutations require `ADMIN` or `SUPER_ADMIN` role.
 */

import { Router, type NextFunction, type Request, type Response } from "express";
import type {
  AutonomousRiskClass,
  AutonomousTaskStatus,
  ApprovalRequestStatus,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import {
  ApprovalDecisionInputSchema,
  AutonomousTaskStatusSchema,
  ApprovalRequestStatusSchema,
  BudgetUpdateInputSchema,
  CreateScheduleInputSchema,
  DispatchTaskInputSchema,
  KillSwitchToggleInputSchema,
  PatchScheduleInputSchema,
  riskExceeds,
} from "../../shared/autonomous-ops";
import { prisma as defaultPrisma } from "../lib/database";
import { authMiddleware } from "../lib/middleware/auth.middleware";
import { resolveTenantKey } from "../lib/middleware/tenant-key.middleware";
import { sendError, sendOk } from "../lib/api-response";
import { loadAgentRoster } from "../lib/services/omni-agent-roster";
import { computeActionDigest } from "../lib/services/autonomous-ops/action-digest";
import { enqueueAutonomousTask } from "../lib/services/autonomous-ops/autonomous-ops-queue";
import { listBudgets, upsertBudget } from "../lib/services/autonomous-ops/budget.service";
import {
  computeNextCronRunUtc,
  parseCronExpression,
} from "../lib/services/autonomous-ops/cron-utc";
import {
  listKillSwitches,
  setKillSwitch,
} from "../lib/services/autonomous-ops/kill-switch.service";
import {
  getPlaybook,
  listPlaybooks,
} from "../lib/services/autonomous-ops/playbook-registry";
import {
  CANONICAL_REGISTRY_VERSION,
  evaluateAutonomousPolicy,
} from "../lib/services/autonomous-ops/policy-engine";

export interface AutonomousOpsRouterDeps {
  db?: PrismaClient;
  enqueueFn?: (taskId: string) => Promise<boolean>;
  autonomousOpsEnabled?: () => boolean;
  r2DraftsEnabled?: () => boolean;
}

const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function toJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

function callerRoleFor(req: Request): "USER" | "ADMIN" | "SUPER_ADMIN" {
  const role = req.user?.role;
  if (role === "SUPER_ADMIN") return "SUPER_ADMIN";
  if (role === "ADMIN") return "ADMIN";
  return "USER";
}

function tenantIdFor(req: Request): string {
  return req.tenantKey || req.user?.id || "";
}

function requireOpsAdmin(req: Request, res: Response, next: NextFunction): void {
  const role = callerRoleFor(req);
  if (role !== "ADMIN" && role !== "SUPER_ADMIN") {
    sendError(req, res, 403, {
      code: "INSUFFICIENT_PRIVILEGES",
      message: "Admin privileges required for autonomous ops mutations",
    });
    return;
  }
  next();
}

export function createAutonomousOpsRouter(deps: AutonomousOpsRouterDeps = {}): Router {
  const router = Router();
  const db = deps.db ?? defaultPrisma;
  const enqueue = deps.enqueueFn ?? enqueueAutonomousTask;
  const isEnabled =
    deps.autonomousOpsEnabled ?? (() => process.env.AUTONOMOUS_OPS_ENABLED === "true");
  const isR2DraftsEnabled =
    deps.r2DraftsEnabled ?? (() => process.env.AUTONOMOUS_OPS_R2_DRAFTS_ENABLED === "true");

  // Every route requires authentication, resolved tenant scope, and no-store caching.
  router.use(authMiddleware, resolveTenantKey, (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  // 1. Overview
  router.get("/overview", async (req: Request, res: Response) => {
    const tenantId = tenantIdFor(req);
    const [
      schedules,
      activeSchedules,
      pendingApprovals,
      runningTasks,
      recentRuns,
      killSwitches,
      budgets,
    ] = await Promise.all([
      db.agentSchedule.count({ where: { tenantId } }),
      db.agentSchedule.count({ where: { tenantId, enabled: true } }),
      db.agentApprovalRequest.count({ where: { tenantId, status: "PENDING" } }),
      db.autonomousTask.count({ where: { tenantId, status: { in: ["QUEUED", "RUNNING"] } } }),
      db.autonomousRun.count({ where: { tenantId } }),
      listKillSwitches(tenantId, db),
      listBudgets(tenantId, db),
    ]);

    return sendOk(req, res, {
      enabled: isEnabled(),
      r2DraftsEnabled: isR2DraftsEnabled(),
      registryVersion: CANONICAL_REGISTRY_VERSION,
      counts: {
        schedules,
        activeSchedules,
        pendingApprovals,
        runningTasks,
        recentRuns,
      },
      killSwitches,
      budgets,
      playbooks: listPlaybooks().map((pb) => ({
        key: pb.key,
        name: pb.name,
        defaultAgentId: pb.defaultAgentId,
        defaultReviewerId: pb.defaultReviewerId,
        defaultCron: pb.defaultCron,
        maxRiskClass: pb.maxRiskClass,
        allowedTools: pb.allowedTools,
        defaultOwnedPaths: pb.defaultOwnedPaths,
      })),
    });
  });

  // 2. List schedules
  router.get("/schedules", async (req: Request, res: Response) => {
    const tenantId = tenantIdFor(req);
    const schedules = await db.agentSchedule.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
    });
    return sendOk(req, res, { schedules });
  });

  // 3. Create schedule
  router.post("/schedules", requireOpsAdmin, async (req: Request, res: Response) => {
    const parsed = CreateScheduleInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(req, res, 400, {
        code: "VALIDATION_ERROR",
        message: "Invalid schedule payload",
        details: parsed.error.flatten(),
      });
    }

    const input = parsed.data;
    const playbook = getPlaybook(input.playbookKey);
    if (!playbook) {
      return sendError(req, res, 400, {
        code: "UNKNOWN_PLAYBOOK",
        message: `Unknown playbook "${input.playbookKey}"`,
      });
    }

    const roster = loadAgentRoster();
    if (!roster.some((a) => a.id === input.agentId)) {
      return sendError(req, res, 400, {
        code: "UNKNOWN_AGENT",
        message: `Unknown agentId "${input.agentId}"`,
      });
    }
    if (!roster.some((a) => a.id === input.reviewerId)) {
      return sendError(req, res, 400, {
        code: "UNKNOWN_AGENT",
        message: `Unknown reviewerId "${input.reviewerId}"`,
      });
    }
    if (riskExceeds(input.riskClass, "R1_COMPUTE") && input.agentId === input.reviewerId) {
      return sendError(req, res, 400, {
        code: "SELF_REVIEW_FORBIDDEN",
        message: "Assignee cannot review its own R2+ schedule",
      });
    }
    if (riskExceeds(input.riskClass, playbook.maxRiskClass)) {
      return sendError(req, res, 400, {
        code: "RISK_CLASS_EXCEEDED",
        message: `Risk class ${input.riskClass} exceeds playbook max ${playbook.maxRiskClass}`,
      });
    }
    if (input.riskClass === "R2_REVERSIBLE_WRITE") {
      if (!isR2DraftsEnabled()) {
        return sendError(req, res, 403, {
          code: "R2_DRAFTS_DISABLED",
          message: "R2 draft schedules require AUTONOMOUS_OPS_R2_DRAFTS_ENABLED=true",
        });
      }
      if (input.inputTemplate.allowDraftWrite !== true) {
        return sendError(req, res, 400, {
          code: "DRAFT_OPT_IN_REQUIRED",
          message: "R2 draft schedules require explicit inputTemplate.allowDraftWrite = true",
        });
      }
    }

    const tools = input.allowedTools.length > 0 ? input.allowedTools : [...playbook.allowedTools];
    const allowset = new Set(playbook.allowedTools);
    const badTools = tools.filter((t) => !allowset.has(t));
    if (badTools.length > 0) {
      return sendError(req, res, 400, {
        code: "TOOL_NOT_ALLOWLISTED",
        message: `Disallowed tool(s): ${badTools.join(", ")}`,
      });
    }

    let nextRunAt: Date | null = null;
    try {
      parseCronExpression(input.cronExpression);
      if (input.enabled) {
        nextRunAt = computeNextCronRunUtc(input.cronExpression, new Date());
      }
    } catch (err) {
      return sendError(req, res, 400, {
        code: "INVALID_CRON",
        message: err instanceof Error ? err.message : "Invalid cron expression",
      });
    }

    const tenantId = tenantIdFor(req);
    const schedule = await db.agentSchedule.create({
      data: {
        tenantId,
        name: input.name,
        playbookKey: input.playbookKey,
        agentId: input.agentId,
        reviewerId: input.reviewerId,
        cronExpression: input.cronExpression,
        timezone: input.timezone,
        riskClass: input.riskClass as AutonomousRiskClass,
        ownedPaths: toJson(
          input.ownedPaths.length > 0 ? input.ownedPaths : [...playbook.defaultOwnedPaths],
        ),
        allowedTools: toJson(tools),
        inputTemplate: toJson(input.inputTemplate),
        maxCostUsd: input.maxCostUsd,
        timeoutSec: input.timeoutSec,
        enabled: input.enabled,
        nextRunAt,
        createdBy: req.user?.id ?? "unknown",
      },
    });
    return sendOk(req, res, { schedule }, { status: 201 });
  });

  // 4. Patch schedule
  router.patch("/schedules/:id", requireOpsAdmin, async (req: Request, res: Response) => {
    const parsed = PatchScheduleInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(req, res, 400, {
        code: "VALIDATION_ERROR",
        message: "Invalid schedule patch payload",
        details: parsed.error.flatten(),
      });
    }

    const tenantId = tenantIdFor(req);
    const existing = await db.agentSchedule.findFirst({
      where: { id: req.params.id, tenantId },
    });
    if (!existing) {
      return sendError(req, res, 404, {
        code: "NOT_FOUND",
        message: "Schedule not found",
      });
    }

    const patch = parsed.data;
    const nextPlaybookKey = patch.playbookKey ?? existing.playbookKey;
    const playbook = getPlaybook(nextPlaybookKey);
    if (!playbook) {
      return sendError(req, res, 400, {
        code: "UNKNOWN_PLAYBOOK",
        message: `Unknown playbook "${nextPlaybookKey}"`,
      });
    }

    const nextAgentId = patch.agentId ?? existing.agentId;
    const nextReviewerId = patch.reviewerId ?? existing.reviewerId;
    const nextRisk = (patch.riskClass ?? existing.riskClass) as AutonomousRiskClass;
    const roster = loadAgentRoster();
    if (!roster.some((a) => a.id === nextAgentId) || !roster.some((a) => a.id === nextReviewerId)) {
      return sendError(req, res, 400, {
        code: "UNKNOWN_AGENT",
        message: "Unknown agentId or reviewerId",
      });
    }
    if (riskExceeds(nextRisk, "R1_COMPUTE") && nextAgentId === nextReviewerId) {
      return sendError(req, res, 400, {
        code: "SELF_REVIEW_FORBIDDEN",
        message: "Assignee cannot review its own R2+ schedule",
      });
    }
    if (riskExceeds(nextRisk, playbook.maxRiskClass)) {
      return sendError(req, res, 400, {
        code: "RISK_CLASS_EXCEEDED",
        message: `Risk class ${nextRisk} exceeds playbook max ${playbook.maxRiskClass}`,
      });
    }
    const nextInputTemplate = patch.inputTemplate ?? asObject(existing.inputTemplate);
    if (nextRisk === "R2_REVERSIBLE_WRITE") {
      if (!isR2DraftsEnabled()) {
        return sendError(req, res, 403, {
          code: "R2_DRAFTS_DISABLED",
          message: "R2 draft schedules require AUTONOMOUS_OPS_R2_DRAFTS_ENABLED=true",
        });
      }
      if (nextInputTemplate.allowDraftWrite !== true) {
        return sendError(req, res, 400, {
          code: "DRAFT_OPT_IN_REQUIRED",
          message: "R2 draft schedules require explicit inputTemplate.allowDraftWrite = true",
        });
      }
    }

    const nextCron = patch.cronExpression ?? existing.cronExpression;
    const nextEnabled = patch.enabled ?? existing.enabled;
    let nextRunAt = existing.nextRunAt;
    if (patch.cronExpression !== undefined || patch.enabled !== undefined) {
      try {
        parseCronExpression(nextCron);
        nextRunAt = nextEnabled ? computeNextCronRunUtc(nextCron, new Date()) : null;
      } catch (err) {
        return sendError(req, res, 400, {
          code: "INVALID_CRON",
          message: err instanceof Error ? err.message : "Invalid cron expression",
        });
      }
    }

    const updated = await db.agentSchedule.update({
      where: { id: existing.id },
      data: {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.playbookKey !== undefined ? { playbookKey: patch.playbookKey } : {}),
        ...(patch.agentId !== undefined ? { agentId: patch.agentId } : {}),
        ...(patch.reviewerId !== undefined ? { reviewerId: patch.reviewerId } : {}),
        ...(patch.cronExpression !== undefined ? { cronExpression: patch.cronExpression } : {}),
        ...(patch.timezone !== undefined ? { timezone: patch.timezone } : {}),
        ...(patch.riskClass !== undefined ? { riskClass: patch.riskClass as AutonomousRiskClass } : {}),
        ...(patch.ownedPaths !== undefined ? { ownedPaths: toJson(patch.ownedPaths) } : {}),
        ...(patch.allowedTools !== undefined ? { allowedTools: toJson(patch.allowedTools) } : {}),
        ...(patch.inputTemplate !== undefined ? { inputTemplate: toJson(patch.inputTemplate) } : {}),
        ...(patch.maxCostUsd !== undefined ? { maxCostUsd: patch.maxCostUsd } : {}),
        ...(patch.timeoutSec !== undefined ? { timeoutSec: patch.timeoutSec } : {}),
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        nextRunAt,
      },
    });
    return sendOk(req, res, { schedule: updated });
  });

  // 5. List tasks
  router.get("/tasks", async (req: Request, res: Response) => {
    const tenantId = tenantIdFor(req);
    const statusParam = typeof req.query.status === "string" ? req.query.status : undefined;
    const statusParsed = statusParam ? AutonomousTaskStatusSchema.safeParse(statusParam) : null;
    if (statusParsed && !statusParsed.success) {
      return sendError(req, res, 400, {
        code: "VALIDATION_ERROR",
        message: "Invalid task status filter",
      });
    }
    const tasks = await db.autonomousTask.findMany({
      where: {
        tenantId,
        ...(statusParsed?.success ? { status: statusParsed.data as AutonomousTaskStatus } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return sendOk(req, res, { tasks });
  });

  // 6. Dispatch ad-hoc task
  router.post("/tasks/dispatch", requireOpsAdmin, async (req: Request, res: Response) => {
    const parsed = DispatchTaskInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(req, res, 400, {
        code: "VALIDATION_ERROR",
        message: "Invalid dispatch payload",
        details: parsed.error.flatten(),
      });
    }

    const input = parsed.data;
    const tenantId = tenantIdFor(req);
    const now = new Date();
    const actionDigest = computeActionDigest({
      playbookKey: input.playbookKey,
      agentId: input.agentId,
      riskClass: input.riskClass,
      ownedPaths: input.ownedPaths,
      allowedTools: input.allowedTools,
      input: input.input,
    });
    const idempotencyKey =
      input.idempotencyKey ?? `manual:${input.playbookKey}:${actionDigest.slice(0, 16)}:${now.getTime()}`;

    const needsApproval = riskExceeds(input.riskClass, "R2_REVERSIBLE_WRITE");
    const task = await db.autonomousTask.create({
      data: {
        tenantId,
        idempotencyKey,
        playbookKey: input.playbookKey,
        agentId: input.agentId,
        reviewerId: input.reviewerId,
        riskClass: input.riskClass as AutonomousRiskClass,
        status: needsApproval ? "AWAITING_APPROVAL" : "PENDING",
        ownedPaths: toJson(input.ownedPaths),
        allowedTools: toJson(input.allowedTools),
        objective: input.objective,
        input: toJson(input.input),
        actionDigest,
        budgetCapUsd: input.budgetCapUsd,
        timeoutSec: input.timeoutSec,
        createdBy: req.user?.id ?? "unknown",
      },
    });

    if (needsApproval) {
      const approval = await db.agentApprovalRequest.create({
        data: {
          tenantId,
          taskId: task.id,
          riskClass: task.riskClass,
          actionDigest,
          actionSummary: input.objective,
          status: "PENDING",
          requestedBy: req.user?.id ?? "unknown",
          expiresAt: new Date(now.getTime() + APPROVAL_TTL_MS),
        },
      });
      return sendOk(req, res, { task, approval, enqueued: false }, { status: 202 });
    }

    const verdict = await evaluateAutonomousPolicy(
      {
        tenantId,
        resourceTenantId: tenantId,
        callerRole: callerRoleFor(req),
        taskId: task.id,
        playbookKey: task.playbookKey,
        agentId: task.agentId,
        reviewerId: task.reviewerId,
        riskClass: task.riskClass,
        ownedPaths: asStringArray(task.ownedPaths),
        allowedTools: asStringArray(task.allowedTools),
        estimatedCostUsd: task.budgetCapUsd,
        actionDigest: task.actionDigest,
        now,
      },
      {
        db,
        autonomousOpsEnabled: isEnabled(),
        r2DraftsEnabled: isR2DraftsEnabled(),
      },
    );

    if (!verdict.allowed) {
      await db.autonomousRun.create({
        data: {
          tenantId,
          taskId: task.id,
          agentId: task.agentId,
          registryVersion: verdict.registryVersion ?? CANONICAL_REGISTRY_VERSION,
          attempt: 0,
          status: "DENIED",
          policyVerdict: toJson(verdict),
          sourceLabel: "ERROR",
          error: verdict.reasons.join("; ") || verdict.code,
          startedAt: now,
          finishedAt: now,
        },
      });
      const updated = await db.autonomousTask.update({
        where: { id: task.id },
        data: {
          status: "BLOCKED",
          lastError: verdict.reasons.join("; ") || verdict.code,
        },
      });
      return sendOk(req, res, { task: updated, verdict, enqueued: false }, { status: 200 });
    }

    const queued = await db.autonomousTask.update({
      where: { id: task.id },
      data: { status: "QUEUED" },
    });
    const enqueued = await enqueue(queued.id);
    return sendOk(req, res, { task: queued, verdict, enqueued }, { status: 201 });
  });

  // 7. Run audit ledger
  router.get("/runs", async (req: Request, res: Response) => {
    const tenantId = tenantIdFor(req);
    const runs = await db.autonomousRun.findMany({
      where: { tenantId },
      orderBy: { startedAt: "desc" },
      take: 50,
    });
    return sendOk(req, res, { runs });
  });

  // 8. Approval inbox
  router.get("/approvals", async (req: Request, res: Response) => {
    const tenantId = tenantIdFor(req);
    const statusParam = typeof req.query.status === "string" ? req.query.status : undefined;
    const statusParsed = statusParam ? ApprovalRequestStatusSchema.safeParse(statusParam) : null;
    if (statusParsed && !statusParsed.success) {
      return sendError(req, res, 400, {
        code: "VALIDATION_ERROR",
        message: "Invalid approval status filter",
      });
    }
    const approvals = await db.agentApprovalRequest.findMany({
      where: {
        tenantId,
        ...(statusParsed?.success ? { status: statusParsed.data as ApprovalRequestStatus } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return sendOk(req, res, { approvals });
  });

  // 9. Decide approval request
  router.post("/approvals/:id/decide", requireOpsAdmin, async (req: Request, res: Response) => {
    const parsed = ApprovalDecisionInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(req, res, 400, {
        code: "VALIDATION_ERROR",
        message: "Invalid approval decision payload",
        details: parsed.error.flatten(),
      });
    }

    const tenantId = tenantIdFor(req);
    const existing = await db.agentApprovalRequest.findFirst({
      where: { id: req.params.id, tenantId },
    });
    if (!existing) {
      return sendError(req, res, 404, {
        code: "NOT_FOUND",
        message: "Approval request not found",
      });
    }

    const now = new Date();
    if (existing.status !== "PENDING") {
      return sendError(req, res, 409, {
        code: "APPROVAL_ALREADY_DECIDED",
        message: `Approval request is already ${existing.status}`,
      });
    }
    if (existing.expiresAt.getTime() <= now.getTime()) {
      await db.agentApprovalRequest.update({
        where: { id: existing.id },
        data: { status: "EXPIRED" },
      });
      return sendError(req, res, 409, {
        code: "APPROVAL_EXPIRED",
        message: "Approval request has expired",
      });
    }

    const decision = parsed.data;
    if (decision.actionDigest !== existing.actionDigest) {
      return sendError(req, res, 409, {
        code: "APPROVAL_DIGEST_MISMATCH",
        message: "Provided actionDigest does not match the pending approval request",
      });
    }
    if (
      decision.decision === "APPROVED" &&
      existing.riskClass === "R4_IRREVERSIBLE" &&
      (!decision.rollbackPlan || decision.rollbackPlan.trim().length === 0)
    ) {
      return sendError(req, res, 400, {
        code: "ROLLBACK_PLAN_REQUIRED",
        message: "Approved R4_IRREVERSIBLE requests require a non-empty rollbackPlan",
      });
    }

    const approval = await db.agentApprovalRequest.update({
      where: { id: existing.id },
      data: {
        status: decision.decision,
        decidedBy: req.user?.id ?? "unknown",
        decisionNote: decision.note ?? null,
        rollbackPlan: decision.rollbackPlan ?? existing.rollbackPlan ?? null,
        decidedAt: now,
      },
    });

    const task = await db.autonomousTask.update({
      where: { id: existing.taskId },
      data: {
        status: decision.decision === "APPROVED" ? "QUEUED" : "CANCELLED",
        lastError: decision.decision === "REJECTED" ? decision.note ?? "Rejected by operator" : null,
      },
    });

    let enqueued = false;
    if (decision.decision === "APPROVED" && isEnabled()) {
      enqueued = await enqueue(task.id);
    }

    return sendOk(req, res, { approval, task, enqueued });
  });

  // 10–11. Kill-switches
  router.get("/kill-switches", async (req: Request, res: Response) => {
    const tenantId = tenantIdFor(req);
    const killSwitches = await listKillSwitches(tenantId, db);
    return sendOk(req, res, { killSwitches });
  });

  router.put("/kill-switches", requireOpsAdmin, async (req: Request, res: Response) => {
    const parsed = KillSwitchToggleInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(req, res, 400, {
        code: "VALIDATION_ERROR",
        message: "Invalid kill-switch payload",
        details: parsed.error.flatten(),
      });
    }

    const killSwitch = await setKillSwitch(
      {
        tenantId: tenantIdFor(req),
        scope: parsed.data.scope,
        targetId: parsed.data.targetId,
        active: parsed.data.active,
        reason: parsed.data.reason,
        updatedBy: req.user?.id ?? "unknown",
      },
      db,
    );
    return sendOk(req, res, { killSwitch });
  });

  // 12–13. Budgets
  router.get("/budgets", async (req: Request, res: Response) => {
    const tenantId = tenantIdFor(req);
    const budgets = await listBudgets(tenantId, db);
    return sendOk(req, res, { budgets });
  });

  router.put("/budgets", requireOpsAdmin, async (req: Request, res: Response) => {
    const parsed = BudgetUpdateInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(req, res, 400, {
        code: "VALIDATION_ERROR",
        message: "Invalid budget payload",
        details: parsed.error.flatten(),
      });
    }

    const budget = await upsertBudget(
      {
        tenantId: tenantIdFor(req),
        scopeKey: parsed.data.scopeKey,
        dailyCapUsd: parsed.data.dailyCapUsd,
        monthlyCapUsd: parsed.data.monthlyCapUsd,
        maxConcurrent: parsed.data.maxConcurrent,
      },
      db,
    );
    return sendOk(req, res, { budget });
  });

  // Unused helper reference guard for future payload inspection extensions
  void asObject;

  return router;
}

export default createAutonomousOpsRouter();
