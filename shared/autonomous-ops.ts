/**
 * Isomorphic contracts for FEEX-COMMAND Autonomous Company Operations
 * (spec .claude/specs/feex-command-autonomous-ops/, Sprint 1 / S1.2).
 *
 * Strictly browser- and server-safe (no `node:*` imports). Server-side
 * SHA-256 digesting lives in `server/lib/services/autonomous-ops/action-digest.ts`.
 */

import { z } from "zod";

export const AutonomousRiskClassSchema = z.enum([
  "R0_READ",
  "R1_COMPUTE",
  "R2_REVERSIBLE_WRITE",
  "R3_CONSEQUENTIAL_WRITE",
  "R4_IRREVERSIBLE",
]);
export type AutonomousRiskClass = z.infer<typeof AutonomousRiskClassSchema>;

export const AutonomousTaskStatusSchema = z.enum([
  "PENDING",
  "QUEUED",
  "AWAITING_APPROVAL",
  "RUNNING",
  "COMPLETED",
  "BLOCKED",
  "FAILED",
  "CANCELLED",
]);
export type AutonomousTaskStatus = z.infer<typeof AutonomousTaskStatusSchema>;

export const AutonomousRunStatusSchema = z.enum([
  "CLAIMED",
  "RUNNING",
  "COMPLETED",
  "DENIED",
  "FAILED",
  "TIMED_OUT",
  "CANCELLED",
]);
export type AutonomousRunStatus = z.infer<typeof AutonomousRunStatusSchema>;

export const ApprovalRequestStatusSchema = z.enum([
  "PENDING",
  "APPROVED",
  "REJECTED",
  "EXPIRED",
]);
export type ApprovalRequestStatus = z.infer<typeof ApprovalRequestStatusSchema>;

export const KillSwitchScopeSchema = z.enum(["GLOBAL", "TEAM", "AGENT"]);
export type KillSwitchScope = z.infer<typeof KillSwitchScopeSchema>;

export const AUTONOMOUS_RISK_ORDER: Readonly<Record<AutonomousRiskClass, number>> = {
  R0_READ: 0,
  R1_COMPUTE: 1,
  R2_REVERSIBLE_WRITE: 2,
  R3_CONSEQUENTIAL_WRITE: 3,
  R4_IRREVERSIBLE: 4,
};

export function riskExceeds(
  requested: AutonomousRiskClass,
  maxAllowed: AutonomousRiskClass,
): boolean {
  return AUTONOMOUS_RISK_ORDER[requested] > AUTONOMOUS_RISK_ORDER[maxAllowed];
}

const ScheduleBaseFieldsSchema = z.object({
  name: z.string().trim().min(1).max(120),
  playbookKey: z.string().trim().min(1).max(80),
  agentId: z.string().trim().min(1).max(32),
  reviewerId: z.string().trim().min(1).max(32),
  cronExpression: z.string().trim().min(9).max(80),
  timezone: z.string().trim().min(1).max(64),
  riskClass: AutonomousRiskClassSchema,
  ownedPaths: z.array(z.string().trim().min(1).max(260)).max(50),
  allowedTools: z.array(z.string().trim().min(1).max(120)).max(32),
  inputTemplate: z.record(z.string(), z.unknown()),
  maxCostUsd: z.number().finite().positive().max(100),
  timeoutSec: z.number().int().min(10).max(900),
  enabled: z.boolean(),
});

export const CreateScheduleInputSchema = ScheduleBaseFieldsSchema.extend({
  timezone: ScheduleBaseFieldsSchema.shape.timezone.default("UTC"),
  riskClass: ScheduleBaseFieldsSchema.shape.riskClass.default("R0_READ"),
  ownedPaths: ScheduleBaseFieldsSchema.shape.ownedPaths.default([]),
  allowedTools: ScheduleBaseFieldsSchema.shape.allowedTools.default([]),
  inputTemplate: ScheduleBaseFieldsSchema.shape.inputTemplate.default({}),
  maxCostUsd: ScheduleBaseFieldsSchema.shape.maxCostUsd.default(0.25),
  timeoutSec: ScheduleBaseFieldsSchema.shape.timeoutSec.default(180),
  enabled: ScheduleBaseFieldsSchema.shape.enabled.default(false),
});
export type CreateScheduleInput = z.infer<typeof CreateScheduleInputSchema>;

// Derived from ScheduleBaseFieldsSchema (no defaults) so partial patches never
// overwrite omitted fields and `{}` is rejected honestly.
export const PatchScheduleInputSchema = ScheduleBaseFieldsSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  { message: "At least one schedule field must be provided" },
);
export type PatchScheduleInput = z.infer<typeof PatchScheduleInputSchema>;

export const DispatchTaskInputSchema = z.object({
  playbookKey: z.string().trim().min(1).max(80),
  agentId: z.string().trim().min(1).max(32),
  reviewerId: z.string().trim().min(1).max(32),
  riskClass: AutonomousRiskClassSchema.default("R0_READ"),
  ownedPaths: z.array(z.string().trim().min(1).max(260)).max(50).default([]),
  allowedTools: z.array(z.string().trim().min(1).max(120)).max(32).default([]),
  objective: z.string().trim().min(1).max(2000),
  input: z.record(z.string(), z.unknown()).default({}),
  budgetCapUsd: z.number().finite().positive().max(100).default(0.25),
  timeoutSec: z.number().int().min(10).max(900).default(180),
  idempotencyKey: z.string().trim().min(1).max(160).optional(),
});
export type DispatchTaskInput = z.infer<typeof DispatchTaskInputSchema>;

export const ActionDigestHexSchema = z
  .string()
  .regex(/^[a-f0-9]{64}$/i, "actionDigest must be a 64-character hex SHA-256 digest");

export const ApprovalDecisionInputSchema = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED"]),
    riskClass: AutonomousRiskClassSchema,
    actionDigest: ActionDigestHexSchema,
    note: z.string().trim().max(1000).optional(),
    rollbackPlan: z.string().trim().max(2000).optional(),
  })
  .superRefine((value, ctx) => {
    if (
      value.decision === "APPROVED" &&
      value.riskClass === "R4_IRREVERSIBLE" &&
      (!value.rollbackPlan || value.rollbackPlan.trim().length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["rollbackPlan"],
        message: "Approved R4_IRREVERSIBLE requests require a non-empty rollbackPlan",
      });
    }
  });
export type ApprovalDecisionInput = z.infer<typeof ApprovalDecisionInputSchema>;

export const KillSwitchToggleInputSchema = z
  .object({
    scope: KillSwitchScopeSchema,
    targetId: z.string().trim().min(1).max(64).default("*"),
    active: z.boolean(),
    reason: z.string().trim().max(500).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.scope === "GLOBAL" && value.targetId !== "*") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["targetId"],
        message: 'GLOBAL kill-switch must use targetId "*"',
      });
    }
    if (value.scope !== "GLOBAL" && value.targetId === "*") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["targetId"],
        message: "TEAM and AGENT kill-switches require a specific targetId",
      });
    }
  });
export type KillSwitchToggleInput = z.infer<typeof KillSwitchToggleInputSchema>;

export const BudgetUpdateInputSchema = z
  .object({
    scopeKey: z
      .string()
      .trim()
      .regex(/^(tenant|agent:[A-Za-z0-9_-]{1,32})$/, 'scopeKey must be "tenant" or "agent:<ID>"'),
    dailyCapUsd: z.number().finite().min(0).max(10_000),
    monthlyCapUsd: z.number().finite().min(0).max(100_000),
    maxConcurrent: z.number().int().min(1).max(50),
  })
  .refine((value) => value.monthlyCapUsd >= value.dailyCapUsd, {
    path: ["monthlyCapUsd"],
    message: "monthlyCapUsd must be greater than or equal to dailyCapUsd",
  });
export type BudgetUpdateInput = z.infer<typeof BudgetUpdateInputSchema>;

export interface PolicyCheckResult {
  readonly step: string;
  readonly passed: boolean;
  readonly code: string;
  readonly detail: string;
}

export interface PolicyVerdict {
  readonly allowed: boolean;
  readonly code: string;
  readonly reasons: readonly string[];
  readonly evaluatedAt: string;
  readonly riskClass: AutonomousRiskClass;
  readonly registryVersion?: string;
  readonly checks: readonly PolicyCheckResult[];
}

export interface ActionDigestPayload {
  playbookKey: string;
  agentId: string;
  riskClass: AutonomousRiskClass;
  ownedPaths: readonly string[];
  allowedTools: readonly string[];
  input: Record<string, unknown>;
}

/** Normalize repository-relative path prefixes for deterministic hashing and overlap checks. */
export function normalizeOwnedPath(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "").trim();
}

function stableSortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stableSortValue(item));
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = stableSortValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Deterministic canonical JSON representation for action digest binding.
 * Object keys at every depth and array sets (`ownedPaths`, `allowedTools`)
 * are normalized so equivalent operations produce the exact same payload.
 */
export function canonicalizeActionPayload(payload: ActionDigestPayload): string {
  const normalizedPaths = Array.from(
    new Set(payload.ownedPaths.map((p) => normalizeOwnedPath(p)).filter(Boolean)),
  ).sort();
  const normalizedTools = Array.from(
    new Set(payload.allowedTools.map((t) => t.trim()).filter(Boolean)),
  ).sort();

  const canonical = {
    agentId: payload.agentId.trim(),
    allowedTools: normalizedTools,
    input: stableSortValue(payload.input),
    ownedPaths: normalizedPaths,
    playbookKey: payload.playbookKey.trim(),
    riskClass: payload.riskClass,
  };

  return JSON.stringify(canonical);
}
