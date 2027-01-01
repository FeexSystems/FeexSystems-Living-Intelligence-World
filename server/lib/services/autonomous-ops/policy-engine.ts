/**
 * PolicyEngine — deterministic 9-step server-side authorization gate for
 * FEEX-COMMAND Autonomous Company Operations (spec .claude/specs/feex-command-autonomous-ops/, Sprint 1 / S1.4).
 *
 * Evaluation order (fail-closed at every step):
 *   1. Feature flag (`AUTONOMOUS_OPS_ENABLED === "true"`)
 *   2. Hierarchical kill-switch (`GLOBAL "*"` -> `TEAM` -> `AGENT`)
 *   3. Tenant & role identity (`tenantId` match + role check for R2+)
 *   4. Canonical 28-agent roster check (`agents.registry.json` via omni-agent-roster)
 *   5. Separation of duties (`agentId !== reviewerId` for R2+)
 *   6. Playbook risk class & closed tool allowlist
 *   7. Daily/monthly budget & concurrency ceilings
 *   8. Path-ownership overlap conflict check (`ownedPaths` prefix match)
 *   9. Approval `actionDigest` verification (R3 required; R4 default-deny + rollbackPlan)
 */

import type { PrismaClient } from "@prisma/client";
import {
  normalizeOwnedPath,
  riskExceeds,
  type AutonomousRiskClass,
  type PolicyCheckResult,
  type PolicyVerdict,
} from "../../../../shared/autonomous-ops";
import { prisma as defaultPrisma } from "../../database";
import { loadAgentRoster, type OmniAgentRosterEntry } from "../omni-agent-roster";
import { checkBudgetAndConcurrency } from "./budget.service";
import { evaluateKillSwitches } from "./kill-switch.service";

export const CANONICAL_REGISTRY_VERSION = "0.1.0";

export interface PlaybookPolicyMeta {
  readonly maxRiskClass: AutonomousRiskClass;
  readonly allowedTools: readonly string[];
}

/** Closed tool allowlists & max risk ceilings for the initial 5 safe-first playbooks. */
export const PLAYBOOK_POLICY_REGISTRY: Readonly<Record<string, PlaybookPolicyMeta>> = {
  "repo-drift-scan": {
    maxRiskClass: "R0_READ",
    allowedTools: ["git.status", "world.repo_inventory"],
  },
  "security-posture-digest": {
    maxRiskClass: "R0_READ",
    allowedTools: ["security.findings_summary", "deps.audit_read"],
  },
  "world-model-freshness": {
    maxRiskClass: "R0_READ",
    allowedTools: ["world.freshness_check", "evidence.coverage"],
  },
  "marketing-content-audit": {
    maxRiskClass: "R0_READ",
    allowedTools: ["marketing.claim_graph_read", "marketing.decay_scan"],
  },
  "release-readiness-digest": {
    maxRiskClass: "R1_COMPUTE",
    allowedTools: ["ci.recent_runs", "build.readiness_check"],
  },
  "draft-marketing-brief": {
    maxRiskClass: "R2_REVERSIBLE_WRITE",
    allowedTools: ["marketing.claim_graph_read", "marketing.create_draft_brief"],
  },
  "draft-pr-proposal": {
    maxRiskClass: "R2_REVERSIBLE_WRITE",
    allowedTools: ["git.status", "git.create_draft_pr"],
  },
};

export interface PolicyEvaluationInput {
  tenantId: string;
  /** Resource tenant owner; must equal `tenantId` when provided. */
  resourceTenantId?: string;
  /** Caller role (`USER`, `ADMIN`, `SUPER_ADMIN`, or `SYSTEM_SCHEDULER`). */
  callerRole: "USER" | "ADMIN" | "SUPER_ADMIN" | "SYSTEM_SCHEDULER";
  taskId?: string;
  playbookKey: string;
  agentId: string;
  reviewerId: string;
  riskClass: AutonomousRiskClass;
  ownedPaths: readonly string[];
  allowedTools: readonly string[];
  estimatedCostUsd: number;
  actionDigest: string;
  now?: Date;
}

export interface PolicyEngineDeps {
  db?: PrismaClient;
  /** Defaults to `process.env.AUTONOMOUS_OPS_ENABLED === "true"`. */
  autonomousOpsEnabled?: boolean;
  /** Defaults to `process.env.AUTONOMOUS_OPS_R2_DRAFTS_ENABLED === "true"`. */
  r2DraftsEnabled?: boolean;
  roster?: readonly OmniAgentRosterEntry[];
  registryVersion?: string;
  playbooks?: Readonly<Record<string, PlaybookPolicyMeta>>;
}

/** Match `prime-loop.mjs` prefix-overlap semantics on normalized repo paths. */
export function pathsOverlap(a: readonly string[], b: readonly string[]): boolean {
  const normA = a.map(normalizeOwnedPath).filter(Boolean);
  const normB = b.map(normalizeOwnedPath).filter(Boolean);
  return normA.some((x) => normB.some((y) => x.startsWith(y) || y.startsWith(x)));
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function deny(
  code: string,
  reason: string,
  riskClass: AutonomousRiskClass,
  checks: PolicyCheckResult[],
  now: Date,
  registryVersion?: string,
): PolicyVerdict {
  return {
    allowed: false,
    code,
    reasons: [reason],
    evaluatedAt: now.toISOString(),
    riskClass,
    ...(registryVersion ? { registryVersion } : {}),
    checks,
  };
}

/**
 * Deterministically evaluate whether an autonomous task/run is authorized
 * to proceed. Always fails closed; never throws for policy denials.
 */
export async function evaluateAutonomousPolicy(
  input: PolicyEvaluationInput,
  deps: PolicyEngineDeps = {},
): Promise<PolicyVerdict> {
  const db = deps.db ?? defaultPrisma;
  const now = input.now ?? new Date();
  const enabled =
    deps.autonomousOpsEnabled ?? process.env.AUTONOMOUS_OPS_ENABLED === "true";
  const r2DraftsEnabled =
    deps.r2DraftsEnabled ?? process.env.AUTONOMOUS_OPS_R2_DRAFTS_ENABLED === "true";
  const roster = deps.roster ?? loadAgentRoster();
  const registryVersion = deps.registryVersion ?? CANONICAL_REGISTRY_VERSION;
  const playbooks = deps.playbooks ?? PLAYBOOK_POLICY_REGISTRY;
  const checks: PolicyCheckResult[] = [];

  // 1. Feature flag (fail-closed default).
  if (!enabled) {
    const detail = "AUTONOMOUS_OPS_ENABLED is not true";
    checks.push({ step: "feature_flag", passed: false, code: "OPS_DISABLED", detail });
    return deny("OPS_DISABLED", detail, input.riskClass, checks, now, registryVersion);
  }
  checks.push({
    step: "feature_flag",
    passed: true,
    code: "OK",
    detail: "Autonomous operations feature flag is enabled",
  });

  // Resolve agent entry early so step 2 can check TEAM kill-switches.
  const agent = roster.find((a) => a.id === input.agentId);

  // 2. Hierarchical kill-switch (GLOBAL -> TEAM -> AGENT).
  const ks = await evaluateKillSwitches(input.tenantId, input.agentId, agent?.team, db);
  if (ks.blocked && ks.matched) {
    const detail = `Kill-switch active at ${ks.matched.scope} (${ks.matched.targetId})${ks.matched.reason ? `: ${ks.matched.reason}` : ""}`;
    checks.push({
      step: "kill_switch",
      passed: false,
      code: "KILL_SWITCH_ACTIVE",
      detail,
    });
    return deny(
      "KILL_SWITCH_ACTIVE",
      detail,
      input.riskClass,
      checks,
      now,
      registryVersion,
    );
  }
  checks.push({
    step: "kill_switch",
    passed: true,
    code: "OK",
    detail: "No matching GLOBAL, TEAM, or AGENT kill-switch active",
  });

  // 3. Tenant & role identity.
  if (!input.tenantId || input.tenantId.trim().length === 0) {
    const detail = "tenantId is required for autonomous execution";
    checks.push({ step: "tenant_role", passed: false, code: "TENANT_MISMATCH", detail });
    return deny("TENANT_MISMATCH", detail, input.riskClass, checks, now, registryVersion);
  }
  if (
    input.resourceTenantId !== undefined &&
    input.resourceTenantId !== input.tenantId
  ) {
    const detail = "Caller tenant does not match target resource tenant";
    checks.push({ step: "tenant_role", passed: false, code: "TENANT_MISMATCH", detail });
    return deny("TENANT_MISMATCH", detail, input.riskClass, checks, now, registryVersion);
  }
  const requiresElevatedRole = riskExceeds(input.riskClass, "R1_COMPUTE");
  const hasElevatedRole =
    input.callerRole === "ADMIN" ||
    input.callerRole === "SUPER_ADMIN" ||
    input.callerRole === "SYSTEM_SCHEDULER";
  if (requiresElevatedRole && !hasElevatedRole) {
    const detail = `Risk class ${input.riskClass} requires ADMIN, SUPER_ADMIN, or SYSTEM_SCHEDULER role`;
    checks.push({ step: "tenant_role", passed: false, code: "ROLE_DENIED", detail });
    return deny("ROLE_DENIED", detail, input.riskClass, checks, now, registryVersion);
  }
  checks.push({
    step: "tenant_role",
    passed: true,
    code: "OK",
    detail: `Tenant ${input.tenantId} and role ${input.callerRole} authorized`,
  });

  // 4. Canonical roster check.
  const reviewer = roster.find((a) => a.id === input.reviewerId);
  if (!agent) {
    const detail = `Unknown assignee agentId "${input.agentId}"`;
    checks.push({ step: "roster", passed: false, code: "UNKNOWN_AGENT", detail });
    return deny("UNKNOWN_AGENT", detail, input.riskClass, checks, now, registryVersion);
  }
  if (!reviewer) {
    const detail = `Unknown reviewerId "${input.reviewerId}"`;
    checks.push({ step: "roster", passed: false, code: "UNKNOWN_AGENT", detail });
    return deny("UNKNOWN_AGENT", detail, input.riskClass, checks, now, registryVersion);
  }
  checks.push({
    step: "roster",
    passed: true,
    code: "OK",
    detail: `Verified agent ${agent.id} and reviewer ${reviewer.id} against registry v${registryVersion}`,
  });

  // 5. Separation of duties (R2+ forbids self-review).
  if (riskExceeds(input.riskClass, "R1_COMPUTE") && input.agentId === input.reviewerId) {
    const detail = `Assignee ${input.agentId} cannot review its own ${input.riskClass} task`;
    checks.push({
      step: "separation_of_duties",
      passed: false,
      code: "SELF_REVIEW_FORBIDDEN",
      detail,
    });
    return deny(
      "SELF_REVIEW_FORBIDDEN",
      detail,
      input.riskClass,
      checks,
      now,
      registryVersion,
    );
  }
  checks.push({
    step: "separation_of_duties",
    passed: true,
    code: "OK",
    detail: "Reviewer separation satisfies risk-class policy",
  });

  // 6. Playbook risk class & closed tool allowlist.
  const playbook = playbooks[input.playbookKey];
  if (!playbook) {
    const detail = `Unknown playbook "${input.playbookKey}"`;
    checks.push({ step: "allowlist", passed: false, code: "UNKNOWN_PLAYBOOK", detail });
    return deny("UNKNOWN_PLAYBOOK", detail, input.riskClass, checks, now, registryVersion);
  }
  const allowset = new Set(playbook.allowedTools);
  const disallowedTools = input.allowedTools.filter((t) => !allowset.has(t));
  if (disallowedTools.length > 0) {
    const detail = `Disallowed tool(s) for playbook "${input.playbookKey}": ${disallowedTools.join(", ")}`;
    checks.push({
      step: "allowlist",
      passed: false,
      code: "TOOL_NOT_ALLOWLISTED",
      detail,
    });
    return deny(
      "TOOL_NOT_ALLOWLISTED",
      detail,
      input.riskClass,
      checks,
      now,
      registryVersion,
    );
  }
  if (riskExceeds(input.riskClass, playbook.maxRiskClass)) {
    const detail = `Risk class ${input.riskClass} exceeds playbook "${input.playbookKey}" max ${playbook.maxRiskClass}`;
    checks.push({
      step: "allowlist",
      passed: false,
      code: "RISK_CLASS_EXCEEDED",
      detail,
    });
    return deny(
      "RISK_CLASS_EXCEEDED",
      detail,
      input.riskClass,
      checks,
      now,
      registryVersion,
    );
  }
  if (input.riskClass === "R2_REVERSIBLE_WRITE" && !r2DraftsEnabled) {
    const detail = "AUTONOMOUS_OPS_R2_DRAFTS_ENABLED is not true";
    checks.push({
      step: "allowlist",
      passed: false,
      code: "R2_DRAFTS_DISABLED",
      detail,
    });
    return deny(
      "R2_DRAFTS_DISABLED",
      detail,
      input.riskClass,
      checks,
      now,
      registryVersion,
    );
  }
  checks.push({
    step: "allowlist",
    passed: true,
    code: "OK",
    detail: `Playbook "${input.playbookKey}" and ${input.allowedTools.length} tool(s) allowlisted`,
  });

  // 7. Budget & concurrency ceilings.
  const budget = await checkBudgetAndConcurrency(
    {
      tenantId: input.tenantId,
      agentId: input.agentId,
      estimatedCostUsd: input.estimatedCostUsd,
      now,
    },
    db,
  );
  if (!budget.allowed) {
    checks.push({
      step: "budget_concurrency",
      passed: false,
      code: budget.code,
      detail: budget.detail,
    });
    return deny(budget.code, budget.detail, input.riskClass, checks, now, registryVersion);
  }
  checks.push({
    step: "budget_concurrency",
    passed: true,
    code: "OK",
    detail: budget.detail,
  });

  // 8. Path-ownership conflict check against active QUEUED/RUNNING tasks.
  if (input.ownedPaths.length > 0) {
    const activeTasks = await db.autonomousTask.findMany({
      where: {
        tenantId: input.tenantId,
        status: { in: ["QUEUED", "RUNNING"] },
        ...(input.taskId ? { id: { not: input.taskId } } : {}),
      },
      select: { id: true, ownedPaths: true },
    });
    const conflict = activeTasks.find((t) =>
      pathsOverlap(input.ownedPaths, asStringArray(t.ownedPaths)),
    );
    if (conflict) {
      const detail = `ownedPaths overlap with active task ${conflict.id}`;
      checks.push({
        step: "path_ownership",
        passed: false,
        code: "PATH_CONFLICT",
        detail,
      });
      return deny("PATH_CONFLICT", detail, input.riskClass, checks, now, registryVersion);
    }
  }
  checks.push({
    step: "path_ownership",
    passed: true,
    code: "OK",
    detail: "No overlapping ownedPaths among active tasks",
  });

  // 9. Approval digest binding for R3 & R4 (R4 is default deny + requires rollbackPlan).
  if (riskExceeds(input.riskClass, "R2_REVERSIBLE_WRITE")) {
    const isR4 = input.riskClass === "R4_IRREVERSIBLE";
    if (!input.taskId) {
      const code = isR4 ? "R4_DEFAULT_DENY" : "APPROVAL_REQUIRED";
      const detail = isR4
        ? "R4_IRREVERSIBLE actions are default-deny without a persisted, approved request and rollbackPlan"
        : `${input.riskClass} requires an approved AgentApprovalRequest bound to actionDigest`;
      checks.push({ step: "approval", passed: false, code, detail });
      return deny(code, detail, input.riskClass, checks, now, registryVersion);
    }

    const approved = await db.agentApprovalRequest.findMany({
      where: {
        tenantId: input.tenantId,
        taskId: input.taskId,
        status: "APPROVED",
      },
      orderBy: { decidedAt: "desc" },
    });

    const exact = approved.find(
      (req) =>
        req.actionDigest === input.actionDigest &&
        req.expiresAt.getTime() > now.getTime(),
    );

    if (!exact) {
      const hasDigestMismatch = approved.some(
        (req) =>
          req.actionDigest !== input.actionDigest &&
          req.expiresAt.getTime() > now.getTime(),
      );
      if (hasDigestMismatch) {
        const detail = "Approved request exists for task, but actionDigest does not match";
        checks.push({
          step: "approval",
          passed: false,
          code: "APPROVAL_DIGEST_MISMATCH",
          detail,
        });
        return deny(
          "APPROVAL_DIGEST_MISMATCH",
          detail,
          input.riskClass,
          checks,
          now,
          registryVersion,
        );
      }
      const code = isR4 ? "R4_DEFAULT_DENY" : "APPROVAL_REQUIRED";
      const detail = isR4
        ? "R4_IRREVERSIBLE action denied: no unexpired APPROVED request matches actionDigest"
        : `No unexpired APPROVED request matches task ${input.taskId} and actionDigest`;
      checks.push({ step: "approval", passed: false, code, detail });
      return deny(code, detail, input.riskClass, checks, now, registryVersion);
    }

    if (isR4 && (!exact.rollbackPlan || exact.rollbackPlan.trim().length === 0)) {
      const detail = "R4_IRREVERSIBLE approval is missing a verified rollbackPlan";
      checks.push({
        step: "approval",
        passed: false,
        code: "ROLLBACK_PLAN_REQUIRED",
        detail,
      });
      return deny(
        "ROLLBACK_PLAN_REQUIRED",
        detail,
        input.riskClass,
        checks,
        now,
        registryVersion,
      );
    }

    checks.push({
      step: "approval",
      passed: true,
      code: "OK",
      detail: `Verified approval ${exact.id} bound to actionDigest`,
    });
  } else {
    checks.push({
      step: "approval",
      passed: true,
      code: "OK",
      detail: `Human approval not required for ${input.riskClass}`,
    });
  }

  return {
    allowed: true,
    code: "ALLOWED",
    reasons: [],
    evaluatedAt: now.toISOString(),
    riskClass: input.riskClass,
    registryVersion,
    checks,
  };
}
