/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from "vitest";

const retrieveWorldHybridMock = vi.hoisted(() => vi.fn());
const enrichNavigatorResultMock = vi.hoisted(() => vi.fn());

vi.mock("../hybrid-retrieval.service", () => ({
  retrieveWorldHybrid: retrieveWorldHybridMock,
}));
vi.mock("../navigator-enrichment.service", () => ({
  enrichNavigatorResult: enrichNavigatorResultMock,
}));

import { a2aMesh } from "../a2a-mesh.service";

describe("A2AMeshService.sendMessage", () => {
  beforeEach(() => {
    retrieveWorldHybridMock.mockReset();
    enrichNavigatorResultMock.mockReset();
    retrieveWorldHybridMock.mockResolvedValue({ projects: [], technologies: [], artifacts: [] });
    enrichNavigatorResultMock.mockImplementation(async (r: unknown) => r);
  });

  it("returns an error for unknown agents", async () => {
    const res = await a2aMesh.sendMessage({
      from: "user-1",
      to: "nonexistent-agent",
      type: "request",
      payload: {},
    });
    expect(res.type).toBe("error");
    expect(String(res.payload.error)).toContain("not found");
  });

  it("answers grounded-qna via the retrieval services, not a relative fetch", async () => {
    const res = await a2aMesh.sendMessage({
      from: "user-1",
      to: "navigator",
      type: "request",
      payload: { query: "feex ecosystem" },
    });
    expect(res.type).toBe("response");
    expect(retrieveWorldHybridMock).toHaveBeenCalledWith("feex ecosystem");
    expect(enrichNavigatorResultMock).toHaveBeenCalled();
    expect(res.payload.response).toBeDefined();
  });

  it("reports grounded-qna missing query as a payload error", async () => {
    const res = await a2aMesh.sendMessage({
      from: "user-1",
      to: "navigator",
      type: "request",
      payload: {},
    });
    expect(res.payload.error).toBe("payload.query is required");
    expect(retrieveWorldHybridMock).not.toHaveBeenCalled();
  });

  it("never presents an echoed command as executed work", async () => {
    const res = await a2aMesh.sendMessage({
      from: "user-1",
      to: "omni",
      type: "request",
      payload: { command: "rm -rf /" },
    });
    expect(res.type).toBe("response");
    expect(res.payload.execution.status).toBe("accepted");
    expect(res.payload.execution.executed).toBe(false);
  });
});
