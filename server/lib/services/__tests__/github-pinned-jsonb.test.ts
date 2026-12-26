import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Regression: world_model_{artifacts,evidence,relationships}.metadata are
 * JSONB columns. The bulk inserts bind JSON.stringify() values through bare
 * $n placeholders, which Postgres types as text — the insert fails with
 * 42804 ("column metadata is of type jsonb but expression is of type text").
 * Every metadata placeholder must carry an explicit ::jsonb cast.
 */

const executeRawUnsafe = vi.fn().mockResolvedValue(0);
const queryRawUnsafe = vi.fn().mockResolvedValue([{ "?column?": 1 }]);

vi.mock("../../database.js", () => ({
  prisma: {
    $executeRawUnsafe: (...args: unknown[]) => executeRawUnsafe(...args),
    $queryRawUnsafe: (...args: unknown[]) => queryRawUnsafe(...args),
  },
}));

vi.mock("../cache.service.js", () => ({
  cacheService: { del: vi.fn().mockResolvedValue(undefined), get: vi.fn() },
  CacheService: {
    keys: {
      worldModelGraph: () => "k",
      worldModelProjects: () => "k",
      worldModelEvidenceSummary: () => "k",
    },
  },
}));

vi.mock("../../world-model/world-model-event-bus.js", () => ({
  emitWebhookSignal: vi.fn(),
  publishEvent: vi.fn(),
}));

import { syncRepository } from "../github-pinned.service.js";

const REPO = {
  id: 1,
  name: "demo-repo",
  full_name: "FeexSystems/demo-repo",
  html_url: "https://github.com/FeexSystems/demo-repo",
  default_branch: "main",
  description: "demo",
  language: "TypeScript",
  stargazers_count: 1,
  topics: [],
  pushed_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

function mockGitHubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/git/trees/")) {
        return new Response(
          JSON.stringify({
            tree: [
              { path: "README.md", type: "blob", sha: "aaa", size: 10 },
              { path: "package.json", type: "blob", sha: "bbb", size: 20 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/contents/")) {
        return new Response(
          JSON.stringify({ content: Buffer.from("# hi").toString("base64") }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    }),
  );
}

describe("syncRepository JSONB metadata casts", () => {
  beforeEach(() => {
    executeRawUnsafe.mockClear();
    queryRawUnsafe.mockClear();
    mockGitHubFetch();
  });

  it("casts every metadata placeholder to ::jsonb in bulk inserts", async () => {
    await syncRepository(REPO as never, undefined, []);

    const sqlCalls = executeRawUnsafe.mock.calls.map((c) => String(c[0]));
    const artifacts = sqlCalls.find((s) => s.includes("world_model_artifacts"));
    const evidence = sqlCalls.find((s) =>
      s.includes("world_model_evidence") && s.includes("VALUES ($"),
    );
    const relationships = sqlCalls.find((s) =>
      s.includes("world_model_relationships"),
    );

    expect(artifacts, "artifacts insert executed").toBeTruthy();
    expect(evidence, "evidence bulk insert executed").toBeTruthy();
    expect(relationships, "relationships insert executed").toBeTruthy();

    // One row → metadata is the last column → its placeholder is $7/$6/$5
    // for artifacts/evidence/relationships respectively; assert the cast.
    // (evidence gained an evidence_type column, so metadata moved $5 → $6.)
    expect(artifacts).toMatch(/\$7::jsonb/);
    expect(evidence).toMatch(/\$6::jsonb/);
    expect(relationships).toMatch(/\$5::jsonb/);

    // One ::jsonb cast per inserted row's metadata column.
    expect(artifacts!.match(/::jsonb/g)).toHaveLength(2); // README.md + package.json
    expect(evidence!.match(/::jsonb/g)).toHaveLength(2);
    expect(relationships!.match(/::jsonb/g)).toHaveLength(1); // TypeScript tech
  });
});
