import { describe, expect, it, vi } from "vitest";
import { prismaMock } from "@server/test/prisma-mock";
import { computeNextCronRunUtc } from "../cron-utc";
import { runPrimeSchedulerTick } from "../prime-scheduler";

describe("cron-utc", () => {
  it("computes next UTC occurrence for daily, step, and weekly expressions", () => {
    const ref = new Date("2026-12-31T01:10:00Z"); // Thursday
    expect(computeNextCronRunUtc("0 2 * * *", ref).toISOString()).toBe(
      "2026-12-31T02:00:00.000Z",
    );
    expect(computeNextCronRunUtc("*/15 * * * *", ref).toISOString()).toBe(
      "2026-12-31T01:15:00.000Z",
    );
    expect(computeNextCronRunUtc("0 5 * * 1", ref).toISOString()).toBe(
      "2027-01-04T05:00:00.000Z",
    );
  });

  it("rejects malformed cron expressions", () => {
    expect(() => computeNextCronRunUtc("0 2 * *")).toThrow();
    expect(() => computeNextCronRunUtc("99 2 * * *")).toThrow();
    expect(() => computeNextCronRunUtc("*/0 * * * *")).toThrow();
  });
});

describe("prime-scheduler", () => {
  it("stays inert when AUTONOMOUS_OPS_ENABLED is false", async () => {
    const enqueueFn = vi.fn().mockResolvedValue(true);
    const res = await runPrimeSchedulerTick({
      db: prismaMock,
      autonomousOpsEnabled: false,
      enqueueFn,
    });
    expect(res).toEqual({
      enabled: false,
      enqueued: 0,
      skipped: 0,
      reconciled: 0,
      errors: 0,
    });
    expect(enqueueFn).not.toHaveBeenCalled();
  });

  it("enqueues due schedules idempotently and advances nextRunAt", async () => {
    const dueAt = new Date("2026-12-31T02:00:00Z");
    const now = new Date("2026-12-31T02:05:00Z");

    const schedule = await prismaMock.agentSchedule.create({
      data: {
        tenantId: "tenant-a",
        name: "Nightly Repo Drift",
        playbookKey: "repo-drift-scan",
        agentId: "A2",
        reviewerId: "A1",
        cronExpression: "0 2 * * *",
        riskClass: "R0_READ",
        ownedPaths: ["docs/audit/"],
        allowedTools: ["git.status", "world.repo_inventory"],
        enabled: true,
        nextRunAt: dueAt,
        createdBy: "admin-1",
      },
    });

    const enqueueFn = vi.fn().mockResolvedValue(true);
    const first = await runPrimeSchedulerTick({
      db: prismaMock,
      autonomousOpsEnabled: true,
      now,
      enqueueFn,
    });
    expect(first.enqueued).toBe(1);
    expect(first.errors).toBe(0);
    expect(enqueueFn).toHaveBeenCalledTimes(1);

    const updated = await prismaMock.agentSchedule.findUnique({
      where: { id: schedule.id },
    });
    expect(updated?.nextRunAt?.toISOString()).toBe("2027-01-01T02:00:00.000Z");

    // Re-running tick at the same time skips — never creates a duplicate task
    const second = await runPrimeSchedulerTick({
      db: prismaMock,
      autonomousOpsEnabled: true,
      now,
      enqueueFn,
    });
    expect(second.enqueued).toBe(0);
    expect(second.skipped).toBe(1);

    const tasks = await prismaMock.autonomousTask.findMany({
      where: { tenantId: "tenant-a" },
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.idempotencyKey).toBe(`sched:${schedule.id}:2026-12-31T02:00`);
  });

  it("initializes nextRunAt without double-firing newly enabled schedules", async () => {
    const now = new Date("2026-12-31T01:10:00Z");
    const schedule = await prismaMock.agentSchedule.create({
      data: {
        tenantId: "tenant-a",
        name: "Security Digest",
        playbookKey: "security-posture-digest",
        agentId: "E1",
        reviewerId: "E4",
        cronExpression: "0 3 * * *",
        enabled: true,
        nextRunAt: null,
        createdBy: "admin-1",
      },
    });

    const enqueueFn = vi.fn().mockResolvedValue(true);
    const res = await runPrimeSchedulerTick({
      db: prismaMock,
      autonomousOpsEnabled: true,
      now,
      enqueueFn,
    });
    expect(res.enqueued).toBe(0);
    expect(res.skipped).toBe(1);
    expect(enqueueFn).not.toHaveBeenCalled();

    const updated = await prismaMock.agentSchedule.findUnique({
      where: { id: schedule.id },
    });
    expect(updated?.nextRunAt?.toISOString()).toBe("2026-12-31T03:00:00.000Z");
  });
});
