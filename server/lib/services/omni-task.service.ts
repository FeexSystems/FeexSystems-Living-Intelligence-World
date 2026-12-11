/**
 * OMNI Agentic IDE — task service (spec gate G3).
 *
 * Durable coding tasks bound to a workspace: typed plan → human approval →
 * step-wise execution through allowlisted coding tools → review → acceptance.
 *
 * Invariants:
 *  - Plans and tool calls are data (shared/omni-tasks.ts); no raw shell
 *    strings or arbitrary commands ever reach the workspace or E2B fabric.
 *  - Every state transition and step outcome is persisted as an
 *    OmniWorkspaceEvent before the API responds (replayable source of truth).
 *  - Mutating steps produce OmniPatchArtifact rows with unified diffs so a
 *    reviewer sees exactly what changed before acceptance.
 *  - Parallel tasks on one workspace are arbitrated by write-path
 *    ownership: disjoint write-sets may run concurrently, overlaps and
 *    workspace-wide run_profile steps conflict (G4).
 */

import { createHash, randomUUID } from "crypto";
import { prisma } from "../database";
import { writeAuditLog } from "./audit-log.service";
import { omniWorkspaceService } from "./omni-workspace.service";
import { omniContextService } from "./omni-context.service";
import { omniProjectPolicyService } from "./omni-project-policy.service";
import { createBranchAndPr, PublishError } from "./omni-github-publish";
import {
  suggestAgentForStep,
  suggestReviewerFor,
} from "./omni-agent-roster";
import { unifiedDiff } from "./omni-diff";
import { aiGateway } from "./ai-gateway.service";
import {
  OmniTaskPlanSchema,
  PRIVILEGED_TASK_TOOLS,
  type OmniTaskPlan,
  type TaskPlanStep,
} from "../../../shared/omni-tasks";
import type { OmniTask, OmniWorkspaceEvent } from "@prisma/client";

const MAX_SEARCH_RESULTS = 50;
const MAX_SEARCH_FILES = 200;
/** Per-user concurrency budget across all workspaces (G4.4). */
const MAX_CONCURRENT_TASKS_PER_USER = 3;
/** Task statuses whose plan write-set occupies workspace paths. */
const PATH_OCCUPYING_STATUSES = ["RUNNING", "REVIEW"] as const;

export class TaskError extends Error {
  constructor(
    message: string,
    readonly code:
      | "NOT_FOUND"
      | "INVALID_TRANSITION"
      | "PLAN_INVALID"
      | "STEP_FAILED"
      | "CONFLICT"
      | "FORBIDDEN"
      | "PROVIDER_UNAVAILABLE"
      | "PUBLISH_FAILED"
      | "PUBLISH_CONFLICT"
  ) {
    super(message);
    this.name = "TaskError";
  }
}

const REPO_FULL_NAME_LOCAL = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const PINNED_SHA_LOCAL = /^[0-9a-f]{40}$/;

const TERMINAL_TASK_STATUSES: ReadonlySet<string> = new Set([
  "ACCEPTED",
  "REJECTED",
  "FAILED",
  "CANCELLED",
]);

function toTaskApiShape(task: OmniTask) {
  return {
    id: task.id,
    workspaceId: task.workspaceId,
    goal: task.goal,
    plan: task.plan,
    planVersion: task.planVersion,
    planSource: task.planSource,
    contextBundle: task.contextBundle ?? undefined,
    dependsOn: parseDependsOn(task.dependsOn),
    status: task.status,
    assignedRole: task.assignedRole ?? undefined,
    reviewerRole: task.reviewerRole ?? undefined,
    error: task.error ?? undefined,
    publishResult: (task.publishResult as Record<string, unknown> | null) ?? undefined,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    startedAt: task.startedAt ?? undefined,
    finishedAt: task.finishedAt ?? undefined,
  };
}

// ── Planning ──────────────────────────────────────────────────────────────

const PLANNER_SYSTEM = `You are the FEEXSYSTEMS Omni coding-task planner.
Given a goal and workspace context, produce a JSON task plan. Rules:
- steps may ONLY use these tools: workspace.list_files, workspace.read_file,
  workspace.search, workspace.write_file, workspace.apply_patch, workspace.run_profile.
- Prefer the smallest plan that satisfies the goal; inspection steps first.
- apply_patch/write_file/run_profile steps are privileged — a human approves them.
- args must be JSON objects with string values where the tool requires them.
Respond with ONLY the JSON object matching the schema.`;

function heuristicPlan(goal: string): OmniTaskPlan {
  // Honest fallback when no model provider is reachable: an inspection-only
  // plan. It cannot fabricate edits — privileged steps require real intent
  // that only a model (or a human-authored plan) can supply.
  const keywords = goal
    .toLowerCase()
    .split(/[^a-z0-9_.\-/]+/)
    .filter((w) => w.length > 2)
    .slice(0, 5);
  const steps: TaskPlanStep[] = [
    {
      id: "s1",
      tool: "workspace.list_files",
      args: {},
      rationale: "Inspect workspace contents before planning edits",
    },
  ];
  if (keywords.length > 0) {
    steps.push({
      id: "s2",
      tool: "workspace.search",
      args: { query: keywords[0]! },
      rationale: "Locate files relevant to the goal",
    });
  }
  return {
    version: 1,
    goal,
    steps,
    acceptanceCriteria: [`Goal addressed: ${goal}`],
    permissionRequests: [],
    source: "heuristic",
  };
}

async function buildPlan(
  goal: string,
  workspaceId: string,
  context?: Awaited<ReturnType<typeof omniContextService.plannerContext>>
): Promise<OmniTaskPlan> {
  const user = JSON.stringify({
    goal,
    workspaceId,
    context: context ?? null,
    allowedTools: [
      "workspace.list_files",
      "workspace.read_file",
      "workspace.search",
      "workspace.write_file",
      "workspace.apply_patch",
      "workspace.run_profile",
    ],
  });
  try {
    const out = await aiGateway.generateObject<unknown>(PLANNER_SYSTEM, user, {
      temperature: 0.2,
      maxTokens: 2000,
    });
    if (out?.object) {
      const parsed = OmniTaskPlanSchema.safeParse(out.object);
      if (parsed.success) {
        // Re-check tool allowlist and privileged flags defensively.
        const plan = parsed.data;
        for (const s of plan.steps) {
          if (PRIVILEGED_TASK_TOOLS.has(s.tool)) s.requiresApproval = true;
        }
        return { ...plan, source: "model" };
      }
    }
  } catch {
    // Provider failure → honest heuristic fallback below.
  }
  return heuristicPlan(goal);
}

// ── Events ────────────────────────────────────────────────────────────────

async function nextSequence(workspaceId: string): Promise<number> {
  const agg = await prisma.omniWorkspaceEvent.aggregate({
    where: { workspaceId },
    _max: { sequence: true },
  });
  // Real Prisma returns null on empty sets; prismock returns -Infinity.
  const max = agg._max.sequence;
  return (typeof max === "number" && Number.isFinite(max) ? max : 0) + 1;
}

async function appendEvent(input: {
  workspaceId: string;
  taskId?: string;
  type: string;
  payload?: Record<string, unknown>;
}): Promise<OmniWorkspaceEvent> {
  // Sequence is per-workspace; the unique index is the backstop against
  // concurrent appends — retry once on conflict.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await prisma.omniWorkspaceEvent.create({
        data: {
          workspaceId: input.workspaceId,
          taskId: input.taskId,
          sequence: await nextSequence(input.workspaceId),
          type: input.type,
          payload: (input.payload ?? {}) as object,
        },
      });
    } catch (err) {
      if (attempt === 1) throw err;
    }
  }
  throw new Error("unreachable");
}

async function auditTask(task: OmniTask, action: string, extra?: Record<string, unknown>) {
  await writeAuditLog({
    tenantId: task.tenantId ?? task.userId,
    actorId: task.userId,
    resourceType: "OmniTask",
    resourceId: task.id,
    action,
    metadata: {
      workspaceId: task.workspaceId,
      status: task.status,
      planSource: task.planSource,
      ...extra,
    },
  });
}

// ── Typed coding tools ────────────────────────────────────────────────────

interface ToolContext {
  task: OmniTask;
  userId: string;
}

async function runTool(ctx: ToolContext, step: TaskPlanStep): Promise<unknown> {
  const wsId = ctx.task.workspaceId;
  const uid = ctx.userId;
  switch (step.tool) {
    case "workspace.list_files": {
      const files = await omniWorkspaceService.listFiles(wsId, uid);
      return { files: files.slice(0, 500), count: files.length };
    }
    case "workspace.read_file": {
      const path = String(step.args.path ?? "");
      const file = await omniWorkspaceService.readFile(wsId, uid, path);
      return { path: file.path, content: file.content, sha256: file.sha256, sizeBytes: file.sizeBytes };
    }
    case "workspace.search": {
      const query = String(step.args.query ?? "").toLowerCase();
      if (!query) throw new TaskError("search requires a non-empty query", "STEP_FAILED");
      const files = await omniWorkspaceService.listFiles(wsId, uid);
      const matches: { path: string; line: number; text: string }[] = [];
      for (const f of files.slice(0, MAX_SEARCH_FILES)) {
        if (matches.length >= MAX_SEARCH_RESULTS) break;
        const file = await omniWorkspaceService.readFile(wsId, uid, f.path);
        const lines = file.content.split("\n");
        lines.forEach((text, idx) => {
          if (matches.length < MAX_SEARCH_RESULTS && text.toLowerCase().includes(query)) {
            matches.push({ path: f.path, line: idx + 1, text: text.slice(0, 300) });
          }
        });
      }
      return { query: step.args.query, matches, truncated: files.length > MAX_SEARCH_FILES };
    }
    case "workspace.write_file": {
      const path = String(step.args.path ?? "");
      const content = String(step.args.content ?? "");
      // Capture pre-write content for the review diff when the file exists.
      let before: string | null = null;
      try {
        before = (await omniWorkspaceService.readFile(wsId, uid, path)).content;
      } catch {
        before = null;
      }
      const result = await omniWorkspaceService.writeFile(wsId, uid, path, content);
      const after = content;
      await recordPatchArtifact(ctx, {
        path,
        baseSha256: before === null ? "" : sha256Of(before),
        resultSha256: result.sha256,
        beforeContent: before ?? "",
        afterContent: after,
        edits: [],
        kind: "write",
      });
      return result;
    }
    case "workspace.apply_patch": {
      const path = String(step.args.path ?? "");
      const edits = step.args.edits;
      if (!Array.isArray(edits)) {
        throw new TaskError("apply_patch requires an edits array", "STEP_FAILED");
      }
      const normalizedEdits = (edits as { oldText: string; newText: string }[]).map((e) => ({
        oldText: e.oldText,
        newText: e.newText,
      }));
      const editsKey = JSON.stringify(normalizedEdits);

      const before = await omniWorkspaceService.readFile(wsId, uid, path);

      // Idempotent replay (G3.6): if this task already applied the identical
      // patch and the file still matches the post-patch hash, skip re-applying
      // — the context text no longer exists, so a naive retry would fail.
      const prior = await prisma.omniPatchArtifact.findFirst({
        where: { taskId: ctx.task.id, path },
        orderBy: { createdAt: "desc" },
      });
      if (
        prior &&
        JSON.stringify(prior.edits) === editsKey &&
        before.sha256 === prior.resultSha256
      ) {
        return {
          path,
          sha256: prior.resultSha256,
          sizeBytes: before.sizeBytes,
          editsApplied: 0,
          skipped: "idempotent-replay",
        };
      }

      const result = await omniWorkspaceService.applyFilePatch(
        wsId,
        uid,
        path,
        normalizedEdits,
        { expectedSha256: typeof step.args.expectedSha256 === "string" ? step.args.expectedSha256 : undefined }
      );
      const after = await omniWorkspaceService.readFile(wsId, uid, path);
      await recordPatchArtifact(ctx, {
        path,
        baseSha256: before.sha256,
        resultSha256: result.sha256,
        beforeContent: before.content,
        afterContent: after.content,
        edits: normalizedEdits,
        kind: "patch",
      });
      return { ...result, editsApplied: (result as { editsApplied?: number }).editsApplied };
    }
    case "workspace.run_profile": {
      const profile = String(step.args.profile ?? "");
      const allowed = ["repo-read", "repo-test", "repo-build"] as const;
      if (!allowed.includes(profile as (typeof allowed)[number])) {
        throw new TaskError(`profile '${profile}' is not allowed for workspace tasks`, "STEP_FAILED");
      }
      const result = await omniWorkspaceService.runValidation(
        wsId,
        uid,
        profile as "repo-read" | "repo-test" | "repo-build",
        typeof step.args.idempotencyKey === "string" ? step.args.idempotencyKey : undefined
      );
      return result;
    }
    default:
      throw new TaskError(`unknown tool '${String(step.tool)}'`, "STEP_FAILED");
  }
}

function sha256Of(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

async function recordPatchArtifact(
  ctx: ToolContext,
  input: {
    path: string;
    baseSha256: string;
    resultSha256: string;
    beforeContent: string;
    afterContent: string;
    edits: unknown[];
    kind: "write" | "patch";
  }
) {
  // Idempotent replay: an identical artifact for this task+path+hashes exists.
  const existing = await prisma.omniPatchArtifact.findFirst({
    where: {
      taskId: ctx.task.id,
      path: input.path,
      baseSha256: input.baseSha256,
      resultSha256: input.resultSha256,
    },
  });
  if (existing) return existing;

  // Conflict detection (G3.7 slice): another task on this workspace already
  // produced a pending patch against the same base hash for this path.
  if (input.kind === "patch" && input.baseSha256) {
    const conflict = await prisma.omniPatchArtifact.findFirst({
      where: {
        workspaceId: ctx.task.workspaceId,
        path: input.path,
        baseSha256: input.baseSha256,
        taskId: { not: ctx.task.id },
      },
    });
    if (conflict) {
      throw new TaskError(
        `patch conflicts with artifact ${conflict.id} on ${input.path} — resolve before retrying`,
        "CONFLICT"
      );
    }
  }

  const diffText = unifiedDiff(input.path, input.beforeContent, input.afterContent) ?? "";
  return prisma.omniPatchArtifact.create({
    data: {
      workspaceId: ctx.task.workspaceId,
      taskId: ctx.task.id,
      path: input.path,
      baseSha256: input.baseSha256,
      resultSha256: input.resultSha256,
      diffText,
      edits: input.edits as object,
      status: "APPLIED",
    },
  });
}

/**
 * Execute a task plan step-wise. Shared by approve and retry — tool
 * semantics are idempotent so replay after failure is safe. Ends in REVIEW
 * on success or FAILED with a persisted step.failed event.
 */
async function executePlan(
  running: OmniTask,
  plan: OmniTaskPlan,
  userId: string,
  workspaceId: string
): Promise<OmniTask> {
  const ctx: ToolContext = { task: running, userId };
  try {
    for (const step of plan.steps) {
      await renewTaskLease(running.id, running.leaseOwner);
      await appendEvent({
        workspaceId,
        taskId: running.id,
        type: "step.started",
        payload: { stepId: step.id, tool: step.tool },
      });
      try {
        const result = await runTool(ctx, step);
        await appendEvent({
          workspaceId,
          taskId: running.id,
          type: "step.completed",
          payload: { stepId: step.id, tool: step.tool, result: summarize(result) },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message.slice(0, 500) : "step failed";
        await appendEvent({
          workspaceId,
          taskId: running.id,
          type: "step.failed",
          payload: { stepId: step.id, tool: step.tool, error: message },
        });
        throw err;
      }
    }
  } catch (err) {
    const failed = await prisma.omniTask.update({
      where: { id: running.id },
      data: {
        status: "FAILED",
        error: err instanceof Error ? err.message.slice(0, 500) : "task failed",
        finishedAt: new Date(),
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    });
    await appendEvent({
      workspaceId,
      taskId: running.id,
      type: "task.failed",
      payload: { error: failed.error },
    });
    await auditTask(failed, "omni.task.failed");
    await settleDependents(failed);
    return failed;
  }

  const review = await prisma.omniTask.update({
    where: { id: running.id },
    data: {
      status: "REVIEW",
      finishedAt: new Date(),
      leaseOwner: null,
      leaseExpiresAt: null,
    },
  });
  await appendEvent({
    workspaceId,
    taskId: running.id,
    type: "review.requested",
    payload: { reviewerRole: review.reviewerRole },
  });
  await auditTask(review, "omni.task.review_requested");
  return review;
}

// ── Concurrency & dependency governance (spec gate G4) ────────────────────

function parseDependsOn(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
}

/** Paths a plan mutates. run_profile is workspace-wide → "*" wildcard. */
function taskWritePaths(plan: OmniTaskPlan): Set<string> {
  const paths = new Set<string>();
  for (const step of plan.steps) {
    if (step.tool === "workspace.write_file" || step.tool === "workspace.apply_patch") {
      const p = step.args.path;
      if (typeof p === "string" && p.length > 0) paths.add(p);
    } else if (step.tool === "workspace.run_profile") {
      paths.add("*");
    }
  }
  return paths;
}

function writeSetsConflict(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 || b.size === 0) return false;
  if (a.has("*") || b.has("*")) return true;
  for (const p of a) if (b.has(p)) return true;
  return false;
}

/**
 * Start-of-run arbitration (G4.3/G4.4): per-user concurrency budget plus
 * per-workspace write-path ownership. Parallel tasks are allowed only on
 * disjoint write-sets; run_profile occupies the whole workspace.
 */
async function assertCanStart(task: OmniTask, plan: OmniTaskPlan, userId: string): Promise<void> {
  const running = await prisma.omniTask.count({
    where: { userId, status: "RUNNING", id: { not: task.id } },
  });
  if (running >= MAX_CONCURRENT_TASKS_PER_USER) {
    throw new TaskError(
      `concurrency budget reached (${MAX_CONCURRENT_TASKS_PER_USER} running tasks)`,
      "CONFLICT"
    );
  }

  const mine = taskWritePaths(plan);
  if (mine.size === 0) return;
  const occupants = await prisma.omniTask.findMany({
    where: {
      workspaceId: task.workspaceId,
      id: { not: task.id },
      status: { in: [...PATH_OCCUPYING_STATUSES] },
    },
    select: { id: true, plan: true },
  });
  for (const other of occupants) {
    const parsed = OmniTaskPlanSchema.safeParse(other.plan);
    if (!parsed.success) continue;
    if (writeSetsConflict(mine, taskWritePaths(parsed.data))) {
      throw new TaskError(
        `write paths overlap with active task ${other.id} — wait for it to reach a terminal state or narrow the plan`,
        "CONFLICT"
      );
    }
  }
}

/**
 * G4.4: execution lease. The claim is atomic — only one approver/retry can
 * move a task into RUNNING, and a stale lease (crashed executor) can be
 * re-claimed. Renewed per step inside executePlan.
 */
const TASK_LEASE_MS = 15 * 60 * 1000;

async function claimTaskLease(
  taskId: string,
  allowedFrom: string[],
  leaseOwner: string
): Promise<boolean> {
  const now = new Date();
  const claimed = await prisma.omniTask.updateMany({
    where: {
      id: taskId,
      status: { in: allowedFrom },
      OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lt: now } }],
    },
    data: {
      leaseOwner,
      leaseExpiresAt: new Date(now.getTime() + TASK_LEASE_MS),
    },
  });
  return claimed.count === 1;
}

async function renewTaskLease(taskId: string, leaseOwner: string | null): Promise<void> {
  if (!leaseOwner) return;
  await prisma.omniTask
    .updateMany({
      where: { id: taskId, leaseOwner },
      data: { leaseExpiresAt: new Date(Date.now() + TASK_LEASE_MS) },
    })
    .catch(() => undefined);
}

/**
 * After a task reaches a terminal state, release or fail its BLOCKED
 * dependents (G4.2 handoff). Unblock requires ALL dependencies ACCEPTED;
 * any dependency ending REJECTED/FAILED/CANCELLED fails the dependent —
 * it can never satisfy its precondition.
 */
async function settleDependents(changed: OmniTask): Promise<void> {
  const blocked = await prisma.omniTask.findMany({ where: { status: "BLOCKED" } });
  for (const dep of blocked) {
    const deps = parseDependsOn(dep.dependsOn);
    if (!deps.includes(changed.id)) continue;

    const depTasks = await prisma.omniTask.findMany({ where: { id: { in: deps } } });
    const byId = new Map(depTasks.map((t) => [t.id, t]));
    const statusOf = (id: string) => byId.get(id)?.status ?? "FAILED";

    if (deps.every((id) => statusOf(id) === "ACCEPTED")) {
      const plan = OmniTaskPlanSchema.safeParse(dep.plan);
      const hasPrivileged =
        plan.success &&
        plan.data.steps.some((s) => s.requiresApproval || PRIVILEGED_TASK_TOOLS.has(s.tool));
      // G6.2: a project policy may force approval even for unblocked tasks.
      const depWs = await prisma.omniWorkspace.findUnique({
        where: { id: dep.workspaceId },
        select: { projectId: true },
      });
      const forcedApproval = await omniProjectPolicyService.requiresTaskApproval(
        dep.userId,
        depWs?.projectId ?? null
      );
      const updated = await prisma.omniTask.update({
        where: { id: dep.id },
        data: {
          status: hasPrivileged || forcedApproval ? "AWAITING_APPROVAL" : "PLANNED",
        },
      });
      await appendEvent({
        workspaceId: dep.workspaceId,
        taskId: dep.id,
        type: "task.unblocked",
        payload: { byTaskId: changed.id },
      });
      await auditTask(updated, "omni.task.unblocked");
    } else if (
      deps.some((id) => {
        const s = statusOf(id);
        return s !== "ACCEPTED" && TERMINAL_TASK_STATUSES.has(s);
      })
    ) {
      const updated = await prisma.omniTask.update({
        where: { id: dep.id },
        data: {
          status: "FAILED",
          error: `dependency ${changed.id} ended ${changed.status.toLowerCase()}`,
          finishedAt: new Date(),
        },
      });
      await appendEvent({
        workspaceId: dep.workspaceId,
        taskId: dep.id,
        type: "task.dependency_failed",
        payload: { dependencyTaskId: changed.id, dependencyStatus: changed.status },
      });
      await auditTask(updated, "omni.task.dependency_failed");
    }
    // Otherwise dependencies are still in flight — stay BLOCKED.
  }
}

// ── Service ───────────────────────────────────────────────────────────────

export const omniTaskService = {
  async createTask(input: {
    userId: string;
    tenantId?: string;
    workspaceId: string;
    goal: string;
    idempotencyKey?: string;
    dependsOnTaskIds?: string[];
  }): Promise<OmniTask> {
    if (input.idempotencyKey) {
      const existing = await prisma.omniTask.findFirst({
        where: { userId: input.userId, idempotencyKey: input.idempotencyKey },
      });
      if (existing) return existing;
    }

    // Ownership + liveness via the workspace service (IDOR-safe NOT_FOUND).
    const ws = await omniWorkspaceService.getWorkspace(input.workspaceId, input.userId);
    if (["STOPPED", "EXPIRED", "FAILED"].includes(ws.status)) {
      throw new TaskError(`workspace is ${ws.status.toLowerCase()}`, "INVALID_TRANSITION");
    }

    // G4.2: dependency graph — every dependency must be an owned task.
    // Deps are only ever added at creation, so the graph stays acyclic.
    const dependsOn = [...new Set(input.dependsOnTaskIds ?? [])].slice(0, 10);
    for (const depId of dependsOn) {
      const dep = await prisma.omniTask.findFirst({
        where: { id: depId, userId: input.userId },
      });
      if (!dep) throw new TaskError("dependency task not found", "NOT_FOUND");
    }

    // G3.3: planner sees canonical World Model + workspace inventory.
    const plannerCtx = await omniContextService.plannerContext(ws, input.userId);
    const plan = await buildPlan(input.goal, input.workspaceId, plannerCtx);
    const hasPrivileged = plan.steps.some(
      (s) => s.requiresApproval || PRIVILEGED_TASK_TOOLS.has(s.tool)
    );
    // G6.2: fetch the project policy once — it gates approval, run profiles
    // and the agent roster allowlist for this task.
    const projectPolicy = ws.projectId
      ? await omniProjectPolicyService.getPolicy(input.userId, ws.projectId)
      : null;
    const rosterAllowlist = projectPolicy?.agentRoster ?? null;
    const needsApproval = hasPrivileged || (projectPolicy?.requireTaskApproval ?? false);

    // G3.2: bind each step to a registered roster agent via owns_paths.
    // G6.2: a project agentRoster allowlist overrides suggestions that name
    // an unlisted agent (deterministic fallback to the first allowlisted id).
    // Binding is advisory metadata — execution still uses allowlisted tools.
    const stepAgents: Record<string, string> = {};
    const policyOverrides: Record<string, { suggested: string; assigned: string }> = {};
    for (const step of plan.steps) {
      let agentId = suggestAgentForStep(step);
      if (agentId && rosterAllowlist && !rosterAllowlist.includes(agentId)) {
        policyOverrides[step.id] = { suggested: agentId, assigned: rosterAllowlist[0]! };
        agentId = rosterAllowlist[0]!;
      }
      if (agentId) {
        step.agentId = agentId;
        stepAgents[step.id] = agentId;
      }
    }
    const primaryAgent =
      plan.steps.map((s) => s.agentId).find((a): a is string => Boolean(a)) ?? null;
    const assignedRole = primaryAgent ?? "omni-coding-agent";
    const reviewerRole =
      suggestReviewerFor(primaryAgent, rosterAllowlist) ?? "omni-review-agent";

    // G3.3: persist the full context bundle (World Model + inventory +
    // excerpts of files the plan touches) for reviewer auditability.
    const contextBundle = await omniContextService.buildContextBundle({
      workspace: ws,
      userId: input.userId,
      goal: input.goal,
      steps: plan.steps,
    });

    let task: OmniTask;
    try {
      task = await prisma.omniTask.create({
        data: {
          workspaceId: input.workspaceId,
          userId: input.userId,
          tenantId: input.tenantId,
          goal: input.goal,
          plan: plan as unknown as object,
          planSource: plan.source,
          contextBundle: contextBundle as unknown as object,
          dependsOn: dependsOn as unknown as object,
          status:
            dependsOn.length > 0
              ? "BLOCKED"
              : needsApproval
                ? "AWAITING_APPROVAL"
                : "PLANNED",
          assignedRole,
          reviewerRole,
          idempotencyKey: input.idempotencyKey,
        },
      });
    } catch (err) {
      if (input.idempotencyKey && typeof err === "object" && err !== null && "code" in err && (err as { code: string }).code === "P2002") {
        const existing = await prisma.omniTask.findFirst({
          where: { userId: input.userId, idempotencyKey: input.idempotencyKey },
        });
        if (existing) return existing;
      }
      throw err;
    }

    await appendEvent({
      workspaceId: input.workspaceId,
      taskId: task.id,
      type: "task.created",
      payload: { goal: input.goal, planSource: plan.source },
    });
    await appendEvent({
      workspaceId: input.workspaceId,
      taskId: task.id,
      type: "plan.created",
      payload: { version: plan.version, steps: plan.steps.length, source: plan.source },
    });
    await appendEvent({
      workspaceId: input.workspaceId,
      taskId: task.id,
      type: "task.agents_bound",
      payload: {
        assignedRole,
        reviewerRole,
        stepAgents,
        contextSources: contextBundle.sources,
        ...(rosterAllowlist ? { policyAgentRoster: rosterAllowlist } : {}),
        ...(Object.keys(policyOverrides).length > 0
          ? { policyOverrides }
          : {}),
      },
    });
    if (dependsOn.length > 0) {
      await appendEvent({
        workspaceId: input.workspaceId,
        taskId: task.id,
        type: "task.blocked",
        payload: { dependsOn },
      });
    } else if (needsApproval) {
      await appendEvent({
        workspaceId: input.workspaceId,
        taskId: task.id,
        type: "approval.requested",
        payload: {
          reason:
            !hasPrivileged && projectPolicy?.requireTaskApproval
              ? "project policy requires approval for all tasks"
              : "plan contains privileged tools",
        },
      });
    }
    await auditTask(task, "omni.task.created", { steps: plan.steps.length });
    return task;
  },

  async getTask(taskId: string, userId: string) {
    const task = await prisma.omniTask.findFirst({ where: { id: taskId, userId } });
    if (!task) throw new TaskError("task not found", "NOT_FOUND");
    return toTaskApiShape(task);
  },

  async listTasks(userId: string, workspaceId?: string, limit = 20) {
    await this.reconcileOrphanedTasks();
    const tasks = await prisma.omniTask.findMany({
      where: { userId, ...(workspaceId ? { workspaceId } : {}) },
      orderBy: { createdAt: "desc" },
      take: Math.min(limit, 50),
    });
    return tasks.map(toTaskApiShape);
  },

  async listPatches(taskId: string, userId: string) {
    const task = await prisma.omniTask.findFirst({ where: { id: taskId, userId } });
    if (!task) throw new TaskError("task not found", "NOT_FOUND");
    return prisma.omniPatchArtifact.findMany({
      where: { taskId: task.id },
      orderBy: { createdAt: "asc" },
    });
  },

  async listEvents(taskId: string, userId: string, afterSequence = 0, limit = 200) {
    const task = await prisma.omniTask.findFirst({ where: { id: taskId, userId } });
    if (!task) throw new TaskError("task not found", "NOT_FOUND");
    return prisma.omniWorkspaceEvent.findMany({
      where: { taskId: task.id, sequence: { gt: afterSequence } },
      orderBy: { sequence: "asc" },
      take: Math.min(limit, 500),
    });
  },

  async approveTask(taskId: string, userId: string): Promise<OmniTask> {
    await this.reconcileOrphanedTasks();
    const task = await prisma.omniTask.findFirst({ where: { id: taskId, userId } });
    if (!task) throw new TaskError("task not found", "NOT_FOUND");
    if (task.status === "BLOCKED") {
      throw new TaskError(
        "task is blocked — waiting on dependency tasks to be accepted",
        "INVALID_TRANSITION"
      );
    }
    if (task.status !== "AWAITING_APPROVAL" && task.status !== "PLANNED") {
      throw new TaskError(`task is ${task.status.toLowerCase()} — cannot approve`, "INVALID_TRANSITION");
    }

    const plan = OmniTaskPlanSchema.parse(task.plan);
    await assertCanStart(task, plan, userId);
    const leaseOwner = `task-${randomUUID()}`;
    if (!(await claimTaskLease(task.id, ["AWAITING_APPROVAL", "PLANNED"], leaseOwner))) {
      throw new TaskError("task is already claimed by another executor", "INVALID_TRANSITION");
    }
    const running = await prisma.omniTask.update({
      where: { id: task.id },
      data: { status: "RUNNING", startedAt: new Date() },
    });
    await appendEvent({
      workspaceId: task.workspaceId,
      taskId: task.id,
      type: "approval.granted",
      payload: { approver: userId },
    });
    await appendEvent({
      workspaceId: task.workspaceId,
      taskId: task.id,
      type: "task.started",
      payload: { steps: plan.steps.length },
    });

    return executePlan(running, plan, userId, task.workspaceId);
  },

  /**
   * Retry a FAILED or CANCELLED task (spec G3.6). Tool semantics are
   * idempotent — patch artifacts dedupe on content hashes and file writes
   * are content-addressed — so replaying the plan is safe. The event log
   * preserves the full history across attempts.
   */
  async retryTask(taskId: string, userId: string): Promise<OmniTask> {
    await this.reconcileOrphanedTasks();
    const task = await prisma.omniTask.findFirst({ where: { id: taskId, userId } });
    if (!task) throw new TaskError("task not found", "NOT_FOUND");
    if (task.status !== "FAILED" && task.status !== "CANCELLED") {
      throw new TaskError(
        `task is ${task.status.toLowerCase()} — only failed or cancelled tasks can be retried`,
        "INVALID_TRANSITION"
      );
    }

    const plan = OmniTaskPlanSchema.parse(task.plan);
    await assertCanStart(task, plan, userId);
    const leaseOwner = `task-${randomUUID()}`;
    if (!(await claimTaskLease(task.id, ["FAILED", "CANCELLED"], leaseOwner))) {
      throw new TaskError("task is already claimed by another executor", "INVALID_TRANSITION");
    }
    const running = await prisma.omniTask.update({
      where: { id: task.id },
      data: { status: "RUNNING", startedAt: new Date(), finishedAt: null, error: null },
    });
    await appendEvent({
      workspaceId: task.workspaceId,
      taskId: task.id,
      type: "task.retried",
      payload: { retriedBy: userId, previousStatus: task.status },
    });
    await auditTask(running, "omni.task.retried", { previousStatus: task.status });
    return executePlan(running, plan, userId, task.workspaceId);
  },

  /**
   * RUNNING rows whose executor died mid-flight are orphaned — same
   * reconciliation pattern as e2bJobService. Called on task reads/submits.
   */
  async reconcileOrphanedTasks(): Promise<number> {
    const now = new Date();
    const cutoff = new Date(now.getTime() - 10 * 60 * 1000);
    const stale = await prisma.omniTask.findMany({
      where: {
        status: "RUNNING",
        OR: [
          // G4.4: lease expired — the executor that held it is presumed dead.
          { leaseExpiresAt: { lt: now } },
          // Legacy rows without a lease fall back to the updatedAt cutoff.
          { leaseExpiresAt: null, updatedAt: { lt: cutoff } },
        ],
      },
      select: { id: true, workspaceId: true },
    });
    for (const { id, workspaceId } of stale) {
      const updated = await prisma.omniTask.update({
        where: { id },
        data: {
          status: "FAILED",
          error: "orphaned: executor lost before completion",
          finishedAt: new Date(),
          leaseOwner: null,
          leaseExpiresAt: null,
        },
      });
      await appendEvent({
        workspaceId,
        taskId: id,
        type: "task.failed",
        payload: { error: "orphaned: executor lost before completion" },
      });
      await auditTask(updated, "omni.task.orphaned");
      await settleDependents(updated);
    }
    return stale.length;
  },

  async rejectApproval(taskId: string, userId: string): Promise<OmniTask> {
    const task = await prisma.omniTask.findFirst({ where: { id: taskId, userId } });
    if (!task) throw new TaskError("task not found", "NOT_FOUND");
    if (task.status !== "AWAITING_APPROVAL" && task.status !== "PLANNED") {
      throw new TaskError(`task is ${task.status.toLowerCase()} — cannot reject`, "INVALID_TRANSITION");
    }
    const updated = await prisma.omniTask.update({
      where: { id: task.id },
      data: { status: "REJECTED", finishedAt: new Date() },
    });
    await appendEvent({
      workspaceId: task.workspaceId,
      taskId: task.id,
      type: "approval.rejected",
      payload: { approver: userId },
    });
    await auditTask(updated, "omni.task.rejected");
    await settleDependents(updated);
    return updated;
  },

  async acceptTask(taskId: string, userId: string): Promise<OmniTask> {
    const task = await prisma.omniTask.findFirst({ where: { id: taskId, userId } });
    if (!task) throw new TaskError("task not found", "NOT_FOUND");
    if (task.status !== "REVIEW") {
      throw new TaskError(`task is ${task.status.toLowerCase()} — not awaiting review`, "INVALID_TRANSITION");
    }
    const updated = await prisma.omniTask.update({
      where: { id: task.id },
      data: { status: "ACCEPTED" },
    });
    await appendEvent({
      workspaceId: task.workspaceId,
      taskId: task.id,
      type: "task.accepted",
      payload: { acceptedBy: userId, reviewerRole: task.reviewerRole },
    });
    await auditTask(updated, "omni.task.accepted");
    await settleDependents(updated);
    return updated;
  },

  async cancelTask(taskId: string, userId: string): Promise<OmniTask> {
    const task = await prisma.omniTask.findFirst({ where: { id: taskId, userId } });
    if (!task) throw new TaskError("task not found", "NOT_FOUND");
    if (TERMINAL_TASK_STATUSES.has(task.status)) {
      throw new TaskError(`task already ${task.status.toLowerCase()}`, "INVALID_TRANSITION");
    }
    const updated = await prisma.omniTask.update({
      where: { id: task.id },
      data: { status: "CANCELLED", finishedAt: new Date(), leaseOwner: null, leaseExpiresAt: null },
    });
    await appendEvent({
      workspaceId: task.workspaceId,
      taskId: task.id,
      type: "task.cancelled",
      payload: { cancelledBy: userId },
    });
    await auditTask(updated, "omni.task.cancelled");
    await settleDependents(updated);
    return updated;
  },

  /**
   * G6.5 — publish an ACCEPTED task as a scoped branch + pull request.
   * Explicit user action only; never merges (G6.6). Idempotent: an
   * existing publishResult is returned unchanged. File integrity is
   * enforced — each touched path must still match its latest patch
   * artifact hash, so post-acceptance drift fails closed.
   */
  async publishTask(taskId: string, userId: string): Promise<OmniTask> {
    const task = await prisma.omniTask.findFirst({ where: { id: taskId, userId } });
    if (!task) throw new TaskError("task not found", "NOT_FOUND");
    if (task.publishResult) return task; // idempotent
    if (task.status !== "ACCEPTED") {
      throw new TaskError(
        `task is ${task.status.toLowerCase()} — only accepted tasks can be published`,
        "INVALID_TRANSITION"
      );
    }

    const ws = await prisma.omniWorkspace.findFirst({
      where: { id: task.workspaceId, userId },
    });
    if (!ws) throw new TaskError("workspace not found", "NOT_FOUND");
    if (!REPO_FULL_NAME_LOCAL.test(ws.repoFullName) || !ws.baseSha || !PINNED_SHA_LOCAL.test(ws.baseSha)) {
      throw new TaskError(
        "workspace is not bound to a pinned repository revision",
        "INVALID_TRANSITION"
      );
    }

    const token = process.env.GITHUB_TOKEN;
    if (!token) {
      throw new TaskError(
        "GitHub publish is not configured (GITHUB_TOKEN missing)",
        "PROVIDER_UNAVAILABLE"
      );
    }

    // Latest applied artifact per touched path → integrity anchor.
    const artifacts = await prisma.omniPatchArtifact.findMany({
      where: { taskId: task.id, status: "APPLIED" },
      orderBy: { createdAt: "asc" },
    });
    const latestByPath = new Map<string, (typeof artifacts)[number]>();
    for (const a of artifacts) latestByPath.set(a.path, a);
    if (latestByPath.size === 0) {
      throw new TaskError("task produced no file changes to publish", "INVALID_TRANSITION");
    }

    const drifted: string[] = [];
    const files: { path: string; content: string }[] = [];
    for (const [path, artifact] of latestByPath) {
      const file = await prisma.omniWorkspaceFile.findUnique({
        where: { workspaceId_path: { workspaceId: ws.id, path } },
      });
      if (!file || file.sha256 !== artifact.resultSha256) {
        drifted.push(path);
        continue;
      }
      files.push({ path, content: file.content });
    }
    if (drifted.length > 0) {
      throw new TaskError(
        `workspace files drifted since acceptance: ${drifted.join(", ")}`,
        "PUBLISH_CONFLICT"
      );
    }

    const branchName = `omni/task-${task.id.replace(/[^a-zA-Z0-9]/g, "").slice(-10).toLowerCase()}`;
    const title = `omni: ${task.goal.slice(0, 100)}`;
    const body = [
      `Automated publish of accepted Omni IDE task \`${task.id}\`.`,
      "",
      `**Goal:** ${task.goal}`,
      "",
      "**Files:**",
      ...files.map((f) => `- \`${f.path}\``),
      "",
      "_Review and merge via the normal CI/release controls — this PR was generated by FeexSystems Omni IDE._",
    ].join("\n");

    let result;
    try {
      result = await createBranchAndPr({
        token,
        repoFullName: ws.repoFullName,
        baseSha: ws.baseSha,
        branchName,
        files,
        title,
        body,
      });
    } catch (err) {
      if (err instanceof PublishError) {
        throw new TaskError(err.message, err.code === "NOT_CONFIGURED" ? "PROVIDER_UNAVAILABLE" : "PUBLISH_FAILED");
      }
      throw err;
    }

    const updated = await prisma.omniTask.update({
      where: { id: task.id },
      data: { publishResult: result as unknown as object },
    });
    await appendEvent({
      workspaceId: task.workspaceId,
      taskId: task.id,
      type: "task.published",
      payload: {
        branch: result.branch,
        commitSha: result.commitSha,
        prNumber: result.prNumber,
        prUrl: result.prUrl,
        fileCount: result.fileCount,
      },
    });
    await auditTask(updated, "omni.task.published", { prUrl: result.prUrl });
    return updated;
  },
};

function summarize(result: unknown): unknown {
  if (result === null || result === undefined) return null;
  if (typeof result !== "object") return result;
  const r = result as Record<string, unknown>;
  // Keep event payloads small: prefer identifiers over bulk content.
  const out: Record<string, unknown> = {};
  for (const key of ["path", "sha256", "sizeBytes", "jobId", "status", "profile", "editsApplied", "count"]) {
    if (key in r) out[key] = r[key];
  }
  if ("files" in r && Array.isArray(r.files)) out.fileCount = (r.files as unknown[]).length;
  if ("matches" in r && Array.isArray(r.matches)) out.matchCount = (r.matches as unknown[]).length;
  return Object.keys(out).length > 0 ? out : { ok: true };
}
