/** @vitest-environment node */
import { describe, it, expect, beforeEach } from "vitest";
import { prismaMock } from "../../../test/prisma-mock";
import {
  omniWorkspaceService,
  validateWorkspacePath,
  WorkspaceError,
  MAX_WORKSPACE_FILE_BYTES,
} from "../omni-workspace.service";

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
