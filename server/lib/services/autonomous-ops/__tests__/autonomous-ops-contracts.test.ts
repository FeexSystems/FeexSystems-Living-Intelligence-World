import { describe, expect, it } from "vitest";
import {
  ApprovalDecisionInputSchema,
  BudgetUpdateInputSchema,
  canonicalizeActionPayload,
  CreateScheduleInputSchema,
  KillSwitchToggleInputSchema,
  PatchScheduleInputSchema,
  riskExceeds,
} from "@shared/autonomous-ops";
import { computeActionDigest } from "../action-digest";

describe("shared/autonomous-ops contracts", () => {
  it("computes identical SHA-256 digests regardless of key order or path/tool order", () => {
    const a = {
      playbookKey: "repo-drift-scan",
      agentId: "A2",
      riskClass: "R0_READ" as const,
      ownedPaths: ["./docs/audit/", "docs\\architecture"],
      allowedTools: ["world.repo_inventory", "git.status", "git.status"],
      input: { branch: "main", nested: { z: 1, a: [true, { y: 2, x: 3 }] } },
    };
    const b = {
      playbookKey: "repo-drift-scan ",
      agentId: " A2",
      riskClass: "R0_READ" as const,
      ownedPaths: ["docs/architecture", "docs/audit/"],
      allowedTools: ["git.status", "world.repo_inventory"],
      input: { nested: { a: [true, { x: 3, y: 2 }], z: 1 }, branch: "main" },
    };

    expect(canonicalizeActionPayload(a)).toBe(canonicalizeActionPayload(b));
    const d1 = computeActionDigest(a);
    const d2 = computeActionDigest(b);
    expect(d1).toMatch(/^[a-f0-9]{64}$/);
    expect(d1).toBe(d2);
  });

  it("produces distinct digests when input parameters change", () => {
    const base = {
      playbookKey: "security-posture-digest",
      agentId: "E1",
      riskClass: "R0_READ" as const,
      ownedPaths: ["docs/security/"],
      allowedTools: ["security.findings_summary"],
      input: { target: "staging" },
    };
    expect(computeActionDigest(base)).not.toBe(
      computeActionDigest({ ...base, input: { target: "production" } }),
    );
  });

  it("enforces riskExceeds ordering strictly from R0 to R4", () => {
    expect(riskExceeds("R0_READ", "R0_READ")).toBe(false);
    expect(riskExceeds("R1_COMPUTE", "R0_READ")).toBe(true);
    expect(riskExceeds("R4_IRREVERSIBLE", "R3_CONSEQUENTIAL_WRITE")).toBe(true);
    expect(riskExceeds("R2_REVERSIBLE_WRITE", "R3_CONSEQUENTIAL_WRITE")).toBe(false);
  });

  it("validates ApprovalDecisionInputSchema and requires rollbackPlan for approved R4", () => {
    const digest = "a".repeat(64);
    expect(
      ApprovalDecisionInputSchema.safeParse({
        decision: "APPROVED",
        riskClass: "R4_IRREVERSIBLE",
        actionDigest: digest,
      }).success,
    ).toBe(false);

    expect(
      ApprovalDecisionInputSchema.safeParse({
        decision: "APPROVED",
        riskClass: "R4_IRREVERSIBLE",
        actionDigest: digest,
        rollbackPlan: "Revert migration and restore snapshot",
      }).success,
    ).toBe(true);

    expect(
      ApprovalDecisionInputSchema.safeParse({
        decision: "REJECTED",
        riskClass: "R4_IRREVERSIBLE",
        actionDigest: digest,
      }).success,
    ).toBe(true);

    expect(
      ApprovalDecisionInputSchema.safeParse({
        decision: "APPROVED",
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        actionDigest: "not-a-sha256",
      }).success,
    ).toBe(false);
  });

  it("enforces kill-switch targetId invariants by scope", () => {
    expect(
      KillSwitchToggleInputSchema.safeParse({
        scope: "GLOBAL",
        targetId: "*",
        active: true,
      }).success,
    ).toBe(true);
    expect(
      KillSwitchToggleInputSchema.safeParse({
        scope: "GLOBAL",
        targetId: "A",
        active: true,
      }).success,
    ).toBe(false);
    expect(
      KillSwitchToggleInputSchema.safeParse({
        scope: "TEAM",
        targetId: "*",
        active: true,
      }).success,
    ).toBe(false);
    expect(
      KillSwitchToggleInputSchema.safeParse({
        scope: "AGENT",
        targetId: "A2",
        active: true,
      }).success,
    ).toBe(true);
  });

  it("validates schedule and budget schemas", () => {
    expect(
      CreateScheduleInputSchema.safeParse({
        name: "Nightly Repo Drift",
        playbookKey: "repo-drift-scan",
        agentId: "A2",
        reviewerId: "A1",
        cronExpression: "0 2 * * *",
      }).success,
    ).toBe(true);

    expect(PatchScheduleInputSchema.safeParse({}).success).toBe(false);

    expect(
      BudgetUpdateInputSchema.safeParse({
        scopeKey: "tenant",
        dailyCapUsd: 20,
        monthlyCapUsd: 10,
        maxConcurrent: 2,
      }).success,
    ).toBe(false);

    expect(
      BudgetUpdateInputSchema.safeParse({
        scopeKey: "agent:A2",
        dailyCapUsd: 2,
        monthlyCapUsd: 20,
        maxConcurrent: 1,
      }).success,
    ).toBe(true);
  });
});
