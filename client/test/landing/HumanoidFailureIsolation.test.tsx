import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

/**
 * P1.10 — Req 38.5 / 10.1: character-failure isolation.
 *
 * When the humanoid character fails (GLB error or render error caught by
 * HumanoidErrorBoundary/HumanoidFallback), the lab shell must survive:
 * the ambient SORL conversation dock is a DOM overlay OUTSIDE the Canvas
 * in HumanoidHeroScene and must remain mounted. Conversational-first
 * spec: zone pills and INTERACT verbs no longer exist — voice/chat is
 * the only surface, and it is character-independent. This test simulates
 * the failure at the stage boundary and asserts the DOM surface is
 * untouched.
 */

// Simulate the character failure path: the stage reports a model error
// exactly as HumanoidStage does when its error boundary trips.
vi.mock("@/landing/components/humanoid/HumanoidStage", async () => {
  const { useEffect } = await import("react");
  return {
    HumanoidStage: (props: {
      onModelError?: (reason: string) => void;
      onModelLoaded?: () => void;
    }) => {
      useEffect(() => {
        props.onModelError?.("GLB_LOAD_FAILED");
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return <div data-testid="humanoid-stage-stub" />;
    },
  };
});

describe("character-failure isolation (P1.10)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() { }
        unobserve() { }
        disconnect() { }
        takeRecords() {
          return [];
        }
      }
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps lab shell, navigation, and conversation dock mounted on character failure", async () => {
    const { HumanoidHeroScene } = await import(
      "@/landing/scenes/HumanoidHeroScene"
    );
    render(
      <MemoryRouter>
        <HumanoidHeroScene />
      </MemoryRouter>
    );

    // The failure is surfaced honestly in the DOM overlay…
    expect(
      screen.getByText(/CHARACTER UNAVAILABLE — GLB_LOAD_FAILED/)
    ).toBeInTheDocument();

    // …and the ambient conversation surface survives: mic + text console
    // remain mounted but disabled while the model is down.
    const dock = screen.getByTestId("sorl-conversation-dock");
    expect(dock).toBeInTheDocument();
    expect(dock).toHaveAttribute("data-ambient", "true");
    expect(screen.getByLabelText(/microphone/i)).toBeDisabled();
    // The TYPE toggle itself stays enabled (it only reveals the console);
    // the input inside is what the `disabled` prop gates.
    expect(screen.getByLabelText(/open text console/i)).toBeEnabled();

    // No zone pills or INTERACT verbs exist to isolate (conversational-
    // first spec) — voice/chat is the whole DOM contract.
    expect(
      screen.queryAllByRole("button", { name: /^LAB /i }),
    ).toHaveLength(0);
  });
});
