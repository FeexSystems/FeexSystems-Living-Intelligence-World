/**
 * OMNI Agentic IDE — task/plan contract (spec gate G3).
 *
 * Typed task plans and workspace events shared by the server task service
 * and (later) the cockpit UI. Plans are data, not prompts: every step names
 * an allowlisted coding tool with validated args. Nothing in this contract
 * permits raw shell strings or arbitrary commands.
 */

import { z } from "zod";

export const OMNI_TASK_STATUSES = [
  "PLANNED",
  "BLOCKED",
  "AWAITING_APPROVAL",
  "RUNNING",
  "PAUSED",
  "REVIEW",
  "ACCEPTED",
  "REJECTED",
  "FAILED",
  "CANCELLED",
] as const;
export type OmniTaskStatus = (typeof OMNI_TASK_STATUSES)[number];

/** Allowlisted coding tools a plan step may invoke. */
export const OMNI_TASK_TOOLS = [
  "workspace.list_files",
  "workspace.read_file",
  "workspace.search",
  "workspace.write_file",
  "workspace.apply_patch",
  "workspace.run_profile",
] as const;
export type OmniTaskTool = (typeof OMNI_TASK_TOOLS)[number];

/** Tools that mutate workspace state or spend execution budget require approval. */
export const PRIVILEGED_TASK_TOOLS: ReadonlySet<OmniTaskTool> = new Set([
  "workspace.write_file",
  "workspace.apply_patch",
  "workspace.run_profile",
]);

export const TaskPlanStepSchema = z
  .object({
    id: z.string().min(1).max(64),
    tool: z.enum(OMNI_TASK_TOOLS),
    /** Tool args are re-validated per-tool at execution time. */
    args: z.record(z.string(), z.unknown()),
    rationale: z.string().max(500).optional(),
    requiresApproval: z.boolean().optional(),
    /** Roster agent id (.agents/feex-command/agents.registry.json) bound to this step. */
    agentId: z.string().min(1).max(32).optional(),
  })
  .strict();
export type TaskPlanStep = z.infer<typeof TaskPlanStepSchema>;

export const OmniTaskPlanSchema = z
  .object({
    version: z.literal(1),
    goal: z.string().min(1).max(2000),
    steps: z.array(TaskPlanStepSchema).min(1).max(25),
    acceptanceCriteria: z.array(z.string().min(1).max(300)).max(10).default([]),
    permissionRequests: z
      .array(
        z
          .object({
            capability: z.string().min(1).max(100),
            reason: z.string().max(300).optional(),
          })
          .strict()
      )
      .max(10)
      .default([]),
    /** Honest provenance of the plan — never implied model authorship. */
    source: z.enum(["model", "heuristic"]),
  })
  .strict();
export type OmniTaskPlan = z.infer<typeof OmniTaskPlanSchema>;

export const OMNI_TASK_EVENT_TYPES = [
  "task.created",
  "plan.created",
  "task.agents_bound",
  "approval.requested",
  "approval.granted",
  "approval.rejected",
  "task.started",
  "step.started",
  "step.completed",
  "step.failed",
  "patch.created",
  "validation.submitted",
  "review.requested",
  "task.accepted",
  "task.rejected",
  "task.failed",
  "task.cancelled",
  "task.retried",
  "task.orphaned",
  "task.blocked",
  "task.unblocked",
  "task.dependency_failed",
] as const;
export type OmniTaskEventType = (typeof OMNI_TASK_EVENT_TYPES)[number];
