/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { OmniWorkspace, ExecutionJob } from "@prisma/client";
import {
  getWorkspaceExecutionProvider,
  WORKSPACE_RUN_PROFILES,
} from "../omni-workspace-execution";
import { e2bJobService } from "../e2b-job.service";
import { e2bExecutionService } from "../e2b-execution.service";

vi.mock("../e2b-job.service", () => ({
  e2bJobService: { submitJob: vi.fn() },
  E2BJobError: class E2BJobError extends Error {},
}));

vi.mock("../e2b-execution.service", () => ({
  e2bExecutionService: { getConfigStatus: vi.fn() },
}));

const mockSubmitJob = vi.mocked(e2bJobService.submitJob);
const mockConfigStatus = vi.mocked(e2bExecutionService.getConfigStatus);

const WS = {
  id: "ws-1",
  userId: "user-a",
  repoFullName: "FeexSystems/FeexSystems-Living-Intelligence-World",
  baseSha: "a".repeat(40),
} as OmniWorkspace;

describe("e2b workspace execution provider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfigStatus.mockReturnValue({ configured: true, profiles: ["repo-test"] });
    mockSubmitJob.mockResolvedValue({ id: "job-9", status: "QUEUED" } as ExecutionJob);
  });

  it("exposes only approved workspace profiles", () => {
    expect(WORKSPACE_RUN_PROFILES).toEqual(["repo-read", "repo-test", "repo-build"]);
    expect(WORKSPACE_RUN_PROFILES).not.toContain("sandbox-smoke");
  });

  it("derives repo/ref server-side from the workspace record", async () => {
    const provider = getWorkspaceExecutionProvider();
    expect(provider.isConfigured()).toBe(true);
    const job = await provider.submitValidation({
      workspace: WS,
      userId: "user-a",
      profile: "repo-test",
      idempotencyKey: "k1",
    });
    expect(job.id).toBe("job-9");
    expect(mockSubmitJob).toHaveBeenCalledWith({
      userId: "user-a",
      profile: "repo-test",
      idempotencyKey: "k1",
      params: {
        repo: WS.repoFullName,
        ref: WS.baseSha,
        workspaceId: "ws-1",
      },
    });
  });

  it("reports unconfigured when E2B_API_KEY is absent", () => {
    mockConfigStatus.mockReturnValue({ configured: false, profiles: [] });
    expect(getWorkspaceExecutionProvider().isConfigured()).toBe(false);
  });
});
