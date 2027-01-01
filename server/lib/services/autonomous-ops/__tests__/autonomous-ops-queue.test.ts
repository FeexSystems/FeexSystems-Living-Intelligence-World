import { describe, expect, it, vi } from "vitest";
import { prismaMock } from "@server/test/prisma-mock";
import { computeActionDigest } from "../action-digest";
import {
  processAutonomousTask,
  reconcileOrphanedRuns,
} from "../autonomous-ops-queue";
import { setKillSwitch } from "../kill-switch.service";
import type { AutonomousPlaybookDefinition } from "../playbook-registry";

const TEST_ROSTER = [
  { id: "A1", name: "Architect", team: "A", ownsPaths: ["docs/architecture/"] },
  { id: "A2", name: "Auditor", team: "A", ownsPaths: ["docs/audit/"] },
];

async function seedQueuedTask(overrides: Partial<{
  idempotencyKey: string;
  maxAttempts: number;
  budgetCapUsd: number;
  ownedPaths: string[];
}> = {}) {
  const ownedPaths = overrides.ownedPaths ?? ["docs/audit/"];
  const allowedTools = ["git.status"];
  const actionDigest = computeActionDigest({
    playbookKey: "repo-drift-scan",
    agentId: "A2",
    riskClass: "R0_READ",
    ownedPaths,
    allowedTools,
    input: {},
  });
  return prismaMock.autonomousTask.create({
    data: {
      tenantId: "tenant-a",
      idempotencyKey: overrides.idempotencyKey ?? "task-1",
      playbookKey: "repo-drift-scan",
      agentId: "A2",
      reviewerId: "A1",
      riskClass: "R0_READ",
      status: "QUEUED",
      ownedPaths,
      allowedTools,
      objective: "Scan repo drift",
      input: {},
      actionDigest,
      budgetCapUsd: overrides.budgetCapUsd ?? 0.25,
      maxAttempts: overrides.maxAttempts ?? 2,
      createdBy: "SYSTEM_SCHEDULER",
    },
  });
}

describe("autonomous-ops-queue", () => {
  it("fails closed when AUTONOMOUS_OPS_ENABLED is false", async () => {
    const task = await seedQueuedTask();
    const res = await processAutonomousTask(task.id, {
      db: prismaMock,
      autonomousOpsEnabled: false,
    });
    expect(res).toEqual({ claimed: false, reason: "OPS_DISABLED" });
    const reloaded = await prismaMock.autonomousTask.findUnique({ where: { id: task.id } });
    expect(reloaded?.status).toBe("QUEUED");
  });

  it("completes a claimed task, records spend, and prevents double-claiming", async () => {
    const task = await seedQueuedTask();
    const execMock = vi.fn().mockResolvedValue({
      sourceLabel: "LIVE" as const,
      summary: "Scan clean",
      metrics: { ok: true },
      evidenceRefs: [{ kind: "inventory", id: "e1", observedAt: "2026-12-31T15:00:00Z" }],
      costUsd: 0.12,
      tokensUsed: 420,
      outputDigest: "a".repeat(64),
    });
    const playbooks: Record<string, AutonomousPlaybookDefinition> = {
      "repo-drift-scan": {
        key: "repo-drift-scan",
        name: "Repo Drift",
        defaultAgentId: "A2",
        defaultReviewerId: "A1",
        defaultCron: "0 2 * * *",
        maxRiskClass: "R0_READ",
        allowedTools: ["git.status"],
        defaultOwnedPaths: ["docs/audit/"],
        execute: execMock,
      },
    };

    const first = await processAutonomousTask(task.id, {
      db: prismaMock,
      autonomousOpsEnabled: true,
      policyDeps: { roster: TEST_ROSTER },
      playbooks,
      leaseOwner: "worker-1",
    });
    expect(first.claimed).toBe(true);
    expect(first.status).toBe("COMPLETED");
    expect(execMock).toHaveBeenCalledTimes(1);

    // Second worker cannot re-claim a completed task
    const second = await processAutonomousTask(task.id, {
      db: prismaMock,
      autonomousOpsEnabled: true,
      policyDeps: { roster: TEST_ROSTER },
      playbooks,
      leaseOwner: "worker-2",
    });
    expect(second.claimed).toBe(false);
    expect(execMock).toHaveBeenCalledTimes(1);

    const budget = await prismaMock.agentPolicyBudget.findUnique({
      where: { tenantId_scopeKey: { tenantId: "tenant-a", scopeKey: "tenant" } },
    });
    expect(budget?.dailySpentUsd).toBeCloseTo(0.12, 5);
  });

  it("aborts post-claim when kill-switch trips while queued and writes DENIED run", async () => {
    const task = await seedQueuedTask();
    await setKillSwitch(
      {
        tenantId: "tenant-a",
        scope: "GLOBAL",
        targetId: "*",
        active: true,
        reason: "emergency pause",
        updatedBy: "admin",
      },
      prismaMock,
    );
    const execMock = vi.fn();
    const res = await processAutonomousTask(task.id, {
      db: prismaMock,
      autonomousOpsEnabled: true,
      policyDeps: { roster: TEST_ROSTER },
      playbooks: {
        "repo-drift-scan": {
          key: "repo-drift-scan",
          name: "Repo Drift",
          defaultAgentId: "A2",
          defaultReviewerId: "A1",
          defaultCron: "0 2 * * *",
          maxRiskClass: "R0_READ",
          allowedTools: ["git.status"],
          defaultOwnedPaths: ["docs/audit/"],
          execute: execMock,
        },
      },
    });
    expect(res.claimed).toBe(true);
    expect(res.status).toBe("DENIED");
    expect(res.reason).toBe("KILL_SWITCH_ACTIVE");
    expect(execMock).not.toHaveBeenCalled();

    const updated = await prismaMock.autonomousTask.findUnique({ where: { id: task.id } });
    expect(updated?.status).toBe("BLOCKED");
  });

  it("never translates timeout into success and marks FAILED once attempts are exhausted", async () => {
    const task = await seedQueuedTask({ maxAttempts: 1 });
    const playbooks: Record<string, AutonomousPlaybookDefinition> = {
      "repo-drift-scan": {
        key: "repo-drift-scan",
        name: "Slow Scan",
        defaultAgentId: "A2",
        defaultReviewerId: "A1",
        defaultCron: "0 2 * * *",
        maxRiskClass: "R0_READ",
        allowedTools: ["git.status"],
        defaultOwnedPaths: ["docs/audit/"],
        execute: () => new Promise(() => {}), // hangs forever
      },
    };

    const res = await processAutonomousTask(task.id, {
      db: prismaMock,
      autonomousOpsEnabled: true,
      policyDeps: { roster: TEST_ROSTER },
      playbooks,
      timeoutMsOverride: 25,
    });
    expect(res.status).toBe("TIMED_OUT");

    const updatedTask = await prismaMock.autonomousTask.findUnique({ where: { id: task.id } });
    expect(updatedTask?.status).toBe("FAILED");
    const run = await prismaMock.autonomousRun.findUnique({ where: { id: res.runId! } });
    expect(run?.sourceLabel).toBe("ERROR");
    expect(run?.status).toBe("TIMED_OUT");
  });

  it("reconciles expired leases by marking runs TIMED_OUT and requeuing retryable tasks", async () => {
    const task = await seedQueuedTask({ maxAttempts: 2 });
    await prismaMock.autonomousTask.update({
      where: { id: task.id },
      data: { status: "RUNNING", attempts: 1 },
    });
    const run = await prismaMock.autonomousRun.create({
      data: {
        tenantId: "tenant-a",
        taskId: task.id,
        agentId: "A2",
        registryVersion: "0.1.0",
        status: "RUNNING",
        leaseOwner: "dead-worker",
        leaseExpiresAt: new Date("2026-12-31T10:00:00Z"),
        policyVerdict: { allowed: true },
      },
    });

    const count = await reconcileOrphanedRuns(
      new Date("2026-12-31T12:00:00Z"),
      prismaMock,
    );
    expect(count).toBe(1);

    const updatedRun = await prismaMock.autonomousRun.findUnique({ where: { id: run.id } });
    expect(updatedRun?.status).toBe("TIMED_OUT");
    const updatedTask = await prismaMock.autonomousTask.findUnique({ where: { id: task.id } });
    expect(updatedTask?.status).toBe("QUEUED");
  });
});
