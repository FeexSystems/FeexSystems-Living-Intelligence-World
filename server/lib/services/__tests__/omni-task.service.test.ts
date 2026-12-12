/** @vitest-environment node */
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { OmniTaskPlan } from "../../../../shared/omni-tasks";
import { prismaMock } from "../../../test/prisma-mock";
import { omniWorkspaceService } from "../omni-workspace.service";
import { omniTaskService, TaskError } from "../omni-task.service";
import { omniProjectPolicyService } from "../omni-project-policy.service";
import { aiGateway } from "../ai-gateway.service";

vi.mock("../ai-gateway.service", () => ({
  aiGateway: { generateObject: vi.fn() },
}));

vi.mock("../omni-workspace-execution", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../omni-workspace-execution")>();
  return {
    ...actual,
    getWorkspaceExecutionProvider: vi.fn(() => ({
      id: "e2b",
      isConfigured: () => false, // provider outage by default in tests
      submitValidation: vi.fn(),
    })),
  };
});

const mockGenerateObject = vi.mocked(aiGateway.generateObject);

const USER_A = "user-a";
const USER_B = "user-b";
const SHA = "b".repeat(40);

async function makeWorkspace(userId = USER_A) {
  return omniWorkspaceService.createWorkspace({
    userId,
    repoFullName: "FeexSystems/FeexSystems-Living-Intelligence-World",
    baseSha: SHA,
  });
}

function modelPlan(steps: OmniTaskPlan["steps"]): OmniTaskPlan {
  return {
    version: 1,
    goal: "test goal",
    steps,
    acceptanceCriteria: ["done"],
    permissionRequests: [],
    source: "model",
  };
}

describe("omniTaskService", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockGenerateObject.mockResolvedValue(null); // heuristic path by default
    await prismaMock.omniWorkspaceEvent.deleteMany({});
    await prismaMock.omniPatchArtifact.deleteMany({});
    await prismaMock.omniTask.deleteMany({});
    await prismaMock.omniWorkspaceFile.deleteMany({});
    await prismaMock.omniWorkspace.deleteMany({});
  });

  it("creates a heuristic plan task and records events", async () => {
    const ws = await makeWorkspace();
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "inspect the repo layout",
    });
    expect(task.status).toBe("PLANNED"); // heuristic plan has no privileged steps
    expect(task.planSource).toBe("heuristic");
    const plan = task.plan as OmniTaskPlan;
    expect(plan.steps[0]!.tool).toBe("workspace.list_files");

    const events = await omniTaskService.listEvents(task.id, USER_A);
    const types = events.map((e) => e.type);
    expect(types).toEqual(
      expect.arrayContaining(["task.created", "plan.created"])
    );
  });

  it("uses a model plan when the gateway returns a valid one", async () => {
    const ws = await makeWorkspace();
    mockGenerateObject.mockResolvedValue({
      object: modelPlan([
        { id: "s1", tool: "workspace.list_files", args: {} },
        {
          id: "s2",
          tool: "workspace.apply_patch",
          args: { path: "README.md", edits: [{ oldText: "a", newText: "b" }] },
        },
      ]),
    } as never);
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "update readme",
    });
    expect(task.planSource).toBe("model");
    expect(task.status).toBe("AWAITING_APPROVAL"); // privileged step → approval gate
    const events = await omniTaskService.listEvents(task.id, USER_A);
    expect(events.map((e) => e.type)).toContain("approval.requested");
  });

  it("falls back to heuristic when the model plan is invalid", async () => {
    const ws = await makeWorkspace();
    mockGenerateObject.mockResolvedValue({
      object: { steps: [{ tool: "rm -rf /" }] },
    } as never);
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "anything",
    });
    expect(task.planSource).toBe("heuristic");
  });

  it("falls back to heuristic when the model provider is unavailable", async () => {
    const ws = await makeWorkspace();
    mockGenerateObject.mockRejectedValue(new Error("provider outage"));
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "inspect the repo",
    });
    expect(task.planSource).toBe("heuristic");
    expect(task.status).toBe("PLANNED");
  });

  it("is idempotent on idempotencyKey", async () => {
    const ws = await makeWorkspace();
    const input = {
      userId: USER_A,
      workspaceId: ws.id,
      goal: "same goal",
      idempotencyKey: "task-key-1",
    };
    const a = await omniTaskService.createTask(input);
    const b = await omniTaskService.createTask(input);
    expect(b.id).toBe(a.id);
  });

  it("scopes task access to the owner", async () => {
    const ws = await makeWorkspace(USER_A);
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "private goal",
    });
    await expect(omniTaskService.getTask(task.id, USER_B)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("executes a full edit→review→accept lifecycle with a patch artifact", async () => {
    const ws = await makeWorkspace();
    await omniWorkspaceService.writeFile(ws.id, USER_A, "src/app.ts", "const x = 1;\n");
    mockGenerateObject.mockResolvedValue({
      object: modelPlan([
        {
          id: "s1",
          tool: "workspace.apply_patch",
          args: {
            path: "src/app.ts",
            edits: [{ oldText: "const x = 1;", newText: "const x = 42;" }],
          },
        },
        { id: "s2", tool: "workspace.run_profile", args: { profile: "repo-read" } },
      ]),
    } as never);

    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "bump x",
    });
    expect(task.status).toBe("AWAITING_APPROVAL");

    const review = await omniTaskService.approveTask(task.id, USER_A);
    expect(review.status).toBe("FAILED"); // run_profile fails: provider unconfigured

    // File edit DID apply before the failing step — patches are recorded.
    const file = await omniWorkspaceService.readFile(ws.id, USER_A, "src/app.ts");
    expect(file.content).toBe("const x = 42;\n");

    const patches = await omniTaskService.listPatches(task.id, USER_A);
    expect(patches).toHaveLength(1);
    expect(patches[0]!.diffText).toContain("-const x = 1;");
    expect(patches[0]!.diffText).toContain("+const x = 42;");

    const events = await omniTaskService.listEvents(task.id, USER_A);
    const types = events.map((e) => e.type);
    expect(types).toEqual(
      expect.arrayContaining(["step.started", "step.completed", "step.failed", "task.failed"])
    );
  });

  it("completes a read-only plan to REVIEW and ACCEPTED", async () => {
    const ws = await makeWorkspace();
    await omniWorkspaceService.writeFile(ws.id, USER_A, "notes.txt", "hello world\n");
    mockGenerateObject.mockResolvedValue({
      object: modelPlan([
        { id: "s1", tool: "workspace.list_files", args: {} },
        { id: "s2", tool: "workspace.search", args: { query: "hello" } },
      ]),
    } as never);
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "find hello",
    });
    expect(task.status).toBe("PLANNED"); // no privileged steps

    const review = await omniTaskService.approveTask(task.id, USER_A);
    expect(review.status).toBe("REVIEW");
    const accepted = await omniTaskService.acceptTask(task.id, USER_A);
    expect(accepted.status).toBe("ACCEPTED");
  });

  it("fails the task on an invalid patch without touching the file", async () => {
    const ws = await makeWorkspace();
    await omniWorkspaceService.writeFile(ws.id, USER_A, "f.txt", "original\n");
    mockGenerateObject.mockResolvedValue({
      object: modelPlan([
        {
          id: "s1",
          tool: "workspace.apply_patch",
          args: { path: "f.txt", edits: [{ oldText: "does-not-exist", newText: "x" }] },
        },
      ]),
    } as never);
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "bad patch",
    });
    const failed = await omniTaskService.approveTask(task.id, USER_A);
    expect(failed.status).toBe("FAILED");
    const file = await omniWorkspaceService.readFile(ws.id, USER_A, "f.txt");
    expect(file.content).toBe("original\n");
    expect(await omniTaskService.listPatches(task.id, USER_A)).toHaveLength(0);
  });

  it("rejects approval, enforces transitions and cancels", async () => {
    const ws = await makeWorkspace();
    mockGenerateObject.mockResolvedValue({
      object: modelPlan([{ id: "s1", tool: "workspace.write_file", args: { path: "a.txt", content: "x" } }]),
    } as never);
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "write file",
    });
    expect(task.status).toBe("AWAITING_APPROVAL");

    const rejected = await omniTaskService.rejectApproval(task.id, USER_A);
    expect(rejected.status).toBe("REJECTED");
    await expect(omniTaskService.approveTask(task.id, USER_A)).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
    });

    const task2 = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "another",
      idempotencyKey: "k2",
    });
    const cancelled = await omniTaskService.cancelTask(task2.id, USER_A);
    expect(cancelled.status).toBe("CANCELLED");
    await expect(omniTaskService.acceptTask(task2.id, USER_A)).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
    });
  });

  it("retries a FAILED task through the same idempotent plan", async () => {
    const ws = await makeWorkspace();
    await omniWorkspaceService.writeFile(ws.id, USER_A, "f.txt", "v1\n");
    mockGenerateObject.mockResolvedValue({
      object: modelPlan([
        {
          id: "s1",
          tool: "workspace.apply_patch",
          args: { path: "f.txt", edits: [{ oldText: "v1", newText: "v2" }] },
        },
        { id: "s2", tool: "workspace.run_profile", args: { profile: "repo-test" } }, // fails: provider off
      ]),
    } as never);
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "edit then validate",
    });
    const failed = await omniTaskService.approveTask(task.id, USER_A);
    expect(failed.status).toBe("FAILED");
    expect((await omniWorkspaceService.readFile(ws.id, USER_A, "f.txt")).content).toBe("v2\n");

    // Retry: the patch step is idempotent — patch artifact dedupes, file stays v2.
    const patchesBefore = await omniTaskService.listPatches(task.id, USER_A);
    const retried = await omniTaskService.retryTask(task.id, USER_A);
    expect(retried.status).toBe("FAILED"); // run_profile still fails (provider off)
    expect((await omniWorkspaceService.readFile(ws.id, USER_A, "f.txt")).content).toBe("v2\n");
    const patchesAfter = await omniTaskService.listPatches(task.id, USER_A);
    expect(patchesAfter).toHaveLength(patchesBefore.length);

    const events = await omniTaskService.listEvents(task.id, USER_A);
    const types = events.map((e) => e.type);
    expect(types.filter((t) => t === "task.retried")).toHaveLength(1);
    expect(types.filter((t) => t === "step.started")).toHaveLength(4); // 2 steps × 2 attempts
  });

  it("rejects retry on non-failed tasks and reconciles orphaned RUNNING tasks", async () => {
    const ws = await makeWorkspace();
    mockGenerateObject.mockResolvedValue({
      object: modelPlan([{ id: "s1", tool: "workspace.list_files", args: {} }]),
    } as never);
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "g",
    });
    await expect(omniTaskService.retryTask(task.id, USER_A)).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
    });

    // Simulate an orphaned RUNNING row (executor died >10min ago).
    const stale = new Date(Date.now() - 11 * 60 * 1000);
    await prismaMock.omniTask.create({
      data: {
        workspaceId: ws.id,
        userId: USER_A,
        goal: "orphan",
        plan: modelPlan([{ id: "s1", tool: "workspace.list_files", args: {} }]) as object,
        planSource: "heuristic",
        status: "RUNNING",
        updatedAt: stale,
      },
    });
    const reconciled = await omniTaskService.reconcileOrphanedTasks();
    expect(reconciled).toBeGreaterThanOrEqual(1);
    const tasks = await omniTaskService.listTasks(USER_A, ws.id);
    const orphan = tasks.find((t) => t.goal === "orphan");
    expect(orphan?.status).toBe("FAILED");
    expect(orphan?.error).toContain("orphaned");
  });

  it("arbitrates parallel tasks by write-path ownership (G4.3)", async () => {
    const ws = await makeWorkspace();
    let currentPlan: OmniTaskPlan = modelPlan([]);
    mockGenerateObject.mockImplementation(() =>
      Promise.resolve({ object: currentPlan } as never)
    );

    const patchStep = (path: string, id: string) => ({
      id,
      tool: "workspace.apply_patch" as const,
      args: { path, edits: [{ oldText: "x", newText: "y" }] },
    });

    // Occupant: a RUNNING task mutating a.txt.
    currentPlan = modelPlan([patchStep("a.txt", "s1")]);
    const occupant = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "occupant",
    });
    await prismaMock.omniTask.update({
      where: { id: occupant.id },
      data: { status: "RUNNING" },
    });

    // Overlapping write path → CONFLICT.
    currentPlan = modelPlan([patchStep("a.txt", "s1")]);
    const overlap = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "overlap",
      idempotencyKey: "overlap",
    });
    await expect(omniTaskService.approveTask(overlap.id, USER_A)).rejects.toMatchObject({
      code: "CONFLICT",
    });

    // Read-only plan → no write-set → allowed alongside the occupant.
    currentPlan = modelPlan([{ id: "s1", tool: "workspace.list_files", args: {} }]);
    const reader = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "reader",
      idempotencyKey: "reader",
    });
    const done = await omniTaskService.approveTask(reader.id, USER_A);
    expect(done.status).toBe("REVIEW");

    // run_profile occupies the whole workspace → conflicts with occupant.
    currentPlan = modelPlan([
      { id: "s1", tool: "workspace.run_profile", args: { profile: "repo-test" } },
    ]);
    const validator = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "validator",
      idempotencyKey: "validator",
    });
    await expect(omniTaskService.approveTask(validator.id, USER_A)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("enforces the per-user concurrency budget (G4.4)", async () => {
    const ws = await makeWorkspace();
    mockGenerateObject.mockResolvedValue({
      object: modelPlan([{ id: "s1", tool: "workspace.list_files", args: {} }]),
    } as never);
    // Three RUNNING tasks exhaust the budget of 3.
    for (let i = 0; i < 3; i++) {
      const t = await omniTaskService.createTask({
        userId: USER_A,
        workspaceId: ws.id,
        goal: `busy ${i}`,
        idempotencyKey: `busy-${i}`,
      });
      await prismaMock.omniTask.update({ where: { id: t.id }, data: { status: "RUNNING" } });
    }
    const fourth = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "fourth",
      idempotencyKey: "fourth",
    });
    await expect(omniTaskService.approveTask(fourth.id, USER_A)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("blocks dependents until dependencies are accepted (G4.2)", async () => {
    const ws = await makeWorkspace();
    mockGenerateObject.mockResolvedValue({
      object: modelPlan([{ id: "s1", tool: "workspace.list_files", args: {} }]),
    } as never);

    const dep = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "dependency",
    });
    const blocked = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "dependent",
      dependsOnTaskIds: [dep.id],
    });
    expect(blocked.status).toBe("BLOCKED");
    await expect(omniTaskService.approveTask(blocked.id, USER_A)).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
    });

    // Accept the dependency → dependent unblocks to PLANNED (read-only plan).
    await omniTaskService.approveTask(dep.id, USER_A);
    await omniTaskService.acceptTask(dep.id, USER_A);
    const unblocked = await omniTaskService.getTask(blocked.id, USER_A);
    expect(unblocked.status).toBe("PLANNED");
    const done = await omniTaskService.approveTask(blocked.id, USER_A);
    expect(done.status).toBe("REVIEW");

    const events = await omniTaskService.listEvents(blocked.id, USER_A);
    expect(events.map((e) => e.type)).toEqual(
      expect.arrayContaining(["task.blocked", "task.unblocked"])
    );
  });

  it("fails a dependent when its dependency fails (G4.2)", async () => {
    const ws = await makeWorkspace();
    // Dependency plan fails at run_profile (provider off in tests).
    mockGenerateObject.mockResolvedValueOnce({
      object: modelPlan([
        { id: "s1", tool: "workspace.run_profile", args: { profile: "repo-test" } },
      ]),
    } as never);
    const failing = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "will fail",
    });
    mockGenerateObject.mockResolvedValue({
      object: modelPlan([{ id: "s1", tool: "workspace.list_files", args: {} }]),
    } as never);
    const dependent = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "depends on failure",
      dependsOnTaskIds: [failing.id],
    });
    expect(dependent.status).toBe("BLOCKED");

    const failed = await omniTaskService.approveTask(failing.id, USER_A);
    expect(failed.status).toBe("FAILED");

    const settled = await omniTaskService.getTask(dependent.id, USER_A);
    expect(settled.status).toBe("FAILED");
    expect(settled.error).toContain("dependency");
    const events = await omniTaskService.listEvents(dependent.id, USER_A);
    expect(events.map((e) => e.type)).toContain("task.dependency_failed");
  });

  it("binds plan steps to roster agents and persists a context bundle", async () => {
    const ws = await makeWorkspace();
    await omniWorkspaceService.writeFile(
      ws.id,
      USER_A,
      "server/lib/services/foo.ts",
      "export {};\n"
    );
    await prismaMock.worldModelProject.create({
      data: {
        id: "wp-1",
        repository: ws.repoFullName,
        name: "Living Intelligence World",
        owner: "FeexSystems",
        url: "https://example.com",
        metadata: { language: "TypeScript" },
      },
    });
    mockGenerateObject.mockResolvedValue({
      object: modelPlan([
        {
          id: "s1",
          tool: "workspace.read_file",
          args: { path: "server/lib/services/foo.ts" },
        },
        {
          id: "s2",
          tool: "workspace.apply_patch",
          args: {
            path: "server/lib/services/foo.ts",
            edits: [{ oldText: "export {};", newText: "export const x = 1;" }],
          },
        },
      ]),
    } as never);

    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "update foo.ts",
    });
    const detail = await omniTaskService.getTask(task.id, USER_A);
    const plan = detail.plan as OmniTaskPlan;

    // G3.2: every step carries a registered roster agent; roles are roster ids.
    expect(plan.steps.every((s) => typeof s.agentId === "string")).toBe(true);
    expect(plan.steps[0]!.agentId).toBe("B2"); // owns server/lib/services/
    expect(detail.assignedRole).toBe("B2");
    expect(detail.reviewerRole).toBeTruthy();
    expect(detail.reviewerRole).not.toBe("B2");

    // G3.3: context bundle has World Model facts + file excerpt + provenance.
    const bundle = detail.contextBundle as {
      worldModel: { name: string } | null;
      files: { path: string }[];
      sources: string[];
      workspace: { fileCount: number };
    };
    expect(bundle.worldModel?.name).toBe("Living Intelligence World");
    expect(bundle.files.map((f) => f.path)).toContain("server/lib/services/foo.ts");
    expect(bundle.sources).toContain("world-model-project");
    expect(bundle.workspace.fileCount).toBe(1);

    const events = await omniTaskService.listEvents(task.id, USER_A);
    expect(events.map((e) => e.type)).toContain("task.agents_bound");
  });
});

describe("omniTaskService project policy (G6.2)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockGenerateObject.mockResolvedValue(null);
    await prismaMock.omniWorkspaceEvent.deleteMany({});
    await prismaMock.omniPatchArtifact.deleteMany({});
    await prismaMock.omniTask.deleteMany({});
    await prismaMock.omniProjectPolicy.deleteMany({});
    await prismaMock.omniWorkspaceFile.deleteMany({});
    await prismaMock.omniWorkspace.deleteMany({});
    await prismaMock.worldModelProject.deleteMany({});
  });

  it("forces AWAITING_APPROVAL when the project policy requires it", async () => {
    const project = await prismaMock.worldModelProject.create({
      data: {
        id: "github:FeexSystems/FeexSystems-Living-Intelligence-World",
        repository: "FeexSystems/FeexSystems-Living-Intelligence-World",
        name: "LIW",
        owner: "FeexSystems",
        url: "https://github.com/FeexSystems/FeexSystems-Living-Intelligence-World",
      },
    });
    await prismaMock.omniProjectPolicy.create({
      data: {
        userId: USER_A,
        projectId: project.id,
        allowedRunProfiles: ["repo-read", "repo-test", "repo-build"],
        requireTaskApproval: true,
      },
    });
    const ws = await makeWorkspace(); // auto-links projectId by repository
    expect(ws.projectId).toBe(project.id);

    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "inspect the repo layout",
    });
    expect(task.status).toBe("AWAITING_APPROVAL");
    const events = await omniTaskService.listEvents(task.id, USER_A);
    const approvalEvent = events.find((e) => e.type === "approval.requested");
    expect((approvalEvent?.payload as { reason?: string })?.reason).toContain("project policy");
  });

  it("does not force approval for unbound workspaces or other users' policies", async () => {
    const project = await prismaMock.worldModelProject.create({
      data: {
        id: "github:other/repo",
        repository: "other/repo",
        name: "Other",
        owner: "other",
        url: "https://github.com/other/repo",
      },
    });
    await prismaMock.omniProjectPolicy.create({
      data: {
        userId: USER_B, // different owner — must not affect USER_A
        projectId: project.id,
        allowedRunProfiles: ["repo-read"],
        requireTaskApproval: true,
      },
    });
    const ws = await omniWorkspaceService.createWorkspace({
      userId: USER_A,
      repoFullName: "unbound/repo",
      baseSha: SHA,
    });
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "inspect the repo layout",
    });
    expect(task.status).toBe("PLANNED");
  });
});

describe("omniTaskService project policy roster/skills/env (G6.2)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockGenerateObject.mockResolvedValue(null);
    await prismaMock.omniWorkspaceEvent.deleteMany({});
    await prismaMock.omniPatchArtifact.deleteMany({});
    await prismaMock.omniTask.deleteMany({});
    await prismaMock.omniProjectPolicy.deleteMany({});
    await prismaMock.omniWorkspaceFile.deleteMany({});
    await prismaMock.omniWorkspace.deleteMany({});
    await prismaMock.worldModelProject.deleteMany({});
  });

  async function seedBoundWorkspace() {
    const project = await prismaMock.worldModelProject.create({
      data: {
        id: "github:FeexSystems/FeexSystems-Living-Intelligence-World",
        repository: "FeexSystems/FeexSystems-Living-Intelligence-World",
        name: "LIW",
        owner: "FeexSystems",
        url: "https://github.com/FeexSystems/FeexSystems-Living-Intelligence-World",
      },
    });
    const ws = await makeWorkspace();
    expect(ws.projectId).toBe(project.id);
    return { project, ws };
  }

  it("enforces the agentRoster allowlist and records overrides honestly", async () => {
    const { project, ws } = await seedBoundWorkspace();
    await omniProjectPolicyService.upsertPolicy(USER_A, project.id, {
      agentRoster: ["A2", "G1"],
      skills: ["ts-style", "evidence-first"],
      environmentTemplate: { name: "node22", secretRefs: ["GITHUB_TOKEN"] },
    });

    // Path owned by B2 per the registry — not in the allowlist.
    mockGenerateObject.mockResolvedValue({
      object: modelPlan([
        {
          id: "s1",
          tool: "workspace.write_file",
          args: { path: "server/lib/services/foo.ts", content: "x" },
        },
      ]),
    } as never);

    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "edit service",
    });
    const detail = await omniTaskService.getTask(task.id, USER_A);
    const plan = detail.plan as OmniTaskPlan;
    expect(plan.steps[0]!.agentId).toBe("A2"); // deterministic allowlist fallback
    expect(detail.assignedRole).toBe("A2");
    expect(detail.reviewerRole).toBe("G1"); // reviewer respects allowlist

    const events = await omniTaskService.listEvents(task.id, USER_A);
    const bound = events.find((e) => e.type === "task.agents_bound");
    const payload = bound?.payload as {
      policyAgentRoster?: string[];
      policyOverrides?: Record<string, { suggested: string; assigned: string }>;
    };
    expect(payload.policyAgentRoster).toEqual(["A2", "G1"]);
    expect(payload.policyOverrides?.s1).toEqual({ suggested: "B2", assigned: "A2" });

    // Skills + env template land in the persisted context bundle.
    const bundle = detail.contextBundle as {
      projectPolicy?: { skills: string[]; environmentTemplate?: { name?: string } | null };
      sources: string[];
    };
    expect(bundle.projectPolicy?.skills).toEqual(["ts-style", "evidence-first"]);
    expect(bundle.projectPolicy?.environmentTemplate?.name).toBe("node22");
    expect(bundle.sources).toContain("project-policy");
  });

  it("rejects invalid roster/skills/env-template policy values", async () => {
    const { project } = await seedBoundWorkspace();
    await expect(
      omniProjectPolicyService.upsertPolicy(USER_A, project.id, { agentRoster: ["ZZ9"] })
    ).rejects.toMatchObject({ code: "INVALID_POLICY" });
    await expect(
      omniProjectPolicyService.upsertPolicy(USER_A, project.id, { skills: ["bad skill!"] })
    ).rejects.toMatchObject({ code: "INVALID_POLICY" });
    await expect(
      omniProjectPolicyService.upsertPolicy(USER_A, project.id, {
        environmentTemplate: { secretRefs: ["lowercase-ref"] },
      })
    ).rejects.toMatchObject({ code: "INVALID_POLICY" });
    await expect(
      omniProjectPolicyService.upsertPolicy(USER_A, project.id, { agentRoster: [] })
    ).rejects.toMatchObject({ code: "INVALID_POLICY" });
  });
});

describe("omniTaskService.publishTask (G6.5)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockGenerateObject.mockResolvedValue(null);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await prismaMock.omniWorkspaceEvent.deleteMany({});
    await prismaMock.omniPatchArtifact.deleteMany({});
    await prismaMock.omniTask.deleteMany({});
    await prismaMock.omniProjectPolicy.deleteMany({});
    await prismaMock.omniWorkspaceFile.deleteMany({});
    await prismaMock.omniWorkspace.deleteMany({});
    await prismaMock.worldModelProject.deleteMany({});
  });

  async function acceptedTaskWithFile() {
    const ws = await makeWorkspace();
    mockGenerateObject.mockResolvedValue({
      object: modelPlan([
        {
          id: "s1",
          tool: "workspace.write_file",
          args: { path: "publish/me.txt", content: "publish me" },
        },
      ]),
    } as never);
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "write publishable file",
    });
    await omniTaskService.approveTask(task.id, USER_A);
    await omniTaskService.acceptTask(task.id, USER_A);
    return { ws, task };
  }

  function mockGitHub() {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? "GET"} ${url}`);
        const u = String(url);
        const json = (body: unknown, status = 200) =>
          Promise.resolve(
            new Response(JSON.stringify(body), {
              status,
              headers: { "content-type": "application/json" },
            })
          );
        if (u.endsWith("/repos/FeexSystems/FeexSystems-Living-Intelligence-World")) {
          return json({ default_branch: "main" });
        }
        if (u.includes("/git/commits/")) return json({ tree: { sha: "basetree" } });
        if (u.endsWith("/git/blobs")) return json({ sha: "blob1" });
        if (u.endsWith("/git/trees")) return json({ sha: "newtree" });
        if (u.endsWith("/git/commits")) return json({ sha: "newcommit" });
        if (u.endsWith("/git/refs")) return json({ ref: "refs/heads/x", sha: "newcommit" }, 201);
        if (u.endsWith("/pulls")) {
          return json({ number: 42, html_url: "https://github.com/o/r/pull/42" }, 201);
        }
        return json({ message: "unstubbed" }, 404);
      })
    );
    return calls;
  }

  it("rejects publish for non-accepted tasks and non-owners", async () => {
    const ws = await makeWorkspace();
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "not accepted yet",
    });
    await expect(omniTaskService.publishTask(task.id, USER_A)).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
    });
    await expect(omniTaskService.publishTask(task.id, USER_B)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("fails closed when GITHUB_TOKEN is not configured", async () => {
    vi.stubEnv("GITHUB_TOKEN", "");
    const { task } = await acceptedTaskWithFile();
    await expect(omniTaskService.publishTask(task.id, USER_A)).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE",
    });
  });

  it("creates a scoped branch + PR and is idempotent", async () => {
    vi.stubEnv("GITHUB_TOKEN", "test-token");
    const calls = mockGitHub();
    const { task } = await acceptedTaskWithFile();

    const published = await omniTaskService.publishTask(task.id, USER_A);
    const result = published.publishResult as {
      branch: string;
      prUrl: string;
      prNumber: number;
      fileCount: number;
    };
    expect(result.prUrl).toBe("https://github.com/o/r/pull/42");
    expect(result.prNumber).toBe(42);
    expect(result.fileCount).toBe(1);
    expect(result.branch).toMatch(/^omni\/task-/);

    // Git Data API sequence: repo → base commit → blob → tree → commit → ref → PR.
    expect(calls.some((c) => c.includes("/git/blobs"))).toBe(true);
    expect(calls.some((c) => c.endsWith("/pulls"))).toBe(true);

    const events = await omniTaskService.listEvents(task.id, USER_A);
    expect(events.map((e) => e.type)).toContain("task.published");

    // Second call returns the stored result without new API calls.
    const before = calls.length;
    const again = await omniTaskService.publishTask(task.id, USER_A);
    expect((again.publishResult as { prUrl: string }).prUrl).toBe(result.prUrl);
    expect(calls.length).toBe(before);
  });

  it("fails closed when workspace files drifted after acceptance", async () => {
    vi.stubEnv("GITHUB_TOKEN", "test-token");
    mockGitHub();
    const { ws, task } = await acceptedTaskWithFile();
    // Simulate post-acceptance drift on the touched file.
    await omniWorkspaceService.writeFile(ws.id, USER_A, "publish/me.txt", "tampered");
    await expect(omniTaskService.publishTask(task.id, USER_A)).rejects.toMatchObject({
      code: "PUBLISH_CONFLICT",
    });
  });
});
