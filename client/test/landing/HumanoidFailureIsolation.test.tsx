import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

/**
 * P1.10 — Req 38.5 / 10.1: character-failure isolation.
 *
 * When the humanoid character fails (GLB error or render error caught by
 * HumanoidErrorBoundary/HumanoidFallback), the lab shell must survive:
 * zone navigation, the inspector, and the SORL conversation dock are DOM
 * overlays OUTSIDE the Canvas in HumanoidHeroScene and must remain
 * mounted. This test simulates the failure at the stage boundary and
 * asserts the DOM surface is untouched.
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
    expect(screen.getByText("LOAD FAILED")).toBeInTheDocument();

    // …but the lab shell survives: zone navigation stays available.
    const zoneNav = screen.getByRole("navigation", {
      name: "Laboratory zones",
    });
    expect(zoneNav).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /^LAB COMMAND — Sovereign Command Centre$/,
      })
    ).toBeEnabled();

    // INTERACT prompts remain mounted inside the dock (disabled while the
    // model is down — they are character-coupled by design, but they must
    // not unmount). P2.6: verbs moved from the scene overlay into the dock.
    expect(screen.getByRole("button", { name: "GREET" })).toBeInTheDocument();

    // The conversation dock stays mounted — the Navigator is a DOM surface
    // independent of the 3D character.
    expect(screen.getByTestId("sorl-conversation-dock")).toBeInTheDocument();
  });
});
