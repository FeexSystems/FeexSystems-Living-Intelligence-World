import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

/**
 * P1.10 — stage-level half of the character-failure isolation contract.
 *
 * HumanoidErrorBoundary wraps only the R3F Canvas. A render-time failure
 * inside the canvas must degrade to the labeled HumanoidFallback and fire
 * onModelError — never propagate into the DOM overlay that HumanoidHeroScene
 * renders as a sibling.
 */

vi.mock("@react-three/fiber", () => ({
  Canvas: () => {
    throw new Error("WEBGL_CONTEXT_LOST");
  },
  useFrame: () => {},
  useThree: () => ({ gl: { info: { render: {} } }, invalidate: () => {} }),
}));

vi.mock("@react-three/drei", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@react-three/drei")>();
  const useGLTF = Object.assign(vi.fn(() => ({ scene: null })), {
    preload: vi.fn(),
  });
  return { ...actual, useGLTF };
});

import { HumanoidStage } from "./HumanoidStage";

describe("HumanoidStage error boundary", () => {
  it("degrades a canvas render failure to the labeled fallback", () => {
    const onModelError = vi.fn();
    render(
      <HumanoidStage
        state="idle"
        clip={null}
        visible={false}
        reducedMotion
        onModelError={onModelError}
      />
    );

    expect(screen.getByTestId("humanoid-fallback")).toBeInTheDocument();
    expect(screen.getByText(/LOCAL VISUAL SIMULATION/)).toBeInTheDocument();
    expect(onModelError).toHaveBeenCalled();
  });
});
