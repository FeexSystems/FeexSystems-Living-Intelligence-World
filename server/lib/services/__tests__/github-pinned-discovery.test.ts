import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Regression: the pinned-repo discovery regex used to capture sub-path
 * links inside pinned items (e.g. href="/FeexSystems/foo/forks"), producing
 * fullName "FeexSystems/foo/forks". api.github.com/repos/.../forks is a
 * valid endpoint returning an ARRAY, so syncRepository received a repo
 * object with no full_name and the projects insert failed 23502 with id
 * "github:undefined".
 */

vi.mock("../../database.js", () => ({
  prisma: {
    $executeRawUnsafe: vi.fn().mockResolvedValue(0),
    $queryRawUnsafe: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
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

import { discoverPinnedRepositories } from "../github-pinned.service.js";

const PROFILE_HTML = `
<html><body>
<ol class="pinned-item-list">
  <li><a href="/FeexSystems/Real-Repo">Real Repo</a></li>
  <li>
    <a href="/FeexSystems/Other-Repo">Other Repo</a>
    <a href="/FeexSystems/Other-Repo/forks">12</a>
  </li>
  <li><a href="/FeexSystems/ThirdRepo">Third</a></li>
</ol>
</body></html>`;

describe("discoverPinnedRepositories", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("ignores sub-path links (forks, issues) inside pinned items", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(PROFILE_HTML, { status: 200 })),
    );

    const repos = await discoverPinnedRepositories();
    const names = repos.map((r) => r.name);

    expect(names).toContain("Real-Repo");
    expect(names).toContain("ThirdRepo");
    expect(names.some((n) => n.includes("/"))).toBe(false);
    expect(names).not.toContain("Other-Repo/forks");
    expect(names).toContain("Other-Repo");
  });
});
