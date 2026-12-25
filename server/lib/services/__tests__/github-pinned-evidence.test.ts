import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "../../../test/prisma-mock";
import {
  getArtifactContent,
  getProjectEvidence,
  computeGitBlobSha,
} from "../github-pinned.service";

/**
 * F01 regression tests — the Evidence Fabric must never present fabricated
 * content, hashes, counts, or a verified state when the underlying fetch or
 * records are unavailable.
 */

const PROJECT_ID = "github:FeexSystems/test-repo";
const REPO = "FeexSystems/test-repo";

function mockQueries(handler: (sql: string) => any[]) {
  (prismaMock as any).$queryRawUnsafe = vi.fn().mockImplementation((sql: string) =>
    Promise.resolve(handler(sql))
  );
}

function mockGitHubJson(payload: any) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => payload })
  );
}

function mockGitHubFailure() {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: false, status: 500, text: async () => "boom" })
  );
}

const artifactRow = {
  id: "art:1",
  projectId: PROJECT_ID,
  path: "README.md",
  sha: "",
  kind: "documentation",
  size: 12,
  metadata: {},
  repository: REPO,
  repoUrl: "https://github.com/FeexSystems/test-repo",
  projectName: "Test Repo",
  defaultBranch: "main",
};

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe("getArtifactContent — integrity honesty (F01)", () => {
  it("marks content unavailable and never claims verified when the GitHub fetch fails", async () => {
    mockQueries(() => [artifactRow]);
    mockGitHubFailure();

    const result = await getArtifactContent(PROJECT_ID, "README.md");

    expect(result.unavailable).toBe(true);
    expect(result.unavailableReason).toBe("live-fetch-failed");
    expect(result.verified).toBe(false);
    expect(result.content).toBe("");
    expect(result.actualSha).toBe("");
    // The recorded catalog SHA is still reported for reference.
    expect(result.expectedSha).toBe(artifactRow.sha);
  });

  it("marks content unavailable when GitHub omits the content field", async () => {
    mockQueries(() => [artifactRow]);
    mockGitHubJson({ sha: "abc", size: 999 }); // no `content`

    const result = await getArtifactContent(PROJECT_ID, "README.md");

    expect(result.unavailable).toBe(true);
    expect(result.unavailableReason).toBe("content-not-returned");
    expect(result.verified).toBe(false);
  });

  it("reports verified=true only when the recomputed git blob SHA matches the record", async () => {
    const body = Buffer.from("# hello\n", "utf8");
    const realSha = computeGitBlobSha(body);
    mockQueries(() => [{ ...artifactRow, sha: realSha }]);
    mockGitHubJson({ content: body.toString("base64"), encoding: "base64" });

    const result = await getArtifactContent(PROJECT_ID, "README.md");

    expect(result.unavailable).toBe(false);
    expect(result.verified).toBe(true);
    expect(result.actualSha).toBe(realSha);
    expect(result.content).toBe("# hello\n");
  });

  it("reports a real SHA mismatch distinctly from unavailable content", async () => {
    const body = Buffer.from("tampered\n", "utf8");
    mockQueries(() => [{ ...artifactRow, sha: "0".repeat(40) }]);
    mockGitHubJson({ content: body.toString("base64"), encoding: "base64" });

    const result = await getArtifactContent(PROJECT_ID, "README.md");

    expect(result.unavailable).toBe(false);
    expect(result.verified).toBe(false);
    expect(result.actualSha).toBe(computeGitBlobSha(body));
    expect(result.actualSha).not.toBe(result.expectedSha);
  });
});

describe("getProjectEvidence — no fabricated records (F01)", () => {
  it("flags synthesized catalog artifacts/evidence instead of passing them off as records", async () => {
    // DB reachable but empty for a known fallback-catalog project.
    mockQueries(() => []);

    const result = await getProjectEvidence(
      "github:FeexSystems/yurrheeler-med-advisor"
    );

    expect(result.catalogDegraded).toBe(true);
    expect(result.artifacts.length).toBeGreaterThan(0);
    for (const art of result.artifacts) {
      expect(art.metadata?.synthetic).toBe(true);
      expect(art.sha).toBe("");
      expect(art.metadata?.source).not.toBe("github");
    }
    for (const ev of result.evidence) {
      expect(ev.metadata?.synthetic).toBe(true);
    }
  });

  it("does not synthesize artifacts when real records exist", async () => {
    const realArtifact = {
      id: "art:real",
      projectId: PROJECT_ID,
      path: "src/index.ts",
      sha: "a".repeat(40),
      kind: "source",
      size: 10,
      metadata: { source: "github" },
      updatedAt: new Date().toISOString(),
    };
    const projectRow = {
      id: PROJECT_ID,
      repository: REPO,
      name: "Test Repo",
      url: "https://github.com/FeexSystems/test-repo",
      description: null,
      isPinned: true,
      metadata: {},
      lastObservedAt: new Date().toISOString(),
    };
    mockQueries((sql: string) => {
      if (sql.includes("world_model_artifacts")) return [realArtifact];
      if (sql.includes("world_model_projects WHERE id")) return [projectRow];
      return [];
    });

    const result = await getProjectEvidence(PROJECT_ID);

    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts[0].metadata?.synthetic).toBeUndefined();
    expect(result.artifacts[0].sha).toBe("a".repeat(40));
  });
});
