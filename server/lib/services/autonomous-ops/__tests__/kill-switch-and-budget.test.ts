import { describe, expect, it } from "vitest";
import { prismaMock } from "@server/test/prisma-mock";
import {
  checkBudgetAndConcurrency,
  recordRunSpend,
  upsertBudget,
  utcDayWindow,
  utcMonthWindow,
} from "../budget.service";
import {
  evaluateKillSwitches,
  listKillSwitches,
  setKillSwitch,
} from "../kill-switch.service";

describe("KillSwitchService", () => {
  it("enforces GLOBAL > TEAM > AGENT precedence and tenant isolation", async () => {
    await setKillSwitch(
      {
        tenantId: "tenant-a",
        scope: "AGENT",
        targetId: "A2",
        active: true,
        reason: "agent pause",
        updatedBy: "admin-1",
      },
      prismaMock,
    );
    await setKillSwitch(
      {
        tenantId: "tenant-a",
        scope: "TEAM",
        targetId: "A",
        active: true,
        reason: "team pause",
        updatedBy: "admin-1",
      },
      prismaMock,
    );
    await setKillSwitch(
      {
        tenantId: "tenant-a",
        scope: "GLOBAL",
        targetId: "*",
        active: true,
        reason: "global emergency stop",
        updatedBy: "admin-1",
      },
      prismaMock,
    );

    const globalHit = await evaluateKillSwitches("tenant-a", "A2", "A", prismaMock);
    expect(globalHit.blocked).toBe(true);
    expect(globalHit.matched?.scope).toBe("GLOBAL");

    // Disable GLOBAL -> TEAM takes precedence
    await setKillSwitch(
      {
        tenantId: "tenant-a",
        scope: "GLOBAL",
        targetId: "*",
        active: false,
        updatedBy: "admin-1",
      },
      prismaMock,
    );
    const teamHit = await evaluateKillSwitches("tenant-a", "A2", "A", prismaMock);
    expect(teamHit.matched?.scope).toBe("TEAM");

    // Disable TEAM -> AGENT takes precedence
    await setKillSwitch(
      {
        tenantId: "tenant-a",
        scope: "TEAM",
        targetId: "A",
        active: false,
        updatedBy: "admin-1",
      },
      prismaMock,
    );
    const agentHit = await evaluateKillSwitches("tenant-a", "A2", "A", prismaMock);
    expect(agentHit.matched?.scope).toBe("AGENT");

    // Other tenant is unaffected
    const otherTenant = await evaluateKillSwitches("tenant-b", "A2", "A", prismaMock);
    expect(otherTenant.blocked).toBe(false);

    const listed = await listKillSwitches("tenant-a", prismaMock);
    expect(listed).toHaveLength(3);
  });
});

describe("BudgetService", () => {
  it("rolls stale UTC day/month windows automatically and enforces daily/monthly caps", async () => {
    const day1 = new Date("2026-12-29T12:00:00Z");
    const day2 = new Date("2026-12-30T12:00:00Z");
    const day3 = new Date("2026-12-31T12:00:00Z");
    const nextMonth = new Date("2027-01-01T00:05:00Z");

    await upsertBudget(
      {
        tenantId: "tenant-a",
        scopeKey: "tenant",
        dailyCapUsd: 1.0,
        monthlyCapUsd: 2.0,
        maxConcurrent: 2,
        now: day1,
      },
      prismaMock,
    );
    await recordRunSpend(
      { tenantId: "tenant-a", agentId: "A2", costUsd: 0.9, now: day1 },
      prismaMock,
    );

    // Same day: exceeds daily cap
    const blockedSameDay = await checkBudgetAndConcurrency(
      { tenantId: "tenant-a", agentId: "A2", estimatedCostUsd: 0.25, now: day1 },
      prismaMock,
    );
    expect(blockedSameDay.allowed).toBe(false);
    expect(blockedSameDay.code).toBe("BUDGET_EXCEEDED");

    // Next day: daily spend rolls over to 0 while monthly stays 0.9
    const allowedNextDay = await checkBudgetAndConcurrency(
      { tenantId: "tenant-a", agentId: "A2", estimatedCostUsd: 0.5, now: day2 },
      prismaMock,
    );
    expect(allowedNextDay.allowed).toBe(true);
    expect(allowedNextDay.tenantBudget.dailySpentUsd).toBe(0);
    expect(allowedNextDay.tenantBudget.monthlySpentUsd).toBeCloseTo(0.9, 5);
    expect(allowedNextDay.tenantBudget.dayWindow).toBe(utcDayWindow(day2));

    // Spend on day 2 (monthly total = 1.85), then check on day 3 (daily = 0, monthly = 1.85)
    await recordRunSpend(
      { tenantId: "tenant-a", agentId: "A2", costUsd: 0.95, now: day2 },
      prismaMock,
    );
    const blockedMonth = await checkBudgetAndConcurrency(
      { tenantId: "tenant-a", agentId: "A2", estimatedCostUsd: 0.3, now: day3 },
      prismaMock,
    );
    expect(blockedMonth.allowed).toBe(false);
    expect(blockedMonth.code).toBe("BUDGET_EXCEEDED");
    expect(blockedMonth.detail).toContain("monthly");

    // Next month: both windows reset cleanly
    const resetMonth = await checkBudgetAndConcurrency(
      { tenantId: "tenant-a", agentId: "A2", estimatedCostUsd: 0.5, now: nextMonth },
      prismaMock,
    );
    expect(resetMonth.allowed).toBe(true);
    expect(resetMonth.tenantBudget.monthWindow).toBe(utcMonthWindow(nextMonth));
  });

  it("enforces per-agent spend and concurrency ceilings", async () => {
    await upsertBudget(
      {
        tenantId: "tenant-a",
        scopeKey: "tenant",
        dailyCapUsd: 10,
        monthlyCapUsd: 100,
        maxConcurrent: 5,
      },
      prismaMock,
    );
    await upsertBudget(
      {
        tenantId: "tenant-a",
        scopeKey: "agent:A2",
        dailyCapUsd: 1,
        monthlyCapUsd: 10,
        maxConcurrent: 1,
      },
      prismaMock,
    );

    const task = await prismaMock.autonomousTask.create({
      data: {
        tenantId: "tenant-a",
        idempotencyKey: "k-1",
        playbookKey: "repo-drift-scan",
        agentId: "A2",
        reviewerId: "A1",
        riskClass: "R0_READ",
        status: "RUNNING",
        objective: "scan",
        actionDigest: "a".repeat(64),
        createdBy: "admin-1",
      },
    });
    await prismaMock.autonomousRun.create({
      data: {
        tenantId: "tenant-a",
        taskId: task.id,
        agentId: "A2",
        registryVersion: "0.1.0",
        status: "RUNNING",
        policyVerdict: { allowed: true },
      },
    });

    const blocked = await checkBudgetAndConcurrency(
      { tenantId: "tenant-a", agentId: "A2", estimatedCostUsd: 0.1 },
      prismaMock,
    );
    expect(blocked.allowed).toBe(false);
    expect(blocked.code).toBe("CONCURRENCY_LIMIT");
    expect(blocked.detail).toContain("Agent A2");

    // Different agent under same tenant is still allowed
    const otherAgent = await checkBudgetAndConcurrency(
      { tenantId: "tenant-a", agentId: "E1", estimatedCostUsd: 0.1 },
      prismaMock,
    );
    expect(otherAgent.allowed).toBe(true);
  });
});
