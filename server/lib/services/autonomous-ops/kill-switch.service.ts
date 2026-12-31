/**
 * KillSwitchService — hierarchical 3-tier tenant-scoped kill-switches
 * (GLOBAL "*" -> TEAM "<code>" -> AGENT "<id>") for FEEX-COMMAND Autonomous Ops
 * (spec .claude/specs/feex-command-autonomous-ops/, Sprint 1 / S1.3).
 */

import type { AgentKillSwitch, KillSwitchScope, PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../../database";

export interface MatchedKillSwitch {
  readonly scope: KillSwitchScope;
  readonly targetId: string;
  readonly reason: string | null;
  readonly updatedBy: string;
  readonly updatedAt: Date;
}

export interface KillSwitchEvaluation {
  readonly blocked: boolean;
  readonly matched?: MatchedKillSwitch;
}

export interface SetKillSwitchInput {
  tenantId: string;
  scope: KillSwitchScope;
  targetId: string;
  active: boolean;
  reason?: string;
  updatedBy: string;
}

const SCOPE_PRECEDENCE: readonly KillSwitchScope[] = ["GLOBAL", "TEAM", "AGENT"];

/**
 * Evaluate active kill-switches for a tenant/agent using deterministic
 * precedence: GLOBAL ("*") -> TEAM (team code) -> AGENT (agentId).
 */
export async function evaluateKillSwitches(
  tenantId: string,
  agentId: string,
  team?: string | null,
  db: PrismaClient = defaultPrisma,
): Promise<KillSwitchEvaluation> {
  if (!tenantId) {
    return { blocked: false };
  }

  const rows = await db.agentKillSwitch.findMany({
    where: { tenantId, active: true },
  });
  if (rows.length === 0) {
    return { blocked: false };
  }

  for (const scope of SCOPE_PRECEDENCE) {
    let hit: AgentKillSwitch | undefined;
    if (scope === "GLOBAL") {
      hit = rows.find((r) => r.scope === "GLOBAL" && r.targetId === "*");
    } else if (scope === "TEAM" && team) {
      hit = rows.find((r) => r.scope === "TEAM" && r.targetId === team);
    } else if (scope === "AGENT") {
      hit = rows.find((r) => r.scope === "AGENT" && r.targetId === agentId);
    }

    if (hit) {
      return {
        blocked: true,
        matched: {
          scope: hit.scope,
          targetId: hit.targetId,
          reason: hit.reason ?? null,
          updatedBy: hit.updatedBy,
          updatedAt: hit.updatedAt,
        },
      };
    }
  }

  return { blocked: false };
}

/** Create or update a tenant-scoped kill-switch atomically. */
export async function setKillSwitch(
  input: SetKillSwitchInput,
  db: PrismaClient = defaultPrisma,
): Promise<AgentKillSwitch> {
  const existing = await db.agentKillSwitch.findUnique({
    where: {
      tenantId_scope_targetId: {
        tenantId: input.tenantId,
        scope: input.scope,
        targetId: input.targetId,
      },
    },
  });

  if (existing) {
    return db.agentKillSwitch.update({
      where: { id: existing.id },
      data: {
        active: input.active,
        reason: input.reason ?? null,
        updatedBy: input.updatedBy,
      },
    });
  }

  return db.agentKillSwitch.create({
    data: {
      tenantId: input.tenantId,
      scope: input.scope,
      targetId: input.targetId,
      active: input.active,
      reason: input.reason ?? null,
      updatedBy: input.updatedBy,
    },
  });
}

/** List all kill-switches configured for a tenant. */
export async function listKillSwitches(
  tenantId: string,
  db: PrismaClient = defaultPrisma,
): Promise<AgentKillSwitch[]> {
  return db.agentKillSwitch.findMany({
    where: { tenantId },
    orderBy: [{ scope: "asc" }, { targetId: "asc" }],
  });
}
