/**
 * Autonomous Ops Bull Queue, Atomic DB Lease Claim & Orphan Reconciliation
 * (spec .claude/specs/feex-command-autonomous-ops/, Sprint 2 / S2.2).
 *
 * Mirrors `omni-execution-queue.ts`:
 *   - Uses `bullCreateClient()` for Sentinel-safe HA connections.
 *   - Never opens Redis under `process.env.VITEST`.
 *   - Degrades gracefully when Redis is unavailable (rows stay durable in Postgres).
 *   - Re-evaluates the 9-step R0–R4 `PolicyEngine` post-claim before execution.
 *   - Never translates a timeout into success.
 */

import Bull from "bull";
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../../database";
import { bullCreateClient } from "../../bull-redis";
import { recordRunSpend } from "./budget.service";
import {
  CANONICAL_REGISTRY_VERSION,
  evaluateAutonomousPolicy,
  type PolicyEngineDeps,
} from "./policy-engine";
import {
  getPlaybook,
  type AutonomousPlaybookDefinition,
} from "./playbook-registry";

export const AUTONOMOUS_OPS_QUEUE = "autonomous-ops-tasks";

let queue: Bull.Queue<{ taskId: string }> | null = null;
let redisDisabled = false;

function getQueue(): Bull.Queue<{ taskId: string }> | null {
  if (redisDisabled || process.env.VITEST) return null;
  if (!queue) {
    try {
      queue = new Bull<{ taskId: string }>(AUTONOMOUS_OPS_QUEUE, {
        createClient: bullCreateClient(),
        defaultJobOptions: {
          attempts: 2,
          backoff: { type: "exponential", delay: 10_000 },
          removeOnComplete: 100,
          removeOnFail: 100,
        },
      });
      queue.on("error", () => {
        redisDisabled = true;
      });
      queue.process("execute", 2, async (bullJob: Bull.Job<{ taskId: string }>) => {
        await processAutonomousTask(bullJob.data.taskId, {
          leaseOwner: `ops-bull-${bullJob.id ?? randomUUID()}`,
        });
      });
    } catch {
      redisDisabled = true;
      return null;
    }
  }
  return queue;
}

/** Start the Bull consumer when AUTONOMOUS_OPS_ENABLED === "true". */
export function startAutonomousOpsQueue(): boolean {
  if (process.env.AUTONOMOUS_OPS_ENABLED !== "true") return false;
  return getQueue() !== null;
}

/** Gracefully close the Bull queue connection. */
export async function stopAutonomousOpsQueue(): Promise<void> {
  if (!queue) return;
  const active = queue;
  queue = null;
  try {
    await active.close();
  } catch {
    /* ignore close errors on shutdown */
  }
}

/** Enqueue a durable AutonomousTask ID. Returns false when Redis is unavailable. */
export async function enqueueAutonomousTask(taskId: string): Promise<boolean> {
  const q = getQueue();
  if (!q) return false;
  try {
    await Promise.race([
      q.add("execute", { taskId }, { jobId: taskId }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("enqueue timeout")), 2000),
      ),
    ]);
    return true;
  } catch {
    redisDisabled = true;
    return false;
  }
}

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

export interface ProcessAutonomousTaskOptions {
  leaseOwner?: string;
  now?: Date;
  db?: PrismaClient;
  autonomousOpsEnabled?: boolean;
  r2DraftsEnabled?: boolean;
  policyDeps?: PolicyEngineDeps;
  playbooks?: Readonly<Record<string, AutonomousPlaybookDefinition>>;
  timeoutMsOverride?: number;
}

export interface ProcessAutonomousTaskResult {
  readonly claimed: boolean;
  readonly reason?: string;
  readonly runId?: string;
  readonly status?: "COMPLETED" | "DENIED" | "FAILED" | "TIMED_OUT";
}

const APPROVAL_DENIAL_CODES = new Set([
  "APPROVAL_REQUIRED",
  "R4_DEFAULT_DENY",
  "ROLLBACK_PLAN_REQUIRED",
  "APPROVAL_DIGEST_MISMATCH",
]);

/**
 * Atomically claim, re-authorize, and execute one AutonomousTask under a DB lease.
 * Safe across multiple concurrent worker replicas.
 */
export async function processAutonomousTask(
  taskId: string,
  opts: ProcessAutonomousTaskOptions = {},
): Promise<ProcessAutonomousTaskResult> {
  const db = opts.db ?? defaultPrisma;
  const now = opts.now ?? new Date();
  const enabled =
    opts.autonomousOpsEnabled ?? process.env.AUTONOMOUS_OPS_ENABLED === "true";

  if (!enabled) {
    return { claimed: false, reason: "OPS_DISABLED" };
  }

  const task = await db.autonomousTask.findUnique({ where: { id: taskId } });
  if (!task) {
    return { claimed: false, reason: "NOT_FOUND" };
  }

  // Atomic DB lease claim: only one worker can transition QUEUED -> RUNNING.
  const claim = await db.autonomousTask.updateMany({
    where: {
      id: taskId,
      status: "QUEUED",
      attempts: { lt: task.maxAttempts },
    },
    data: {
      status: "RUNNING",
      attempts: { increment: 1 },
    },
  });
  if (claim.count === 0) {
    return { claimed: false, reason: "ALREADY_CLAIMED_OR_EXHAUSTED" };
  }

  const attempt = task.attempts + 1;
  const owner = opts.leaseOwner ?? `ops-${randomUUID()}`;
  const timeoutMs =
    opts.timeoutMsOverride !== undefined
      ? opts.timeoutMsOverride
      : Math.max(1000, task.timeoutSec * 1000);
  const leaseExpiresAt = new Date(now.getTime() + timeoutMs + 60_000);

  // Re-check policy post-claim (kill-switch/budget/approval may have changed while queued).
  const verdict = await evaluateAutonomousPolicy(
    {
      tenantId: task.tenantId,
      resourceTenantId: task.tenantId,
      callerRole: "SYSTEM_SCHEDULER",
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
      autonomousOpsEnabled: enabled,
      ...(opts.r2DraftsEnabled !== undefined ? { r2DraftsEnabled: opts.r2DraftsEnabled } : {}),
      ...opts.policyDeps,
    },
  );

  if (!verdict.allowed) {
    const deniedRun = await db.autonomousRun.create({
      data: {
        tenantId: task.tenantId,
        taskId: task.id,
        agentId: task.agentId,
        registryVersion: verdict.registryVersion ?? CANONICAL_REGISTRY_VERSION,
        attempt,
        status: "DENIED",
        leaseOwner: owner,
        policyVerdict: toJson(verdict),
        sourceLabel: "ERROR",
        error: verdict.reasons.join("; ") || verdict.code,
        startedAt: now,
        finishedAt: now,
      },
    });
    const nextTaskStatus = APPROVAL_DENIAL_CODES.has(verdict.code)
      ? "AWAITING_APPROVAL"
      : "BLOCKED";
    await db.autonomousTask.update({
      where: { id: task.id },
      data: {
        status: nextTaskStatus,
        lastError: verdict.reasons.join("; ") || verdict.code,
      },
    });
    return {
      claimed: true,
      runId: deniedRun.id,
      status: "DENIED",
      reason: verdict.code,
    };
  }

  const run = await db.autonomousRun.create({
    data: {
      tenantId: task.tenantId,
      taskId: task.id,
      agentId: task.agentId,
      registryVersion: verdict.registryVersion ?? CANONICAL_REGISTRY_VERSION,
      attempt,
      status: "RUNNING",
      leaseOwner: owner,
      leaseExpiresAt,
      policyVerdict: toJson(verdict),
      sourceLabel: "UNAVAILABLE",
      startedAt: now,
    },
  });

  const playbook = opts.playbooks
    ? opts.playbooks[task.playbookKey] ?? null
    : getPlaybook(task.playbookKey);

  if (!playbook) {
    const msg = `No registered playbook executor for "${task.playbookKey}"`;
    await db.autonomousRun.update({
      where: { id: run.id },
      data: {
        status: "FAILED",
        sourceLabel: "ERROR",
        error: msg,
        finishedAt: new Date(),
        durationMs: Math.max(0, Date.now() - now.getTime()),
      },
    });
    await db.autonomousTask.update({
      where: { id: task.id },
      data: { status: "FAILED", lastError: msg },
    });
    return { claimed: true, runId: run.id, status: "FAILED", reason: "PLAYBOOK_MISSING" };
  }

  const startMs = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      playbook.execute({
        tenantId: task.tenantId,
        taskId: task.id,
        runId: run.id,
        agentId: task.agentId,
        reviewerId: task.reviewerId,
        idempotencyKey: task.idempotencyKey,
        input: asObject(task.input),
        db,
        now,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(`Playbook timed out after ${timeoutMs}ms`);
          err.name = "TimeoutError";
          reject(err);
        }, timeoutMs);
      }),
    ]);

    const finishedAt = new Date();
    const durationMs = Math.max(0, Date.now() - startMs);

    await db.autonomousRun.update({
      where: { id: run.id },
      data: {
        status: "COMPLETED",
        sourceLabel: result.sourceLabel,
        summary: result.summary,
        outputDigest: result.outputDigest,
        evidenceRefs: toJson(result.evidenceRefs),
        commitSha: result.commitSha ?? null,
        costUsd: result.costUsd,
        tokensUsed: result.tokensUsed ?? null,
        durationMs,
        finishedAt,
      },
    });

    if (result.costUsd > 0) {
      await recordRunSpend(
        {
          tenantId: task.tenantId,
          agentId: task.agentId,
          costUsd: result.costUsd,
          now: finishedAt,
        },
        db,
      );
    }

    await db.autonomousTask.update({
      where: { id: task.id },
      data: {
        status: "COMPLETED",
        evidenceRefs: toJson(result.evidenceRefs),
        lastError: null,
      },
    });

    return { claimed: true, runId: run.id, status: "COMPLETED" };
  } catch (err) {
    const finishedAt = new Date();
    const durationMs = Math.max(0, Date.now() - startMs);
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    const message = err instanceof Error ? err.message : "Unknown playbook execution error";
    const runStatus = isTimeout ? "TIMED_OUT" : "FAILED";
    const canRetry = attempt < task.maxAttempts;

    await db.autonomousRun.update({
      where: { id: run.id },
      data: {
        status: runStatus,
        sourceLabel: "ERROR",
        error: message,
        durationMs,
        finishedAt,
      },
    });

    await db.autonomousTask.update({
      where: { id: task.id },
      data: {
        status: canRetry ? "QUEUED" : "FAILED",
        lastError: message,
      },
    });

    return { claimed: true, runId: run.id, status: runStatus, reason: message };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Reconcile CLAIMED/RUNNING runs whose DB lease expired (worker crash/stall).
 * Marks expired runs TIMED_OUT and requeues retryable tasks.
 */
export async function reconcileOrphanedRuns(
  now: Date = new Date(),
  db: PrismaClient = defaultPrisma,
): Promise<number> {
  const orphans = await db.autonomousRun.findMany({
    where: {
      status: { in: ["CLAIMED", "RUNNING"] },
      leaseExpiresAt: { lt: now },
    },
  });
  if (orphans.length === 0) return 0;

  let reconciled = 0;
  for (const run of orphans) {
    await db.autonomousRun.update({
      where: { id: run.id },
      data: {
        status: "TIMED_OUT",
        sourceLabel: "ERROR",
        error: "Lease expired (worker crash or stall)",
        finishedAt: now,
      },
    });
    const task = await db.autonomousTask.findUnique({ where: { id: run.taskId } });
    if (task && task.status === "RUNNING") {
      const canRetry = task.attempts < task.maxAttempts;
      await db.autonomousTask.update({
        where: { id: task.id },
        data: {
          status: canRetry ? "QUEUED" : "FAILED",
          lastError: "Lease expired (worker crash or stall)",
        },
      });
    }
    reconciled += 1;
  }
  return reconciled;
}

/** Test hook. */
export function resetAutonomousOpsQueueForTests(): void {
  queue = null;
  redisDisabled = false;
}
