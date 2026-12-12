/**
 * E2B Execution Fabric — Phase 2 job service.
 *
 * Persists sandbox tasks as `ExecutionJob` rows (the control plane owns
 * state — audit §9), adds idempotent submission, per-user concurrency,
 * cancellation via live-sandbox kill, and append-only audit evidence.
 *
 * Scope notes (Phase 2 PoC):
 *  - Execution runs in-process (async, not Bull). A process restart orphans
 *    RUNNING rows — `reconcileOrphanedJobs()` marks them FAILED on next
 *    submit/list. Move to the Bull queue when multi-instance deploys land.
 *  - Cancellation is cooperative: kill() drops the sandbox; the in-flight
 *    command rejects and the job is finalized as CANCELLED.
 */

import { prisma } from "../database";
import { writeAuditLog } from "./audit-log.service";
import {
  e2bExecutionService,
  E2B_COMMAND_PROFILES,
  parseProfileParams,
  type E2BSandboxLike,
} from "./e2b-execution.service";
import { resolveSandboxEgress } from "./omni-egress-policy";
import { enqueueExecutionJob } from "./omni-execution-queue";
import type { ExecutionJob } from "@prisma/client";

const ACTIVE_STATUSES = ["QUEUED", "RUNNING"] as const;
const MAX_ACTIVE_PER_USER = 1;

/** Live sandboxes keyed by job id — enables cancel before the row finishes. */
const liveSandboxes = new Map<string, E2BSandboxLike>();
/** Jobs cancelled while running — finalize overrides adapter outcome. */
const cancelledJobs = new Set<string>();

export class E2BJobError extends Error {
  constructor(
    message: string,
    readonly code: "UNKNOWN_PROFILE" | "INVALID_PARAMS" | "CONCURRENCY_LIMIT" | "NOT_FOUND" | "ALREADY_TERMINAL"
  ) {
    super(message);
    this.name = "E2BJobError";
  }
}

function toApiShape(job: ExecutionJob) {
  return {
    id: job.id,
    profile: job.profile,
    params: job.params ?? undefined,
    status: job.status,
    attempt: job.attempt,
    sandboxId: job.sandboxId,
    exitCode: job.exitCode,
    stdout: job.stdout,
    stderr: job.stderr,
    truncated: job.truncated,
    outputDigest: job.outputDigest,
    error: job.error,
    durationMs: job.durationMs,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}

async function audit(job: ExecutionJob, action: string, extra?: Record<string, unknown>) {
  await writeAuditLog({
    tenantId: job.userId,
    actorId: job.userId,
    resourceType: "ExecutionJob",
    resourceId: job.id,
    action,
    metadata: {
      profile: job.profile,
      params: job.params ?? undefined,
      status: job.status,
      sandboxId: job.sandboxId ?? undefined,
      exitCode: job.exitCode ?? undefined,
      outputDigest: job.outputDigest ?? undefined,
      durationMs: job.durationMs ?? undefined,
      ...extra,
    },
  });
}

export class E2BJobService {
  /**
   * Submit a sandbox task. Idempotent on `idempotencyKey` — a replay returns
   * the original job instead of creating a second sandbox.
   */
  async submitJob(input: {
    userId: string;
    profile: string;
    idempotencyKey?: string;
    params?: Record<string, string>;
  }): Promise<ExecutionJob> {
    if (!E2B_COMMAND_PROFILES[input.profile]) {
      throw new E2BJobError(`unknown command profile '${input.profile}'`, "UNKNOWN_PROFILE");
    }
    const params = parseProfileParams(input.profile, input.params);
    if (params === null) {
      throw new E2BJobError(`invalid params for profile '${input.profile}'`, "INVALID_PARAMS");
    }

    // Orphaned RUNNING/QUEUED rows would hold the concurrency slot forever.
    await this.reconcileOrphanedJobs();

    if (input.idempotencyKey) {
      const existing = await prisma.executionJob.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existing) return existing;
    }

    const active = await prisma.executionJob.count({
      where: { userId: input.userId, status: { in: [...ACTIVE_STATUSES] } },
    });
    if (active >= MAX_ACTIVE_PER_USER) {
      throw new E2BJobError("a sandbox task is already active for this user", "CONCURRENCY_LIMIT");
    }

    let job: ExecutionJob;
    try {
      job = await prisma.executionJob.create({
        data: {
          userId: input.userId,
          profile: input.profile,
          params: params as object,
          status: "QUEUED",
          idempotencyKey: input.idempotencyKey ?? null,
        },
      });
    } catch (err) {
      // Unique-violation on idempotency_key → concurrent replay; return winner.
      if (input.idempotencyKey && typeof err === "object" && err !== null && "code" in err && (err as { code: string }).code === "P2002") {
        const existing = await prisma.executionJob.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (existing) return existing;
      }
      throw err;
    }

    await audit(job, "e2b.job.submitted");
    // G2.8: durable Bull queue when Redis is reachable; in-process fallback
    // keeps the QUEUED row durable either way.
    const enqueued = await enqueueExecutionJob(job.id);
    if (!enqueued) void this.executeJob(job.id).catch(() => undefined);
    return job;
  }

  /**
   * Execute a job already claimed under a lease (G2.8). Called by the Bull
   * processor after processExecutionJob() wins the lease claim.
   */
  async executeClaimedJob(jobId: string, leaseOwner: string): Promise<void> {
    const job = await prisma.executionJob.findUnique({ where: { id: jobId } });
    if (!job || job.status !== "RUNNING" || job.leaseOwner !== leaseOwner) return;
    await this.runClaimedJob(job);
  }

  /** In-process fallback path (no Redis): claim then run. */
  private async executeJob(jobId: string): Promise<void> {
    const claimed = await prisma.executionJob.updateMany({
      where: { id: jobId, status: "QUEUED" },
      data: {
        status: "RUNNING",
        startedAt: new Date(),
        leaseOwner: `inline-${jobId}`,
        leaseExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
      },
    });
    if (claimed.count === 0) return;
    const job = await prisma.executionJob.findUnique({ where: { id: jobId } });
    if (!job) return;
    await this.runClaimedJob(job);
  }

  private async runClaimedJob(job: ExecutionJob): Promise<void> {
    const jobId = job.id;

    try {
      const egress = resolveSandboxEgress();
      const result = await e2bExecutionService.runProfile(job.profile, {
        params: (job.params ?? undefined) as Record<string, string> | undefined,
        allowInternetAccess: egress.allowInternetAccess,
        allowOut: egress.allowOut,
        onSandboxCreated: (sandbox) => {
          liveSandboxes.set(jobId, sandbox);
          void prisma.executionJob
            .update({ where: { id: jobId }, data: { sandboxId: sandbox.sandboxId } })
            .catch(() => undefined);
        },
      });

      const cancelled = cancelledJobs.has(jobId);
      cancelledJobs.delete(jobId);
      const status = cancelled ? "CANCELLED" : result.status.toUpperCase();

      const updated = await prisma.executionJob.update({
        where: { id: jobId },
        data: {
          status,
          exitCode: result.exitCode ?? null,
          stdout: result.stdout ?? null,
          stderr: result.stderr ?? null,
          truncated: result.truncated,
          outputDigest: result.outputDigest ?? null,
          error: result.error ?? null,
          durationMs: result.durationMs,
          finishedAt: new Date(),
          leaseOwner: null,
          leaseExpiresAt: null,
        },
      });
      await audit(updated, cancelled ? "e2b.job.cancelled" : "e2b.job.completed");
    } catch (err) {
      const cancelled = cancelledJobs.has(jobId);
      cancelledJobs.delete(jobId);
      const updated = await prisma.executionJob.update({
        where: { id: jobId },
        data: {
          status: cancelled ? "CANCELLED" : "PROVIDER_ERROR",
          error: err instanceof Error ? err.message.slice(0, 500) : "execution failed",
          finishedAt: new Date(),
          leaseOwner: null,
          leaseExpiresAt: null,
        },
      });
      await audit(updated, cancelled ? "e2b.job.cancelled" : "e2b.job.failed");
    } finally {
      liveSandboxes.delete(jobId);
    }
  }

  async getJob(id: string, userId: string): Promise<ReturnType<typeof toApiShape> | null> {
    const job = await prisma.executionJob.findFirst({ where: { id, userId } });
    return job ? toApiShape(job) : null;
  }

  async listJobs(userId: string, limit = 20) {
    const jobs = await prisma.executionJob.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: Math.min(limit, 50),
    });
    return jobs.map(toApiShape);
  }

  /**
   * Cancel an active job. Kills the live sandbox if one exists; the
   * in-flight command then rejects and executeJob finalizes as CANCELLED.
   */
  async cancelJob(id: string, userId: string) {
    const job = await prisma.executionJob.findFirst({ where: { id, userId } });
    if (!job) throw new E2BJobError("job not found", "NOT_FOUND");
    if (!["QUEUED", "RUNNING"].includes(job.status)) {
      throw new E2BJobError(`job already ${job.status.toLowerCase()}`, "ALREADY_TERMINAL");
    }

    cancelledJobs.add(id);
    const sandbox = liveSandboxes.get(id);
    if (sandbox) {
      try {
        await sandbox.kill();
      } catch {
        // kill failure still leaves the row cancellable — executeJob will
        // finalize CANCELLED when the command settles or the sandbox times out.
      }
    } else if (job.status === "QUEUED") {
      // Never started — finalize immediately.
      const updated = await prisma.executionJob.update({
        where: { id },
        data: { status: "CANCELLED", finishedAt: new Date() },
      });
      cancelledJobs.delete(id);
      await audit(updated, "e2b.job.cancelled");
      return toApiShape(updated);
    }
    return toApiShape(
      await prisma.executionJob.findUniqueOrThrow({ where: { id } })
    );
  }

  /**
   * Rows left RUNNING/QUEUED by a previous process are orphaned — the
   * in-process executor that owned them is gone. Mark them FAILED so they
   * don't block the per-user concurrency slot forever.
   */
  /**
   * G2.8: stale QUEUED rows are orphaned submissions — fail them so they
   * don't hold the concurrency slot. RUNNING rows with expired leases are
   * NOT failed here: the queue's claim path (processExecutionJob) re-claims
   * them, so a crashed worker's job survives via Bull retry.
   */
  async reconcileOrphanedJobs(): Promise<number> {
    const cutoff = new Date(Date.now() - 10 * 60 * 1000);
    const stale = await prisma.executionJob.findMany({
      where: { status: "QUEUED", createdAt: { lt: cutoff } },
      select: { id: true },
    });
    for (const { id } of stale) {
      const updated = await prisma.executionJob.update({
        where: { id },
        data: {
          status: "FAILED",
          error: "orphaned: executor process lost before completion",
          finishedAt: new Date(),
        },
      });
      await audit(updated, "e2b.job.orphaned");
    }
    return stale.length;
  }
}

export const e2bJobService = new E2BJobService();
