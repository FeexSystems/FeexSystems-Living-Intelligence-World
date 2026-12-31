/**
 * PRIME Scheduler — durable cron ticker creating idempotent `AutonomousTask`
 * rows for due `AgentSchedule` records inside `server/worker.ts`
 * (spec .claude/specs/feex-command-autonomous-ops/, Sprint 2 / S2.3).
 *
 * Inert unless `AUTONOMOUS_OPS_ENABLED === "true"` (fail-closed default).
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../../database";
import { computeActionDigest } from "./action-digest";
import {
  enqueueAutonomousTask,
  reconcileOrphanedRuns,
} from "./autonomous-ops-queue";
import { computeNextCronRunUtc } from "./cron-utc";

export interface PrimeSchedulerTickOptions {
  now?: Date;
  db?: PrismaClient;
  autonomousOpsEnabled?: boolean;
  enqueueFn?: (taskId: string) => Promise<boolean>;
}

export interface PrimeSchedulerTickResult {
  readonly enabled: boolean;
  readonly enqueued: number;
  readonly skipped: number;
  readonly reconciled: number;
  readonly errors: number;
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

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === "P2002"
  );
}

/** Execute one idempotent scheduler tick across enabled due schedules. */
export async function runPrimeSchedulerTick(
  opts: PrimeSchedulerTickOptions = {},
): Promise<PrimeSchedulerTickResult> {
  const enabled =
    opts.autonomousOpsEnabled ?? process.env.AUTONOMOUS_OPS_ENABLED === "true";
  if (!enabled) {
    return { enabled: false, enqueued: 0, skipped: 0, reconciled: 0, errors: 0 };
  }

  const db = opts.db ?? defaultPrisma;
  const now = opts.now ?? new Date();
  const enqueue = opts.enqueueFn ?? enqueueAutonomousTask;

  const reconciled = await reconcileOrphanedRuns(now, db);
  const schedules = await db.agentSchedule.findMany({
    where: { enabled: true },
  });

  let enqueued = 0;
  let skipped = 0;
  let errors = 0;

  for (const schedule of schedules) {
    try {
      // Newly enabled schedule without nextRunAt initializes its next window first.
      if (!schedule.nextRunAt) {
        const nextRunAt = computeNextCronRunUtc(schedule.cronExpression, now);
        await db.agentSchedule.update({
          where: { id: schedule.id },
          data: { nextRunAt },
        });
        skipped += 1;
        continue;
      }

      if (schedule.nextRunAt.getTime() > now.getTime()) {
        skipped += 1;
        continue;
      }

      const windowIso = schedule.nextRunAt.toISOString().slice(0, 16);
      const idempotencyKey = `sched:${schedule.id}:${windowIso}`;

      const existing = await db.autonomousTask.findUnique({
        where: {
          tenantId_idempotencyKey: {
            tenantId: schedule.tenantId,
            idempotencyKey,
          },
        },
      });

      const nextRunAt = computeNextCronRunUtc(schedule.cronExpression, now);

      if (existing) {
        await db.agentSchedule.update({
          where: { id: schedule.id },
          data: { nextRunAt },
        });
        skipped += 1;
        continue;
      }

      const ownedPaths = asStringArray(schedule.ownedPaths);
      const allowedTools = asStringArray(schedule.allowedTools);
      const input = asObject(schedule.inputTemplate);
      const actionDigest = computeActionDigest({
        playbookKey: schedule.playbookKey,
        agentId: schedule.agentId,
        riskClass: schedule.riskClass,
        ownedPaths,
        allowedTools,
        input,
      });

      try {
        const task = await db.autonomousTask.create({
          data: {
            tenantId: schedule.tenantId,
            scheduleId: schedule.id,
            idempotencyKey,
            playbookKey: schedule.playbookKey,
            agentId: schedule.agentId,
            reviewerId: schedule.reviewerId,
            riskClass: schedule.riskClass,
            status: "QUEUED",
            ownedPaths: ownedPaths as Prisma.InputJsonValue,
            allowedTools: allowedTools as Prisma.InputJsonValue,
            objective: `Scheduled execution: ${schedule.name} (${schedule.playbookKey})`,
            input: input as Prisma.InputJsonValue,
            actionDigest,
            budgetCapUsd: schedule.maxCostUsd,
            timeoutSec: schedule.timeoutSec,
            createdBy: "SYSTEM_SCHEDULER",
          },
        });

        await db.agentSchedule.update({
          where: { id: schedule.id },
          data: { lastEnqueuedAt: now, nextRunAt },
        });

        // Gracefully ignore false (Redis down) — task row stays durable in Postgres.
        await enqueue(task.id);
        enqueued += 1;
      } catch (err) {
        if (isUniqueViolation(err)) {
          skipped += 1;
        } else {
          throw err;
        }
      }
    } catch (err) {
      errors += 1;
      console.error(`[prime-scheduler] Failed schedule ${schedule.id}:`, err);
    }
  }

  return { enabled: true, enqueued, skipped, reconciled, errors };
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;

/** Start the periodic PRIME scheduler loop when AUTONOMOUS_OPS_ENABLED === "true". */
export function startPrimeScheduler(intervalMs = 60_000): boolean {
  if (process.env.AUTONOMOUS_OPS_ENABLED !== "true") return false;
  if (schedulerTimer) return true;

  schedulerTimer = setInterval(() => {
    void runPrimeSchedulerTick().catch((err) => {
      console.error("[prime-scheduler] Tick error:", err);
    });
  }, intervalMs);

  return true;
}

/** Stop the periodic PRIME scheduler loop. */
export function stopPrimeScheduler(): void {
  if (!schedulerTimer) return;
  clearInterval(schedulerTimer);
  schedulerTimer = null;
}
