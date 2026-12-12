/** @vitest-environment node */
/**
 * OMNI Agentic IDE — ecosystem regression matrix (spec gate G6.7).
 *
 * Cross-service scenarios that must hold simultaneously: canonical project
 * binding, task lifecycle, dependencies, policies, preview verification,
 * MCP governance and ownership isolation. Each case exercises the real
 * service layer against prismock; external providers are stubbed.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { OmniTaskPlan } from "../../../../shared/omni-tasks";
import { prismaMock } from "../../../test/prisma-mock";
import { omniWorkspaceService } from "../omni-workspace.service";
import { omniTaskService, TaskError } from "../omni-task.service";
import { omniProjectPolicyService } from "../omni-project-policy.service";
import { mcpToolRegistry } from "../mcp-tool-registry.service";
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
      isConfigured: () => false,
      submitValidation: vi.fn(),
    })),
  };
});

const mockGenerateObject = vi.mocked(aiGateway.generateObject);

const USER_A = "user-a";
const USER_B = "user-b";
const SHA = "c".repeat(40);
const REPO = "FeexSystems/FeexSystems-Living-Intelligence-World";

function modelPlan(steps: OmniTaskPlan["steps"]): OmniTaskPlan {
  return {
    version: 1,
    goal: "matrix goal",
    steps,
    acceptanceCriteria: ["done"],
    permissionRequests: [],
    source: "model",
  };
}

async function resetAll() {
  await prismaMock.omniWorkspaceEvent.deleteMany({});
  await prismaMock.omniPatchArtifact.deleteMany({});
  await prismaMock.omniTask.deleteMany({});
  await prismaMock.omniProjectPolicy.deleteMany({});
  await prismaMock.omniWorkspaceFile.deleteMany({});
  await prismaMock.omniWorkspace.deleteMany({});
  await prismaMock.worldModelProject.deleteMany({});
  await prismaMock.mCPPlugin.deleteMany({});
  await prismaMock.mCPConnector.deleteMany({});
}

async function seedProjectAndWorkspace(userId = USER_A) {
  const project = await prismaMock.worldModelProject.create({
    data: {
      id: `github:${REPO}`,
      repository: REPO,
      name: "Living Intelligence World",
      owner: "FeexSystems",
      url: `https://github.com/${REPO}`,
    },
  });
  const ws = await omniWorkspaceService.createWorkspace({
    userId,
    repoFullName: REPO,
    baseSha: SHA,
  });
  return { project, ws };
}

describe("omni regression matrix (G6.7)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockGenerateObject.mockResolvedValue(null);
    await resetAll();
  });

  it("M1: full edit lifecycle — project → workspace → task → patch → accept", async () => {
    const { ws } = await seedProjectAndWorkspace();
    expect(ws.projectId).toBe(`github:${REPO}`); // canonical auto-link

    mockGenerateObject.mockResolvedValue({
      object: modelPlan([
        {
          id: "s1",
          tool: "workspace.write_file",
          args: { path: "src/generated.txt", content: "hello matrix" },
          rationale: "create artifact",
        },
      ]),
    } as never);

    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "write a file",
    });
    expect(task.status).toBe("AWAITING_APPROVAL"); // privileged tool

    const running = await omniTaskService.approveTask(task.id, USER_A);
    expect(running.status).toBe("REVIEW");

    const file = await omniWorkspaceService.readFile(ws.id, USER_A, "src/generated.txt");
    expect(file.content).toBe("hello matrix");

    const patches = await prismaMock.omniPatchArtifact.findMany({ where: { taskId: task.id } });
    expect(patches).toHaveLength(1);
    expect(patches[0]!.diffText).toContain("hello matrix");

    const accepted = await omniTaskService.acceptTask(task.id, USER_A);
    expect(accepted.status).toBe("ACCEPTED");

    // Event log: monotonic per-workspace sequence, replayable.
    const events = await omniTaskService.listEvents(task.id, USER_A);
    const seqs = events.map((e) => e.sequence);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(events.map((e) => e.type)).toEqual(
      expect.arrayContaining(["task.created", "approval.granted", "task.started"])
    );
  });

  it("M2: dependency chain — blocked task unblocks only after dependency acceptance", async () => {
    const { ws } = await seedProjectAndWorkspace();

    const depA = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "inspect layout",
    });
    const depB = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "build on A",
      dependsOnTaskIds: [depA.id],
    });
    expect(depB.status).toBe("BLOCKED");

    // Cannot approve a blocked task.
    await expect(omniTaskService.approveTask(depB.id, USER_A)).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
    });

    // Finish A fully, then B unblocks to PLANNED (heuristic, non-privileged).
    await omniTaskService.approveTask(depA.id, USER_A);
    await omniTaskService.acceptTask(depA.id, USER_A);
    const unblocked = await omniTaskService.getTask(depB.id, USER_A);
    expect(unblocked.status).toBe("PLANNED");

    const events = await omniTaskService.listEvents(depB.id, USER_A);
    expect(events.map((e) => e.type)).toContain("task.unblocked");
  });

  it("M3: ownership isolation across workspace, task and policy surfaces", async () => {
    const { ws } = await seedProjectAndWorkspace(USER_A);
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "private goal",
    });

    await expect(omniWorkspaceService.getWorkspace(ws.id, USER_B)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(omniTaskService.getTask(task.id, USER_B)).rejects.toBeInstanceOf(TaskError);
    expect(await omniTaskService.listTasks(USER_B, ws.id)).toHaveLength(0);
    expect(await omniWorkspaceService.listWorkspaces(USER_B)).toHaveLength(0);
  });

  it("M4: project policy gates runs and forces task approval end-to-end", async () => {
    const { project, ws } = await seedProjectAndWorkspace();
    await omniProjectPolicyService.upsertPolicy(USER_A, project.id, {
      allowedRunProfiles: ["repo-read"],
      requireTaskApproval: true,
    });

    // Denied profile → PROFILE_DENIED before provider is even consulted.
    await expect(
      omniWorkspaceService.runValidation(ws.id, USER_A, "repo-build")
    ).rejects.toMatchObject({ code: "PROFILE_DENIED" });
    // Allowed profile passes policy, then fails honestly on unconfigured provider.
    await expect(
      omniWorkspaceService.runValidation(ws.id, USER_A, "repo-read")
    ).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });

    // Read-only heuristic plan still requires approval under policy.
    const task = await omniTaskService.createTask({
      userId: USER_A,
      workspaceId: ws.id,
      goal: "inspect only",
    });
    expect(task.status).toBe("AWAITING_APPROVAL");
  });

  it("M5: MCP catalog/runtime boundary holds under owner scoping", async () => {
    await mcpToolRegistry.registerPlugin(
      {
        name: "matrix-plugin",
        version: "1.0.0",
        author: "matrix",
        entryPoint: "https://example.com/plugin.js",
        capabilities: ["read"],
      },
      { userId: USER_A }
    );

    const catalogA = await mcpToolRegistry.catalog(USER_A);
    const catalogB = await mcpToolRegistry.catalog(USER_B);
    expect(catalogA.plugins.map((p) => p.name)).toContain("matrix-plugin");
    expect(catalogB.plugins.map((p) => p.name)).not.toContain("matrix-plugin");

    // Plugin-provided tools are catalog-only — invocation is rejected.
    const res = await mcpToolRegistry.invokeTool({
      toolName: "plugin_tool",
      pluginName: "matrix-plugin",
      userId: USER_A,
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain("catalog-only");
  });

  it("M6: idempotent task creation and event replay cursor", async () => {
    const { ws } = await seedProjectAndWorkspace();
    const input = {
      userId: USER_A,
      workspaceId: ws.id,
      goal: "idempotent goal",
      idempotencyKey: "matrix-idem-1",
    };
    const a = await omniTaskService.createTask(input);
    const b = await omniTaskService.createTask(input);
    expect(b.id).toBe(a.id);

    const all = await omniTaskService.listEvents(a.id, USER_A);
    const lastSeq = all[all.length - 1]!.sequence;
    const tail = await omniTaskService.listEvents(a.id, USER_A, lastSeq);
    expect(tail).toHaveLength(0);
  });

  it("M7: preview verification is declared, checked and honest", async () => {
    const { ws } = await seedProjectAndWorkspace();

    // No URL → cannot verify.
    await expect(omniWorkspaceService.verifyPreview(ws.id, USER_A)).rejects.toMatchObject({
      code: "INVALID_PREVIEW",
    });

    // SSRF guard rejects disallowed targets.
    await expect(
      omniWorkspaceService.setPreviewUrl(ws.id, USER_A, "https://127.0.0.1:8080")
    ).rejects.toMatchObject({ code: "INVALID_PREVIEW" });

    const updated = await omniWorkspaceService.setPreviewUrl(
      ws.id,
      USER_A,
      "https://preview.example.com"
    );
    expect(updated.previewUrl).toBe("https://preview.example.com/"); // URL-normalized
    expect(updated.previewLastCheck).toBeUndefined(); // unverified until checked
  });
});
