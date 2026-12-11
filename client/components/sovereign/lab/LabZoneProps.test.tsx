import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LabPropErrorBoundary,
  LabPropUnavailable,
} from "./LabPropErrorBoundary";

/**
 * P1.1 — Req 10: a failing prop GLB must degrade to a labeled placeholder
 * while sibling props stay mounted, and the failure must be logged with the
 * asset path.
 */

function Bomb({ message = "GLB decode failed" }: { message?: string }) {
  throw new Error(message);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("LabPropErrorBoundary", () => {
  it("renders the PROP UNAVAILABLE placeholder when a child throws", () => {
    const { container } = render(
      <LabPropErrorBoundary assetPath="/models/feex-sorl/x.glb">
        <Bomb />
      </LabPropErrorBoundary>
    );

    // In-scene placeholder group is present (R3F elements render as
    // unknown DOM tags under jsdom).
    expect(
      container.querySelector('group[name="prop-unavailable"]')
    ).not.toBeNull();
  });

  it("logs the asset path and error via console.error", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <LabPropErrorBoundary assetPath="/models/feex-sorl/bad-prop.glb">
        <Bomb message="chunk corrupt" />
      </LabPropErrorBoundary>
    );

    const ours = spy.mock.calls.find((call) =>
      String(call[0]).includes("/models/feex-sorl/bad-prop.glb")
    );
    expect(ours).toBeDefined();
    expect(ours![1]).toBeInstanceOf(Error);
    expect((ours![1] as Error).message).toBe("chunk corrupt");
  });

  it("leaves sibling content outside the boundary mounted", () => {
    render(
      <div>
        <span>sibling-prop-a</span>
        <LabPropErrorBoundary assetPath="/models/feex-sorl/b.glb">
          <Bomb />
        </LabPropErrorBoundary>
        <span>sibling-prop-b</span>
      </div>
    );

    expect(screen.getByText("sibling-prop-a")).toBeInTheDocument();
    expect(screen.getByText("sibling-prop-b")).toBeInTheDocument();
  });

  it("renders children normally when nothing throws", () => {
    render(
      <LabPropErrorBoundary assetPath="/ok.glb">
        <span>healthy-prop</span>
      </LabPropErrorBoundary>
    );
    expect(screen.getByText("healthy-prop")).toBeInTheDocument();
  });
});

describe("LabPropUnavailable", () => {
  it("renders the wireframe placeholder group", () => {
    const { container } = render(<LabPropUnavailable />);
    expect(
      container.querySelector('group[name="prop-unavailable"]')
    ).not.toBeNull();
  });
});
