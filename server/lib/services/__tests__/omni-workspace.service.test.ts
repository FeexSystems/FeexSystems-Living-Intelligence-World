/** @vitest-environment node */
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { ExecutionJob } from "@prisma/client";
import { prismaMock } from "../../../test/prisma-mock";
import {
  omniWorkspaceService,
  validateWorkspacePath,
  WorkspaceError,
  MAX_WORKSPACE_FILE_BYTES,
} from "../omni-workspace.service";
import { getWorkspaceExecutionProvider } from "../omni-workspace-execution";

vi.mock("../omni-workspace-execution", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../omni-workspace-execution")>();
  return { ...actual, getWorkspaceExecutionProvider: vi.fn() };
});

const mockGetProvider = vi.mocked(getWorkspaceExecutionProvider);
const mockIsConfigured = vi.fn(() => true);
const mockSubmitValidation = vi.fn();

function installProvider() {
  mockGetProvider.mockReturnValue({
    id: "e2b",
    isConfigured: mockIsConfigured,
    submitValidation: mockSubmitValidation,
  });
}

const USER_A = "user-a";
const USER_B = "user-b";
const SHA = "a".repeat(40);

async function makeWorkspace(userId = USER_A) {
  return omniWorkspaceService.createWorkspace({
    userId,
    repoFullName: "FeexSystems/FeexSystems-Living-Intelligence-World",
    baseSha: SHA,
    branch: "main",
  });
}

describe("validateWorkspacePath", () => {
  it("accepts normal relative paths", () => {
    expect(validateWorkspacePath("src/index.ts")).toBe("src/index.ts");
    expect(validateWorkspacePath("a/b/c.json")).toBe("a/b/c.json");
  });

  it.each([
    "",
    "/etc/passwd",
    "../escape",
    "src/../../escape",
    "src//double",
    "src/./dot",
    "C:\\windows\\system32",
    "src/file\u0000name",
  ])("rejects unsafe path %j", (p) => {
    expect(() => validateWorkspacePath(p)).toThrow(WorkspaceError);
  });
});

describe("omniWorkspaceService", () => {
  beforeEach(async () => {
    await prismaMock.omniWorkspaceFile.deleteMany({});
    await prismaMock.omniWorkspace.deleteMany({});
  });

  it("creates a workspace with canonical fields", async () => {
    const ws = await makeWorkspace();
    expect(ws.repoFullName).toContain("FeexSystems/");
    expect(ws.baseSha).toBe(SHA);
    expect(ws.status).toBe("READY");
    expect(ws.provider).toBe("db-store");
  });

  it("rejects invalid repo names and SHAs", async () => {
    await expect(
      omniWorkspaceService.createWorkspace({ userId: USER_A, repoFullName: "not a repo" })
    ).rejects.toMatchObject({ code: "INVALID_REPO" });
    await expect(
      omniWorkspaceService.createWorkspace({ userId: USER_A, repoFullName: "a/b", baseSha: "xyz" })
    ).rejects.toMatchObject({ code: "INVALID_SHA" });
  });

  it("is idempotent on idempotencyKey", async () => {
    const input = {
      userId: USER_A,
      repoFullName: "FeexSystems/x",
      idempotencyKey: "key-1",
    };
    const a = await omniWorkspaceService.createWorkspace(input);
    const b = await omniWorkspaceService.createWorkspace(input);
    expect(b.id).toBe(a.id);
  });

  it("scopes lists and lookups to the owner", async () => {
    const ws = await makeWorkspace(USER_A);
    const mine = await omniWorkspaceService.listWorkspaces(USER_A);
    const theirs = await omniWorkspaceService.listWorkspaces(USER_B);
    expect(mine.map((w) => w.id)).toContain(ws.id);
    expect(theirs.map((w) => w.id)).not.toContain(ws.id);
    await expect(omniWorkspaceService.getWorkspace(ws.id, USER_B)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("writes and reads a file with content hash", async () => {
    const ws = await makeWorkspace();
    const written = await omniWorkspaceService.writeFile(ws.id, USER_A, "src/app.ts", "export {}\n");
    expect(written.sha256).toMatch(/^[0-9a-f]{64}$/);

    const file = await omniWorkspaceService.readFile(ws.id, USER_A, "src/app.ts");
    expect(file.content).toBe("export {}\n");
    expect(file.sha256).toBe(written.sha256);
  });

  it("rejects traversal paths on write and read", async () => {
    const ws = await makeWorkspace();
    await expect(
      omniWorkspaceService.writeFile(ws.id, USER_A, "../evil.ts", "x")
    ).rejects.toMatchObject({ code: "INVALID_PATH" });
    await expect(
      omniWorkspaceService.readFile(ws.id, USER_A, "a/../../b")
    ).rejects.toMatchObject({ code: "INVALID_PATH" });
  });

  it("enforces the file size ceiling", async () => {
    const ws = await makeWorkspace();
    const big = "x".repeat(MAX_WORKSPACE_FILE_BYTES + 1);
    await expect(
      omniWorkspaceService.writeFile(ws.id, USER_A, "big.bin", big)
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("honors expectedSha256 optimistic concurrency", async () => {
    const ws = await makeWorkspace();
    await omniWorkspaceService.writeFile(ws.id, USER_A, "f.txt", "v1");
    const { sha256 } = await omniWorkspaceService.readFile(ws.id, USER_A, "f.txt");
    await omniWorkspaceService.writeFile(ws.id, USER_A, "f.txt", "v2");
    await expect(
      omniWorkspaceService.writeFile(ws.id, USER_A, "f.txt", "v3", { expectedSha256: sha256 })
    ).rejects.toMatchObject({ code: "INVALID_PATH" });
  });

  it("builds a nested tree from flat paths", async () => {
    const ws = await makeWorkspace();
    await omniWorkspaceService.writeFile(ws.id, USER_A, "src/a.ts", "a");
    await omniWorkspaceService.writeFile(ws.id, USER_A, "src/deep/b.ts", "b");
    await omniWorkspaceService.writeFile(ws.id, USER_A, "README.md", "hi");

    const tree = (await omniWorkspaceService.tree(ws.id, USER_A)) as any[];
    const names = tree.map((n) => n.name).sort();
    expect(names).toEqual(["README.md", "src"]);
    const src = tree.find((n) => n.name === "src");
    expect(src.kind).toBe("dir");
    expect(src.children.map((c: any) => c.name).sort()).toEqual(["a.ts", "deep"]);
  });

  it("blocks writes to stopped workspaces", async () => {
    const ws = await makeWorkspace();
    await omniWorkspaceService.stopWorkspace(ws.id, USER_A);
    await expect(
      omniWorkspaceService.writeFile(ws.id, USER_A, "f.txt", "x")
    ).rejects.toMatchObject({ code: "TERMINAL_STATE" });
  });
});

describe("omniWorkspaceService.runValidation", () => {
  beforeEach(async () => {
    await prismaMock.omniWorkspaceFile.deleteMany({});
    await prismaMock.omniWorkspace.deleteMany({});
    mockIsConfigured.mockReset().mockReturnValue(true);
    mockSubmitValidation.mockReset().mockResolvedValue({
      id: "job-1",
      status: "QUEUED",
      profile: "repo-test",
    } as ExecutionJob);
    installProvider();
  });

  it("submits an approved profile bound to the workspace revision", async () => {
    const ws = await makeWorkspace();
    const result = await omniWorkspaceService.runValidation(ws.id, USER_A, "repo-test", "idem-1");
    expect(result).toEqual({ jobId: "job-1", status: "QUEUED", profile: "repo-test" });
    expect(mockSubmitValidation).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: USER_A,
        profile: "repo-test",
        idempotencyKey: "idem-1",
        workspace: expect.objectContaining({ id: ws.id, repoFullName: ws.repoFullName }),
      })
    );
  });

  it("rejects non-owners without leaking existence", async () => {
    const ws = await makeWorkspace(USER_A);
    await expect(
      omniWorkspaceService.runValidation(ws.id, USER_B, "repo-read")
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mockSubmitValidation).not.toHaveBeenCalled();
  });

  it("rejects stopped workspaces", async () => {
    const ws = await makeWorkspace();
    await omniWorkspaceService.stopWorkspace(ws.id, USER_A);
    await expect(
      omniWorkspaceService.runValidation(ws.id, USER_A, "repo-read")
    ).rejects.toMatchObject({ code: "TERMINAL_STATE" });
  });

  it("rejects workspaces without a pinned base revision", async () => {
    const ws = await omniWorkspaceService.createWorkspace({
      userId: USER_A,
      repoFullName: "FeexSystems/x",
    });
    await expect(
      omniWorkspaceService.runValidation(ws.id, USER_A, "repo-read")
    ).rejects.toMatchObject({ code: "UNPINNED_REVISION" });
  });

  it("fails closed when the execution provider is not configured", async () => {
    mockIsConfigured.mockReturnValue(false);
    const ws = await makeWorkspace();
    await expect(
      omniWorkspaceService.runValidation(ws.id, USER_A, "repo-read")
    ).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    expect(mockSubmitValidation).not.toHaveBeenCalled();
  });

  it("rejects profiles outside the workspace allowlist", async () => {
    const ws = await makeWorkspace();
    await expect(
      omniWorkspaceService.runValidation(ws.id, USER_A, "sandbox-smoke" as never)
    ).rejects.toMatchObject({ code: "INVALID_MODE" });
  });

  it("propagates provider submission failures without auditing success", async () => {
    mockSubmitValidation.mockRejectedValue(new Error("concurrency limit"));
    const ws = await makeWorkspace();
    await expect(
      omniWorkspaceService.runValidation(ws.id, USER_A, "repo-read")
    ).rejects.toThrow("concurrency limit");
  });

  it("enforces the per-user daily run budget", async () => {
    const ws = await makeWorkspace();
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    for (let i = 0; i < 50; i++) {
      await prismaMock.executionJob.create({
        data: {
          userId: USER_A,
          profile: "repo-read",
          params: { workspaceId: ws.id },
          status: "SUCCEEDED",
          createdAt: dayStart,
        },
      });
    }
    await expect(
      omniWorkspaceService.runValidation(ws.id, USER_A, "repo-read")
    ).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
    expect(mockSubmitValidation).not.toHaveBeenCalled();
  });
});

describe("omniWorkspaceService.applyFilePatch", () => {
  beforeEach(async () => {
    await prismaMock.omniWorkspaceFile.deleteMany({});
    await prismaMock.omniWorkspace.deleteMany({});
  });

  it("applies unique-context edits and preserves mode", async () => {
    const ws = await makeWorkspace();
    await omniWorkspaceService.writeFile(ws.id, USER_A, "src/app.ts", "const a = 1;\nconst b = 2;\n");
    const result = await omniWorkspaceService.applyFilePatch(ws.id, USER_A, "src/app.ts", [
      { oldText: "const a = 1;", newText: "const a = 42;" },
      { oldText: "const b = 2;", newText: "const b = a + 1;" },
    ]);
    expect(result.editsApplied).toBe(2);
    const file = await omniWorkspaceService.readFile(ws.id, USER_A, "src/app.ts");
    expect(file.content).toBe("const a = 42;\nconst b = a + 1;\n");
    expect(file.mode).toBe("100644");
    expect(file.sha256).toBe(result.sha256);
  });

  it("rejects ambiguous or missing context", async () => {
    const ws = await makeWorkspace();
    await omniWorkspaceService.writeFile(ws.id, USER_A, "f.txt", "x\nx\ny");
    await expect(
      omniWorkspaceService.applyFilePatch(ws.id, USER_A, "f.txt", [
        { oldText: "x", newText: "z" },
      ])
    ).rejects.toMatchObject({ code: "INVALID_PATH" });
    await expect(
      omniWorkspaceService.applyFilePatch(ws.id, USER_A, "f.txt", [
        { oldText: "not present", newText: "z" },
      ])
    ).rejects.toMatchObject({ code: "INVALID_PATH" });
  });

  it("honors expectedSha256 and bounds edit count", async () => {
    const ws = await makeWorkspace();
    await omniWorkspaceService.writeFile(ws.id, USER_A, "f.txt", "hello");
    const { sha256 } = await omniWorkspaceService.readFile(ws.id, USER_A, "f.txt");
    await omniWorkspaceService.writeFile(ws.id, USER_A, "f.txt", "hello world");
    await expect(
      omniWorkspaceService.applyFilePatch(
        ws.id,
        USER_A,
        "f.txt",
        [{ oldText: "world", newText: "there" }],
        { expectedSha256: sha256 }
      )
    ).rejects.toMatchObject({ code: "INVALID_PATH" });

    const tooMany = Array.from({ length: 21 }, () => ({ oldText: "a", newText: "b" }));
    await expect(
      omniWorkspaceService.applyFilePatch(ws.id, USER_A, "f.txt", tooMany)
    ).rejects.toMatchObject({ code: "INVALID_PATH" });
  });

  it("rejects patches against missing files and stopped workspaces", async () => {
    const ws = await makeWorkspace();
    await expect(
      omniWorkspaceService.applyFilePatch(ws.id, USER_A, "missing.txt", [
        { oldText: "a", newText: "b" },
      ])
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await omniWorkspaceService.stopWorkspace(ws.id, USER_A);
    await expect(
      omniWorkspaceService.applyFilePatch(ws.id, USER_A, "missing.txt", [
        { oldText: "a", newText: "b" },
      ])
    ).rejects.toMatchObject({ code: "TERMINAL_STATE" });
  });
});

describe("omniWorkspaceService project binding (G6.1/G6.2)", () => {
  const REPO = "FeexSystems/FeexSystems-Living-Intelligence-World";

  async function makeProject(repository = REPO) {
    return prismaMock.worldModelProject.create({
      data: {
        id: `github:${repository}`,
        repository,
        name: "LIW",
        owner: "FeexSystems",
        url: `https://github.com/${repository}`,
      },
    });
  }

  it("rejects a projectId that is not a canonical World Model project", async () => {
    await expect(
      omniWorkspaceService.createWorkspace({
        userId: USER_A,
        repoFullName: REPO,
        projectId: "nonexistent-project",
      })
    ).rejects.toMatchObject({ code: "INVALID_PROJECT" });
  });

  it("rejects repoFullName that does not match the canonical project", async () => {
    const project = await makeProject();
    await expect(
      omniWorkspaceService.createWorkspace({
        userId: USER_A,
        repoFullName: "someone/else",
        projectId: project.id,
      })
    ).rejects.toMatchObject({ code: "INVALID_PROJECT" });
  });

  it("auto-links the canonical project by repository when projectId is omitted", async () => {
    const project = await makeProject();
    const ws = await omniWorkspaceService.createWorkspace({
      userId: USER_A,
      repoFullName: REPO,
      baseSha: SHA,
    });
    expect(ws.projectId).toBe(project.id);
  });

  it("leaves projectId unset when no canonical project exists", async () => {
    const ws = await omniWorkspaceService.createWorkspace({
      userId: USER_A,
      repoFullName: "unknown/repo",
      baseSha: SHA,
    });
    expect(ws.projectId).toBeNull();
  });

  it("denies a run profile blocked by the project policy", async () => {
    installProvider();
    const project = await makeProject();
    await prismaMock.omniProjectPolicy.create({
      data: {
        userId: USER_A,
        projectId: project.id,
        allowedRunProfiles: ["repo-read"],
        requireTaskApproval: false,
      },
    });
    const ws = await omniWorkspaceService.createWorkspace({
      userId: USER_A,
      repoFullName: REPO,
      baseSha: SHA,
    });
    expect(ws.projectId).toBe(project.id);
    await expect(
      omniWorkspaceService.runValidation(ws.id, USER_A, "repo-build")
    ).rejects.toMatchObject({ code: "PROFILE_DENIED" });
    const ok = await omniWorkspaceService.runValidation(ws.id, USER_A, "repo-read");
    expect(ok.jobId).toBe("job-1");
    expect(mockSubmitValidation).toHaveBeenLastCalledWith(
      expect.objectContaining({ profile: "repo-read" })
    );
  });
});

describe("omniWorkspaceService preview (G6.4)", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects non-https and disallowed hosts, accepts https", async () => {
    const ws = await makeWorkspace();
    await expect(
      omniWorkspaceService.setPreviewUrl(ws.id, USER_A, "http://example.com")
    ).rejects.toMatchObject({ code: "INVALID_PREVIEW" });
    await expect(
      omniWorkspaceService.setPreviewUrl(ws.id, USER_A, "https://localhost:3000")
    ).rejects.toMatchObject({ code: "INVALID_PREVIEW" });
    await expect(
      omniWorkspaceService.setPreviewUrl(ws.id, USER_A, "https://169.254.169.254/latest")
    ).rejects.toMatchObject({ code: "INVALID_PREVIEW" });
    const updated = await omniWorkspaceService.setPreviewUrl(
      ws.id,
      USER_A,
      "https://preview.example.com/app"
    );
    expect(updated.previewUrl).toBe("https://preview.example.com/app");
    expect(updated.previewLastCheck).toBeUndefined();
  });

  it("verifies reachability and persists an honest result", async () => {
    const ws = await omniWorkspaceService.setPreviewUrl(
      (await makeWorkspace()).id,
      USER_A,
      "https://preview.example.com"
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("ok", { status: 200 })
      )
    );
    const result = await omniWorkspaceService.verifyPreview(ws.id, USER_A);
    expect(result.lastCheck).toMatchObject({ ok: true, httpStatus: 200 });
    expect(typeof result.lastCheck.latencyMs).toBe("number");
    const again = await omniWorkspaceService.getWorkspace(ws.id, USER_A);
    expect(again.previewLastCheck).toMatchObject({ ok: true, httpStatus: 200 });
  });

  it("records failures honestly instead of claiming healthy", async () => {
    const ws = await omniWorkspaceService.setPreviewUrl(
      (await makeWorkspace()).id,
      USER_A,
      "https://preview.example.com"
    );
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
    const result = await omniWorkspaceService.verifyPreview(ws.id, USER_A);
    expect(result.lastCheck.ok).toBe(false);
    expect(result.lastCheck.error).toContain("ECONNREFUSED");
  });

  it("rejects verification when no preview URL is configured", async () => {
    const ws = await makeWorkspace();
    await expect(
      omniWorkspaceService.verifyPreview(ws.id, USER_A)
    ).rejects.toMatchObject({ code: "INVALID_PREVIEW" });
  });
});
