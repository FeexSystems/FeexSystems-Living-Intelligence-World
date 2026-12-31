import { describe, expect, it } from "vitest";
import { prismaMock } from "@server/test/prisma-mock";
import { computeActionDigest } from "../action-digest";
import { upsertBudget, recordRunSpend } from "../budget.service";
import { setKillSwitch } from "../kill-switch.service";
import {
  evaluateAutonomousPolicy,
  pathsOverlap,
  type PlaybookPolicyMeta,
} from "../policy-engine";

const TEST_ROSTER = [
  { id: "PRIME", name: "Prime", team: "ORCHESTRATION", ownsPaths: [".agents/feex-command/registers/"] },
  { id: "A1", name: "Architect", team: "A", ownsPaths: ["docs/architecture/"] },
  { id: "A2", name: "Auditor", team: "A", ownsPaths: ["docs/audit/"] },
  { id: "E1", name: "SecEng", team: "E", ownsPaths: ["docs/security/"] },
  { id: "E4", name: "DefTest", team: "E", ownsPaths: ["server/routes/__tests__/"] },
];

const EXTENDED_PLAYBOOKS: Record<string, PlaybookPolicyMeta> = {
  "repo-drift-scan": {
    maxRiskClass: "R0_READ",
    allowedTools: ["git.status", "world.repo_inventory"],
  },
  "draft-pr-helper": {
    maxRiskClass: "R2_REVERSIBLE_WRITE",
    allowedTools: ["git.create_draft_pr"],
  },
  "prod-config-change": {
    maxRiskClass: "R3_CONSEQUENTIAL_WRITE",
    allowedTools: ["config.patch"],
  },
  "prod-deploy": {
    maxRiskClass: "R4_IRREVERSIBLE",
    allowedTools: ["deploy.promote"],
  },
};

const NOW = new Date("2026-12-31T14:00:00Z");
const FUTURE = new Date("2026-12-31T15:00:00Z");
const PAST = new Date("2026-12-31T13:00:00Z");

describe("pathsOverlap", () => {
  it("detects identical and nested path prefixes across slash variants", () => {
    expect(pathsOverlap(["docs/audit/"], ["./docs/audit/report.md"])).toBe(true);
    expect(pathsOverlap(["server\\routes\\"], ["server/routes/world-model.ts"])).toBe(true);
    expect(pathsOverlap(["docs/audit/"], ["docs/security/"])).toBe(false);
  });
});

describe("PolicyEngine (9-step deterministic gate)", () => {
  const baseDeps = () => ({
    db: prismaMock,
    autonomousOpsEnabled: true,
    roster: TEST_ROSTER,
    registryVersion: "0.1.0",
    playbooks: EXTENDED_PLAYBOOKS,
  });

  it("Step 1: fails closed when AUTONOMOUS_OPS_ENABLED is false", async () => {
    const verdict = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        callerRole: "ADMIN",
        playbookKey: "repo-drift-scan",
        agentId: "A2",
        reviewerId: "A1",
        riskClass: "R0_READ",
        ownedPaths: ["docs/audit/"],
        allowedTools: ["git.status"],
        estimatedCostUsd: 0.05,
        actionDigest: computeActionDigest({
          playbookKey: "repo-drift-scan",
          agentId: "A2",
          riskClass: "R0_READ",
          ownedPaths: ["docs/audit/"],
          allowedTools: ["git.status"],
          input: {},
        }),
        now: NOW,
      },
      { ...baseDeps(), autonomousOpsEnabled: false },
    );
    expect(verdict.allowed).toBe(false);
    expect(verdict.code).toBe("OPS_DISABLED");
  });

  it("Step 2: blocks immediately when a matching kill-switch is active", async () => {
    await setKillSwitch(
      {
        tenantId: "t1",
        scope: "TEAM",
        targetId: "A",
        active: true,
        reason: "incident hold",
        updatedBy: "admin",
      },
      prismaMock,
    );
    const verdict = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        callerRole: "SYSTEM_SCHEDULER",
        playbookKey: "repo-drift-scan",
        agentId: "A2",
        reviewerId: "A1",
        riskClass: "R0_READ",
        ownedPaths: [],
        allowedTools: ["git.status"],
        estimatedCostUsd: 0.05,
        actionDigest: "a".repeat(64),
        now: NOW,
      },
      baseDeps(),
    );
    expect(verdict.allowed).toBe(false);
    expect(verdict.code).toBe("KILL_SWITCH_ACTIVE");
  });

  it("Step 3: rejects cross-tenant mismatches and unprivileged R2+ callers", async () => {
    const mismatch = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        resourceTenantId: "t2",
        callerRole: "ADMIN",
        playbookKey: "repo-drift-scan",
        agentId: "A2",
        reviewerId: "A1",
        riskClass: "R0_READ",
        ownedPaths: [],
        allowedTools: ["git.status"],
        estimatedCostUsd: 0.05,
        actionDigest: "a".repeat(64),
        now: NOW,
      },
      baseDeps(),
    );
    expect(mismatch.code).toBe("TENANT_MISMATCH");

    const roleDenied = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        callerRole: "USER",
        playbookKey: "draft-pr-helper",
        agentId: "A2",
        reviewerId: "A1",
        riskClass: "R2_REVERSIBLE_WRITE",
        ownedPaths: ["docs/audit/"],
        allowedTools: ["git.create_draft_pr"],
        estimatedCostUsd: 0.1,
        actionDigest: "b".repeat(64),
        now: NOW,
      },
      baseDeps(),
    );
    expect(roleDenied.code).toBe("ROLE_DENIED");
  });

  it("Step 4 & 5: rejects unknown agents and forbids self-review on R2+", async () => {
    const unknown = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        callerRole: "ADMIN",
        playbookKey: "repo-drift-scan",
        agentId: "GHOST",
        reviewerId: "A1",
        riskClass: "R0_READ",
        ownedPaths: [],
        allowedTools: ["git.status"],
        estimatedCostUsd: 0.05,
        actionDigest: "a".repeat(64),
        now: NOW,
      },
      baseDeps(),
    );
    expect(unknown.code).toBe("UNKNOWN_AGENT");

    const selfReview = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        callerRole: "ADMIN",
        playbookKey: "draft-pr-helper",
        agentId: "A2",
        reviewerId: "A2",
        riskClass: "R2_REVERSIBLE_WRITE",
        ownedPaths: ["docs/audit/"],
        allowedTools: ["git.create_draft_pr"],
        estimatedCostUsd: 0.1,
        actionDigest: "b".repeat(64),
        now: NOW,
      },
      baseDeps(),
    );
    expect(selfReview.code).toBe("SELF_REVIEW_FORBIDDEN");
  });

  it("Step 6: rejects unknown playbooks, unallowlisted tools, and risk escalation", async () => {
    const badTool = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        callerRole: "ADMIN",
        playbookKey: "repo-drift-scan",
        agentId: "A2",
        reviewerId: "A1",
        riskClass: "R0_READ",
        ownedPaths: [],
        allowedTools: ["shell.exec"],
        estimatedCostUsd: 0.05,
        actionDigest: "a".repeat(64),
        now: NOW,
      },
      baseDeps(),
    );
    expect(badTool.code).toBe("TOOL_NOT_ALLOWLISTED");

    const escalation = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        callerRole: "ADMIN",
        playbookKey: "repo-drift-scan",
        agentId: "A2",
        reviewerId: "A1",
        riskClass: "R2_REVERSIBLE_WRITE",
        ownedPaths: [],
        allowedTools: ["git.status"],
        estimatedCostUsd: 0.05,
        actionDigest: "a".repeat(64),
        now: NOW,
      },
      baseDeps(),
    );
    expect(escalation.code).toBe("RISK_CLASS_EXCEEDED");
  });

  it("Step 7 & 8: rejects exhausted budgets and overlapping active ownedPaths", async () => {
    await upsertBudget(
      {
        tenantId: "t1",
        scopeKey: "tenant",
        dailyCapUsd: 0.5,
        monthlyCapUsd: 5.0,
        maxConcurrent: 2,
        now: NOW,
      },
      prismaMock,
    );
    await recordRunSpend(
      { tenantId: "t1", agentId: "A2", costUsd: 0.45, now: NOW },
      prismaMock,
    );
    const overBudget = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        callerRole: "ADMIN",
        playbookKey: "repo-drift-scan",
        agentId: "A2",
        reviewerId: "A1",
        riskClass: "R0_READ",
        ownedPaths: [],
        allowedTools: ["git.status"],
        estimatedCostUsd: 0.1,
        actionDigest: "a".repeat(64),
        now: NOW,
      },
      baseDeps(),
    );
    expect(overBudget.code).toBe("BUDGET_EXCEEDED");

    // Reset spend cap high, then seed overlapping RUNNING task
    await upsertBudget(
      {
        tenantId: "t1",
        scopeKey: "tenant",
        dailyCapUsd: 10,
        monthlyCapUsd: 100,
        maxConcurrent: 4,
        now: NOW,
      },
      prismaMock,
    );
    await prismaMock.autonomousTask.create({
      data: {
        tenantId: "t1",
        idempotencyKey: "active-1",
        playbookKey: "repo-drift-scan",
        agentId: "E1",
        reviewerId: "E4",
        riskClass: "R0_READ",
        status: "RUNNING",
        ownedPaths: ["docs/audit/"],
        objective: "active audit",
        actionDigest: "c".repeat(64),
        createdBy: "admin",
      },
    });
    const pathConflict = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        callerRole: "ADMIN",
        playbookKey: "repo-drift-scan",
        agentId: "A2",
        reviewerId: "A1",
        riskClass: "R0_READ",
        ownedPaths: ["docs/audit/daily.md"],
        allowedTools: ["git.status"],
        estimatedCostUsd: 0.1,
        actionDigest: "a".repeat(64),
        now: NOW,
      },
      baseDeps(),
    );
    expect(pathConflict.code).toBe("PATH_CONFLICT");
  });

  it("Step 9: enforces R3 actionDigest binding, rejects expired/mismatched approvals, and default-denies R4 without rollbackPlan", async () => {
    const r3Digest = computeActionDigest({
      playbookKey: "prod-config-change",
      agentId: "E1",
      riskClass: "R3_CONSEQUENTIAL_WRITE",
      ownedPaths: ["docs/security/"],
      allowedTools: ["config.patch"],
      input: { flag: true },
    });
    const r3Task = await prismaMock.autonomousTask.create({
      data: {
        tenantId: "t1",
        idempotencyKey: "r3-1",
        playbookKey: "prod-config-change",
        agentId: "E1",
        reviewerId: "E4",
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        status: "AWAITING_APPROVAL",
        ownedPaths: ["docs/security/"],
        allowedTools: ["config.patch"],
        objective: "patch config",
        actionDigest: r3Digest,
        createdBy: "admin",
      },
    });

    // Missing approval
    const missing = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        taskId: r3Task.id,
        callerRole: "ADMIN",
        playbookKey: "prod-config-change",
        agentId: "E1",
        reviewerId: "E4",
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        ownedPaths: ["docs/security/"],
        allowedTools: ["config.patch"],
        estimatedCostUsd: 0.1,
        actionDigest: r3Digest,
        now: NOW,
      },
      baseDeps(),
    );
    expect(missing.code).toBe("APPROVAL_REQUIRED");

    // Expired approval -> still denied
    await prismaMock.agentApprovalRequest.create({
      data: {
        tenantId: "t1",
        taskId: r3Task.id,
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        actionDigest: r3Digest,
        actionSummary: "old approval",
        status: "APPROVED",
        requestedBy: "admin",
        decidedBy: "owner",
        expiresAt: PAST,
      },
    });
    const expired = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        taskId: r3Task.id,
        callerRole: "ADMIN",
        playbookKey: "prod-config-change",
        agentId: "E1",
        reviewerId: "E4",
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        ownedPaths: ["docs/security/"],
        allowedTools: ["config.patch"],
        estimatedCostUsd: 0.1,
        actionDigest: r3Digest,
        now: NOW,
      },
      baseDeps(),
    );
    expect(expired.code).toBe("APPROVAL_REQUIRED");

    // Unexpired approval with WRONG digest -> APPROVAL_DIGEST_MISMATCH
    await prismaMock.agentApprovalRequest.create({
      data: {
        tenantId: "t1",
        taskId: r3Task.id,
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        actionDigest: "f".repeat(64),
        actionSummary: "different params",
        status: "APPROVED",
        requestedBy: "admin",
        decidedBy: "owner",
        expiresAt: FUTURE,
      },
    });
    const mismatch = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        taskId: r3Task.id,
        callerRole: "ADMIN",
        playbookKey: "prod-config-change",
        agentId: "E1",
        reviewerId: "E4",
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        ownedPaths: ["docs/security/"],
        allowedTools: ["config.patch"],
        estimatedCostUsd: 0.1,
        actionDigest: r3Digest,
        now: NOW,
      },
      baseDeps(),
    );
    expect(mismatch.code).toBe("APPROVAL_DIGEST_MISMATCH");

    // Matching R3 approval -> ALLOWED
    await prismaMock.agentApprovalRequest.create({
      data: {
        tenantId: "t1",
        taskId: r3Task.id,
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        actionDigest: r3Digest,
        actionSummary: "exact match",
        status: "APPROVED",
        requestedBy: "admin",
        decidedBy: "owner",
        expiresAt: FUTURE,
      },
    });
    const allowedR3 = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        taskId: r3Task.id,
        callerRole: "ADMIN",
        playbookKey: "prod-config-change",
        agentId: "E1",
        reviewerId: "E4",
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        ownedPaths: ["docs/security/"],
        allowedTools: ["config.patch"],
        estimatedCostUsd: 0.1,
        actionDigest: r3Digest,
        now: NOW,
      },
      baseDeps(),
    );
    expect(allowedR3.allowed).toBe(true);
    expect(allowedR3.code).toBe("ALLOWED");

    // R4 default-deny without approval
    const r4Digest = "d".repeat(64);
    const r4DefaultDeny = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        callerRole: "SUPER_ADMIN",
        playbookKey: "prod-deploy",
        agentId: "E1",
        reviewerId: "E4",
        riskClass: "R4_IRREVERSIBLE",
        ownedPaths: ["deploy/"],
        allowedTools: ["deploy.promote"],
        estimatedCostUsd: 0.1,
        actionDigest: r4Digest,
        now: NOW,
      },
      baseDeps(),
    );
    expect(r4DefaultDeny.code).toBe("R4_DEFAULT_DENY");

    // R4 with approval missing rollbackPlan -> ROLLBACK_PLAN_REQUIRED
    const r4Task = await prismaMock.autonomousTask.create({
      data: {
        tenantId: "t1",
        idempotencyKey: "r4-1",
        playbookKey: "prod-deploy",
        agentId: "E1",
        reviewerId: "E4",
        riskClass: "R4_IRREVERSIBLE",
        status: "AWAITING_APPROVAL",
        ownedPaths: ["deploy/"],
        allowedTools: ["deploy.promote"],
        objective: "promote",
        actionDigest: r4Digest,
        createdBy: "admin",
      },
    });
    const r4Approval = await prismaMock.agentApprovalRequest.create({
      data: {
        tenantId: "t1",
        taskId: r4Task.id,
        riskClass: "R4_IRREVERSIBLE",
        actionDigest: r4Digest,
        actionSummary: "deploy release",
        status: "APPROVED",
        requestedBy: "admin",
        decidedBy: "owner",
        expiresAt: FUTURE,
      },
    });
    const noRollback = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        taskId: r4Task.id,
        callerRole: "SUPER_ADMIN",
        playbookKey: "prod-deploy",
        agentId: "E1",
        reviewerId: "E4",
        riskClass: "R4_IRREVERSIBLE",
        ownedPaths: ["deploy/"],
        allowedTools: ["deploy.promote"],
        estimatedCostUsd: 0.1,
        actionDigest: r4Digest,
        now: NOW,
      },
      baseDeps(),
    );
    expect(noRollback.code).toBe("ROLLBACK_PLAN_REQUIRED");

    // R4 with verified rollbackPlan -> ALLOWED
    await prismaMock.agentApprovalRequest.update({
      where: { id: r4Approval.id },
      data: { rollbackPlan: "Roll back image tag to previous SHA" },
    });
    const allowedR4 = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        taskId: r4Task.id,
        callerRole: "SUPER_ADMIN",
        playbookKey: "prod-deploy",
        agentId: "E1",
        reviewerId: "E4",
        riskClass: "R4_IRREVERSIBLE",
        ownedPaths: ["deploy/"],
        allowedTools: ["deploy.promote"],
        estimatedCostUsd: 0.1,
        actionDigest: r4Digest,
        now: NOW,
      },
      baseDeps(),
    );
    expect(allowedR4.allowed).toBe(true);
    expect(allowedR4.checks).toHaveLength(9);
  });

  it("allows valid R0 read-only playbook execution for SYSTEM_SCHEDULER", async () => {
    const verdict = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        callerRole: "SYSTEM_SCHEDULER",
        playbookKey: "repo-drift-scan",
        agentId: "A2",
        reviewerId: "A1",
        riskClass: "R0_READ",
        ownedPaths: ["docs/audit/"],
        allowedTools: ["git.status", "world.repo_inventory"],
        estimatedCostUsd: 0.05,
        actionDigest: "e".repeat(64),
        now: NOW,
      },
      baseDeps(),
    );
    expect(verdict.allowed).toBe(true);
    expect(verdict.code).toBe("ALLOWED");
    expect(verdict.registryVersion).toBe("0.1.0");
    expect(verdict.checks.every((c) => c.passed)).toBe(true);
  });
});
