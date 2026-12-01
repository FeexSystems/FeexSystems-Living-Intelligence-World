import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  collectSkillPackage,
  normalizePackagePath,
  stageSkillPackage,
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
    expect(() => validateImportRequest({ ...request, skillPath: "SKILL.md", licensePath: "LICENSE" })).toThrow(/named package directory/);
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
        { path: "skills/demo/SKILL.md", type: "blob", mode: "100644", sha: gitBlob(skill), size: skill.length },
        { path: "skills/demo/LICENSE", type: "blob", mode: "100644", sha: gitBlob(license), size: license.length },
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


  it("stages inert files atomically and refuses to overwrite an existing package", async () => {
    const stagingRoot = await mkdtemp(path.join(tmpdir(), "feex-skill-stage-"));
    const packageData = {
      request: { slug: "demo-skill" },
      files: [{ path: "SKILL.md", bytes: Buffer.from("---\\nname: demo\\n---\\n") }],
      provenance: { schemaVersion: 1, executionPolicy: { scriptsAutoExecuted: false } },
    };
    try {
      const destination = await stageSkillPackage(packageData, { stagingRoot });
      expect(await readFile(path.join(destination, "SKILL.md"), "utf8")).toContain("name: demo");
      expect(JSON.parse(await readFile(path.join(destination, "feex-skill-provenance.json"), "utf8")).schemaVersion).toBe(1);
      await expect(stageSkillPackage(packageData, { stagingRoot })).rejects.toThrow(/already exists/);
    } finally {
      await rm(stagingRoot, { recursive: true, force: true });
    }
  });

  it("rejects symlinks and submodules inside a package", async () => {
    const tree = {
      truncated: false,
      tree: [
        { path: "skills/demo", type: "tree", mode: "040000" },
        { path: "skills/demo/SKILL.md", type: "blob", mode: "100644", sha: "1".repeat(40), size: 12 },
        { path: "skills/demo/LICENSE", type: "blob", mode: "100644", sha: "2".repeat(40), size: 5 },
        { path: "skills/demo/link", type: "blob", mode: "120000", sha: "3".repeat(40), size: 4 },
      ],
    };
    const fetchImpl = async () => response(tree);
    await expect(collectSkillPackage(request, { fetchImpl })).rejects.toThrow(/symlink or submodule/);
  });
});
