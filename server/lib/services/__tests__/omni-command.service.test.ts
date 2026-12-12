/** @vitest-environment node */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { validateOmniResponse } from "../../../../shared/orchestration-schema";

const generateObjectMock = vi.hoisted(() => vi.fn());
const retrieveWorldHybridMock = vi.hoisted(() => vi.fn());
const getWorldModelGraphMock = vi.hoisted(() => vi.fn());
const generateGroundedAnswerMock = vi.hoisted(() => vi.fn());
const buildContextMock = vi.hoisted(() => vi.fn());
const recommendationsMock = vi.hoisted(() => vi.fn());

vi.mock("../ai-gateway.service", () => ({
  aiGateway: { generateObject: generateObjectMock },
}));
vi.mock("../hybrid-retrieval.service", () => ({
  retrieveWorldHybrid: retrieveWorldHybridMock,
}));
vi.mock("../github-pinned.service", () => ({
  getWorldModelGraph: getWorldModelGraphMock,
}));
vi.mock("../llm-grounded.service", () => ({
  generateGroundedAnswer: generateGroundedAnswerMock,
}));
vi.mock("../../marketing/marketing-navigator.service", () => ({
  marketingNavigator: {
    buildContext: buildContextMock,
    recommendations: recommendationsMock,
  },
}));

import { executeOmniCommand } from "../omni-command.service";

const NAVIGATOR_RESULT = {
  query: "q",
  explanation: "Grounded explanation",
  projects: [{ id: "p1", name: "Persona OS", repository: "FeexSystems/x", url: "https://example.com" }],
  technologies: [{ name: "TypeScript", projectCount: 3 }],
  artifacts: [{ id: "a1", path: "src/index.ts", sha: "abcdef1234567890", kind: "source" }],
  groundedEvidenceCount: 2,
  ranking: { mode: "hybrid", vectorHits: 1 },
};

beforeEach(() => {
  generateObjectMock.mockReset();
  retrieveWorldHybridMock.mockReset();
  getWorldModelGraphMock.mockReset();
  generateGroundedAnswerMock.mockReset();
  buildContextMock.mockReset();
  recommendationsMock.mockReset();

  retrieveWorldHybridMock.mockResolvedValue(NAVIGATOR_RESULT);
  getWorldModelGraphMock.mockResolvedValue({ nodes: [{ id: "n1", name: "Node" }], links: [] });
  generateGroundedAnswerMock.mockResolvedValue({
    text: "Grounded answer",
    provider: "test",
    usedFallback: true,
    suggestions: [],
  });
  buildContextMock.mockResolvedValue({ claims: [], contentAssets: [], campaigns: [] });
  recommendationsMock.mockResolvedValue([]);
});

describe("executeOmniCommand contract enforcement", () => {
  it("accepts a valid CommandCenterShell directive from the model", async () => {
    generateObjectMock.mockResolvedValue({
      object: { component: "CommandCenterShell", layoutHint: "full", confidence: 0.9 },
    });

    const res = await executeOmniCommand({ query: "show me an overview of the platform" });

    expect(res.ui_directive.component).toBe("CommandCenterShell");
    expect(validateOmniResponse(res).success).toBe(true);
  });

  it("rejects an out-of-contract component and falls back to the heuristic", async () => {
    generateObjectMock.mockResolvedValue({
      object: { component: "EvilComponent", layoutHint: "full", confidence: 0.99 },
    });

    const res = await executeOmniCommand({ query: "show evidence for Persona OS" });

    // preferEvidence heuristic selects EvidencePanel; the invalid model
    // directive must not reach the response.
    expect(res.ui_directive.component).toBe("EvidencePanel");
    expect(res.reasoning_trace.some((s) => s.message.includes("Rejected invalid component"))).toBe(true);
    expect(validateOmniResponse(res).success).toBe(true);
  });

  it("emits a real EvidencePanel directive for evidence queries", async () => {
    generateObjectMock.mockResolvedValue(null);

    const res = await executeOmniCommand({ query: "show evidence for Persona OS" });

    expect(res.ui_directive.component).toBe("EvidencePanel");
    const props = res.ui_directive.props as { evidence_anchors?: unknown[] };
    expect(Array.isArray(props.evidence_anchors)).toBe(true);
    expect(validateOmniResponse(res).success).toBe(true);
  });

  it("always returns a schema-valid response", async () => {
    generateObjectMock.mockResolvedValue({
      object: { component: "MetricsDashboard", layoutHint: "full", confidence: 0.8 },
    });

    const res = await executeOmniCommand({ query: "run a health check" });

    expect(res.ui_directive.component).toBe("MetricsDashboard");
    expect(validateOmniResponse(res).success).toBe(true);
    const props = res.ui_directive.props as { status?: string; data_points?: unknown[] };
    expect(props.status).toBe("LIVE");
    expect(Array.isArray(props.data_points)).toBe(true);
  });
});
