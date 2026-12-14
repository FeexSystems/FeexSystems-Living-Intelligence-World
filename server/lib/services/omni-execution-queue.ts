/**
 * OMNI execution queue (spec gate G2.8).
 *
 * Durable Bull queue for ExecutionJob rows. Producers enqueue { jobId };
 * the processor claims the row with a lease (leaseOwner + leaseExpiresAt)
 * before executing, so Bull retries/stalled jobs can't double-run a live
 * sandbox. Falls back to in-process execution only when Redis is
 * unreachable — the QUEUED row remains durable either way and
 * reconcileOrphanedJobs() fails rows whose lease expired.
 */

import Bull from "bull";
import { randomUUID } from "crypto";
import { prisma } from "../database";
import { e2bJobService } from "./e2b-job.service";

export const OMNI_EXECUTION_QUEUE = "omni-execution-jobs";
// Must exceed the longest profile timeout (10min) + sandbox buffer.
export const EXECUTION_LEASE_MS = 15 * 60 * 1000;

let queue: Bull.Queue<{ jobId: string }> | null = null;
let redisDisabled = false;

function getQueue(): Bull.Queue<{ jobId: string }> | null {
  // Unit tests exercise processExecutionJob directly — never open a real
  // Redis connection under Vitest.
  if (redisDisabled || process.env.VITEST) return null;
  if (!queue) {
    try {
      queue = new Bull<{ jobId: string }>(OMNI_EXECUTION_QUEUE, {
        redis: {
          host: process.env.REDIS_HOST || "localhost",
          port: parseInt(process.env.REDIS_PORT || "6379"),
          password: process.env.REDIS_PASSWORD,
          db: parseInt(process.env.REDIS_DB || "0"),
        },
        defaultJobOptions: {
          attempts: 2,
          backoff: { type: "fixed", delay: 5000 },
          removeOnComplete: 100,
          removeOnFail: 50,
        },
      });
      queue.on("error", () => {
        // Redis down — degrade to in-process execution; rows stay durable.
        redisDisabled = true;
      });
      // Same-process consumption, matching ai-queue.service.ts convention.
      // Any replica that can reach Redis may claim jobs — the DB lease
      // (leaseOwner/leaseExpiresAt) is the mutual-exclusion boundary.
      queue.process("execute", 2, async (bullJob: Bull.Job<{ jobId: string }>) => {
        await processExecutionJob(bullJob.data.jobId, `bull-${bullJob.id ?? randomUUID()}`);
      });
    } catch {
      redisDisabled = true;
      return null;
    }
  }
  return queue;
}

/** Enqueue a durable execution job. Returns false when Redis is unavailable. */
export async function enqueueExecutionJob(jobId: string): Promise<boolean> {
  const q = getQueue();
  if (!q) return false;
  try {
    // Bull's add() can block on a half-open Redis connection — bound it so
    // submitJob degrades to in-process execution instead of hanging.
    await Promise.race([
      q.add("execute", { jobId }, { jobId }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("enqueue timeout")), 2000)),
    ]);
    return true;
  } catch {
    redisDisabled = true;
    return false;
  }
}

/**
 * Claim + execute one ExecutionJob under a lease. Exported for the Bull
 * processor and for tests; safe to call directly.
 * Returns true when this caller executed the job, false when the lease
 * was already held or the job left QUEUED.
 */
export async function processExecutionJob(jobId: string, leaseOwner?: string): Promise<boolean> {
  const owner = leaseOwner ?? `exec-${randomUUID()}`;
  const now = new Date();
  const leaseExpiresAt = new Date(now.getTime() + EXECUTION_LEASE_MS);

  // Atomic claim: QUEUED, or RUNNING with an expired lease (crashed worker).
  const claimed = await prisma.executionJob.updateMany({
    where: {
      id: jobId,
      OR: [
        { status: "QUEUED" },
        { status: "RUNNING", leaseExpiresAt: { lt: now } },
      ],
    },
    data: {
      status: "RUNNING",
      leaseOwner: owner,
      leaseExpiresAt,
      startedAt: now,
      attempt: { increment: 1 },
    },
  });
  if (claimed.count === 0) return false;

  await e2bJobService.executeClaimedJob(jobId, owner);
  return true;
}

/** Test hook. */
export function resetExecutionQueueForTests(): void {
  queue = null;
  redisDisabled = false;
}
