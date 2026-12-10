import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { MemoryRouter } from "react-router-dom";

// Heavy visual dependencies are stubbed; this suite covers routing/deep-link
// behavior and the fetch contract, not rendering.
vi.mock("@/components/omni/Stage", () => ({
  Stage: ({ payload }: { payload: { intent?: string } | null }) => (
    <div data-testid="stage">{payload ? `intent:${payload.intent}` : "empty"}</div>
  ),
}));
vi.mock("@/components/omni/ReasoningTrace", () => ({
  ReasoningTrace: () => <div data-testid="trace" />,
}));
vi.mock("@/components/omni/OmniCommandBar", () => ({
  OmniCommandBar: () => <div data-testid="command-bar" />,
}));
vi.mock("@/landing/cinematic", () => ({
  FullWidthNav: () => <nav />,
  AppleDock: () => <div />,
  AmbientLivingBackground: () => <div />,
}));

import OmniCommandPage from "@/pages/OmniCommand";
import { useOmniStore } from "@/stores/omniStore";

const VALID_RESPONSE = {
  version: "1.0",
  requestId: "req-1",
  intent: "VISUALIZE_ARCHITECTURE",
  status: "success",
  confidence: 0.9,
  groundedEvidenceCount: 0,
  reasoning_trace: [],
  ui_directive: { component: "GraphVisualizer", props: { nodes: [], edges: [] } },
  context: {},
  suggestions: [],
  evidence_anchors: [],
};

describe("OmniCommandPage deep links", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useOmniStore.getState().reset();
  });

  it("runs /omni?q=... once and renders the streamed result", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (String(url).includes("/api/world-model/projects")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ success: true, data: { projects: [] } }),
        } as Response);
      }
      if (String(url).includes("/stream")) {
        // Force the JSON fallback path: stream endpoint unavailable.
        return Promise.resolve({ ok: false, body: null } as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({ success: true, data: VALID_RESPONSE }),
      } as Response);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/omni?q=show+architecture"]}>
        <OmniCommandPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("stage").textContent).toContain("VISUALIZE_ARCHITECTURE");
    });

    const jsonCall = fetchMock.mock.calls.find(([u]) =>
      String(u).includes("/api/world-model/omni-command") && !String(u).includes("/stream")
    );
    expect(jsonCall).toBeDefined();
    const body = JSON.parse((jsonCall![1] as RequestInit).body as string);
    expect(body.query).toBe("show architecture");
  });

  it("does not auto-run without a q param", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/omni"]}>
        <OmniCommandPage />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByTestId("stage")).toBeInTheDocument());
    // The workspace header may fetch project metadata, but no Omni command
    // may be submitted without a q param.
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes("/api/world-model/omni-command"))
    ).toBe(false);
    expect(screen.getByTestId("stage").textContent).toBe("empty");
  });
});
