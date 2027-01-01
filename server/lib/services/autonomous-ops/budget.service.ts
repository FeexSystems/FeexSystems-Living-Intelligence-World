/**
 * BudgetService — daily/monthly UTC spend caps and concurrency ceilings
 * for FEEX-COMMAND Autonomous Ops (spec .claude/specs/feex-command-autonomous-ops/, Sprint 1 / S1.3).
 */

import type { AgentPolicyBudget, PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../../database";

export const DEFAULT_BUDGET_DAILY_CAP_USD = 5.0;
export const DEFAULT_BUDGET_MONTHLY_CAP_USD = 50.0;
export const DEFAULT_BUDGET_MAX_CONCURRENT = 2;

export function utcDayWindow(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10); // YYYY-MM-DD
}

export function utcMonthWindow(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7); // YYYY-MM
}

export function agentBudgetScopeKey(agentId: string): string {
  return `agent:${agentId}`;
}

export interface EffectiveSpend {
  readonly scopeKey: string;
  readonly dailyCapUsd: number;
  readonly monthlyCapUsd: number;
  readonly dailySpentUsd: number;
  readonly monthlySpentUsd: number;
  readonly maxConcurrent: number;
  readonly dayWindow: string;
  readonly monthWindow: string;
}

function projectEffectiveBudget(
  row: AgentPolicyBudget | null | undefined,
  scopeKey: string,
  now: Date,
): EffectiveSpend {
  const dayWindow = utcDayWindow(now);
  const monthWindow = utcMonthWindow(now);
  if (!row) {
    return {
      scopeKey,
      dailyCapUsd: DEFAULT_BUDGET_DAILY_CAP_USD,
      monthlyCapUsd: DEFAULT_BUDGET_MONTHLY_CAP_USD,
      dailySpentUsd: 0,
      monthlySpentUsd: 0,
      maxConcurrent: DEFAULT_BUDGET_MAX_CONCURRENT,
      dayWindow,
      monthWindow,
    };
  }
  return {
    scopeKey,
    dailyCapUsd: row.dailyCapUsd,
    monthlyCapUsd: row.monthlyCapUsd,
    dailySpentUsd: row.dayWindow === dayWindow ? row.dailySpentUsd : 0,
    monthlySpentUsd: row.monthWindow === monthWindow ? row.monthlySpentUsd : 0,
    maxConcurrent: row.maxConcurrent,
    dayWindow,
    monthWindow,
  };
}

export interface BudgetCheckInput {
  tenantId: string;
  agentId: string;
  estimatedCostUsd: number;
  now?: Date;
}

export interface BudgetCheckResult {
  readonly allowed: boolean;
  readonly code: "OK" | "BUDGET_EXCEEDED" | "CONCURRENCY_LIMIT";
  readonly detail: string;
  readonly tenantBudget: EffectiveSpend;
  readonly agentBudget: EffectiveSpend | null;
}

/**
 * Evaluate both tenant-wide ("tenant") and optional per-agent ("agent:<ID>")
 * spend caps (with automatic UTC window rollover) and active run concurrency.
 * Fails closed when either scope would exceed its configured ceiling.
 */
export async function checkBudgetAndConcurrency(
  input: BudgetCheckInput,
  db: PrismaClient = defaultPrisma,
): Promise<BudgetCheckResult> {
  const now = input.now ?? new Date();
  const agentScope = agentBudgetScopeKey(input.agentId);
  const estimated = Math.max(0, input.estimatedCostUsd);

  const [tenantRow, agentRow, tenantActiveRuns, agentActiveRuns] =
    await Promise.all([
      db.agentPolicyBudget.findUnique({
        where: { tenantId_scopeKey: { tenantId: input.tenantId, scopeKey: "tenant" } },
      }),
      db.agentPolicyBudget.findUnique({
        where: { tenantId_scopeKey: { tenantId: input.tenantId, scopeKey: agentScope } },
      }),
      db.autonomousRun.count({
        where: {
          tenantId: input.tenantId,
          status: { in: ["CLAIMED", "RUNNING"] },
        },
      }),
      db.autonomousRun.count({
        where: {
          tenantId: input.tenantId,
          agentId: input.agentId,
          status: { in: ["CLAIMED", "RUNNING"] },
        },
      }),
    ]);

  const tenantBudget = projectEffectiveBudget(tenantRow, "tenant", now);
  const agentBudget = agentRow
    ? projectEffectiveBudget(agentRow, agentScope, now)
    : null;

  // Check spend caps (tenant first, then per-agent override if configured).
  const checkSpend = (b: EffectiveSpend, label: string): BudgetCheckResult | null => {
    if (b.dailySpentUsd + estimated > b.dailyCapUsd) {
      return {
        allowed: false,
        code: "BUDGET_EXCEEDED",
        detail: `${label} daily spend cap exceeded (${(b.dailySpentUsd + estimated).toFixed(4)} > ${b.dailyCapUsd.toFixed(4)} USD)`,
        tenantBudget,
        agentBudget,
      };
    }
    if (b.monthlySpentUsd + estimated > b.monthlyCapUsd) {
      return {
        allowed: false,
        code: "BUDGET_EXCEEDED",
        detail: `${label} monthly spend cap exceeded (${(b.monthlySpentUsd + estimated).toFixed(4)} > ${b.monthlyCapUsd.toFixed(4)} USD)`,
        tenantBudget,
        agentBudget,
      };
    }
    return null;
  };

  const tenantSpendViolation = checkSpend(tenantBudget, "Tenant");
  if (tenantSpendViolation) return tenantSpendViolation;

  if (agentBudget) {
    const agentSpendViolation = checkSpend(agentBudget, `Agent ${input.agentId}`);
    if (agentSpendViolation) return agentSpendViolation;
  }

  // Check concurrency ceilings.
  if (tenantActiveRuns >= tenantBudget.maxConcurrent) {
    return {
      allowed: false,
      code: "CONCURRENCY_LIMIT",
      detail: `Tenant concurrency limit reached (${tenantActiveRuns}/${tenantBudget.maxConcurrent})`,
      tenantBudget,
      agentBudget,
    };
  }

  if (agentBudget && agentActiveRuns >= agentBudget.maxConcurrent) {
    return {
      allowed: false,
      code: "CONCURRENCY_LIMIT",
      detail: `Agent ${input.agentId} concurrency limit reached (${agentActiveRuns}/${agentBudget.maxConcurrent})`,
      tenantBudget,
      agentBudget,
    };
  }

  return {
    allowed: true,
    code: "OK",
    detail: `Within budget and concurrency limits (tenant ${tenantActiveRuns}/${tenantBudget.maxConcurrent})`,
    tenantBudget,
    agentBudget,
  };
}

async function applySpendToScope(
  db: PrismaClient,
  tenantId: string,
  scopeKey: string,
  costUsd: number,
  now: Date,
  createIfMissing: boolean,
): Promise<AgentPolicyBudget | null> {
  const dayWindow = utcDayWindow(now);
  const monthWindow = utcMonthWindow(now);
  const existing = await db.agentPolicyBudget.findUnique({
    where: { tenantId_scopeKey: { tenantId, scopeKey } },
  });

  if (!existing) {
    if (!createIfMissing) return null;
    return db.agentPolicyBudget.create({
      data: {
        tenantId,
        scopeKey,
        dailyCapUsd: DEFAULT_BUDGET_DAILY_CAP_USD,
        monthlyCapUsd: DEFAULT_BUDGET_MONTHLY_CAP_USD,
        dailySpentUsd: costUsd,
        monthlySpentUsd: costUsd,
        maxConcurrent: DEFAULT_BUDGET_MAX_CONCURRENT,
        dayWindow,
        monthWindow,
      },
    });
  }

  const nextDaily = existing.dayWindow === dayWindow ? existing.dailySpentUsd + costUsd : costUsd;
  const nextMonthly =
    existing.monthWindow === monthWindow ? existing.monthlySpentUsd + costUsd : costUsd;

  return db.agentPolicyBudget.update({
    where: { id: existing.id },
    data: {
      dailySpentUsd: nextDaily,
      monthlySpentUsd: nextMonthly,
      dayWindow,
      monthWindow,
    },
  });
}

/**
 * Record realized run spend on the tenant budget row (creating with defaults
 * if absent) and on the agent's budget row when one exists.
 */
export async function recordRunSpend(
  input: { tenantId: string; agentId: string; costUsd: number; now?: Date },
  db: PrismaClient = defaultPrisma,
): Promise<void> {
  const cost = Math.max(0, input.costUsd);
  if (cost === 0) return;
  const now = input.now ?? new Date();

  await applySpendToScope(db, input.tenantId, "tenant", cost, now, true);
  await applySpendToScope(
    db,
    input.tenantId,
    agentBudgetScopeKey(input.agentId),
    cost,
    now,
    false,
  );
}

export interface UpsertBudgetInput {
  tenantId: string;
  scopeKey: string;
  dailyCapUsd: number;
  monthlyCapUsd: number;
  maxConcurrent: number;
  now?: Date;
}

/** Create or update a tenant or per-agent policy budget without losing current-window spend. */
export async function upsertBudget(
  input: UpsertBudgetInput,
  db: PrismaClient = defaultPrisma,
): Promise<AgentPolicyBudget> {
  const now = input.now ?? new Date();
  const dayWindow = utcDayWindow(now);
  const monthWindow = utcMonthWindow(now);
  const existing = await db.agentPolicyBudget.findUnique({
    where: {
      tenantId_scopeKey: {
        tenantId: input.tenantId,
        scopeKey: input.scopeKey,
      },
    },
  });

  if (existing) {
    return db.agentPolicyBudget.update({
      where: { id: existing.id },
      data: {
        dailyCapUsd: input.dailyCapUsd,
        monthlyCapUsd: input.monthlyCapUsd,
        maxConcurrent: input.maxConcurrent,
      },
    });
  }

  return db.agentPolicyBudget.create({
    data: {
      tenantId: input.tenantId,
      scopeKey: input.scopeKey,
      dailyCapUsd: input.dailyCapUsd,
      monthlyCapUsd: input.monthlyCapUsd,
      dailySpentUsd: 0,
      monthlySpentUsd: 0,
      maxConcurrent: input.maxConcurrent,
      dayWindow,
      monthWindow,
    },
  });
}

/** List all budget rows for a tenant. */
export async function listBudgets(
  tenantId: string,
  db: PrismaClient = defaultPrisma,
): Promise<AgentPolicyBudget[]> {
  return db.agentPolicyBudget.findMany({
    where: { tenantId },
    orderBy: { scopeKey: "asc" },
  });
}
