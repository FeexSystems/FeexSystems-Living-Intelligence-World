import { createHash } from "node:crypto";
import {
  collectSkillPackage,
  normalizePackagePath,
  validateImportRequest,
  verifyGitBlob,
} from "../../../../scripts/lib/agent-skill-importer.mjs";

const commit = "a".repeat(40);
const request = {
  repository: "example/skills",
  commit,
  skillPath: "skills/demo/SKILL.md",
  licensePath: "skills/demo/LICENSE",
  licenseId: "MIT",
  slug: "demo-skill",
};

function gitBlob(bytes: Buffer) {
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

function response(body: unknown) {
  return { ok: true, status: 200, json: async () => body };
}

describe("Agent skill import policy", () => {
  it("accepts safe relative POSIX paths", () => {
    expect(normalizePackagePath("skills/demo/SKILL.md")).toBe("skills/demo/SKILL.md");
  });

  it.each(["../escape/SKILL.md", "/absolute/SKILL.md", "skills\\demo\\SKILL.md", "skills/.git/config"])(
    "rejects unsafe package path %s",
    (value) => expect(() => normalizePackagePath(value)).toThrow(),
  );

  it("requires a full commit SHA and a package-local license notice", () => {
    expect(() => validateImportRequest({ ...request, commit: "main" })).toThrow(/40-character/);
    expect(() => validateImportRequest({ ...request, licensePath: "LICENSE" })).toThrow(/inside the selected/);
  });

  it("verifies Git blob SHA-1 and records a SHA-256 content digest", () => {
    const bytes = Buffer.from("immutable skill content");
    expect(verifyGitBlob(bytes, gitBlob(bytes))).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(() => verifyGitBlob(bytes, "0".repeat(40))).toThrow(/integrity mismatch/);
  });

  it("collects only a pinned package, verifies its blobs, and marks it inert", async () => {
    const skill = Buffer.from("---\nname: demo-skill\ndescription: Test fixture\n---\n# Demo\n");
    const license = Buffer.from("MIT License\n");
    const blobs = new Map([
      [gitBlob(skill), skill],
      [gitBlob(license), license],
    ]);
    const tree = {
      truncated: false,
      tree: [
        { path: "skills/demo", type: "tree", mode: "040000" },
        { path: "skills/demo/SKILL.md", type: "blob", mode: "100644", sha: gitBlob(skill) },
        { path: "skills/demo/LICENSE", type: "blob", mode: "100644", sha: gitBlob(license) },
      ],
    };
    const fetchImpl = async (url: string) => {
      if (url.includes("/git/trees/")) return response(tree);
      const sha = url.split("/").pop() || "";
      const bytes = blobs.get(sha);
      if (!bytes) return { ok: false, status: 404, json: async () => ({}) };
      return response({ encoding: "base64", content: bytes.toString("base64") });
    };

    const result = await collectSkillPackage(request, { fetchImpl });
    expect(result.files.map((file: { path: string }) => file.path)).toEqual(["LICENSE", "SKILL.md"]);
    expect(result.provenance.source.commit).toBe(commit);
    expect(result.provenance.executionPolicy).toEqual({
      importedAsInertContent: true,
      scriptsAutoExecuted: false,
      pluginActivation: false,
      connectorPermissionsGranted: false,
    });
  });

  it("rejects symlinks and submodules inside a package", async () => {
    const tree = {
      truncated: false,
      tree: [
        { path: "skills/demo", type: "tree", mode: "040000" },
        { path: "skills/demo/SKILL.md", type: "blob", mode: "100644", sha: "1".repeat(40) },
        { path: "skills/demo/LICENSE", type: "blob", mode: "100644", sha: "2".repeat(40) },
        { path: "skills/demo/link", type: "blob", mode: "120000", sha: "3".repeat(40) },
      ],
    };
    const fetchImpl = async () => response(tree);
    await expect(collectSkillPackage(request, { fetchImpl })).rejects.toThrow(/symlink or submodule/);
  });
});
