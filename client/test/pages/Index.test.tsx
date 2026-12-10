import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Index from "@/pages/Index";

/**
 * The landing (`Index.tsx`) composes the cinematic scrollytelling scenes from
 * `client/landing/`. The scroll manager, ambient navigation and audio engine are
 * stubbed so assertions target the landing composition rather than jsdom-less
 * WebGL canvases or audio side effects.
 */
vi.mock("@/landing/components/ScrollytellingManager", () => ({
  ScrollytellingManager: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="scrollytelling-manager">{children}</div>
  ),
}));

// The floating command launcher was removed from the landing (SORL spec
// §14): the overlay now renders only the surface links, which are covered
// by the route matrix suite.
vi.mock("@/landing/components/NavigationOverlay", () => ({
  NavigationOverlay: () => <nav data-testid="navigation-overlay" />,
}));

vi.mock("@/landing/components/SoundscapeController", () => ({
  SoundscapeController: () => <div data-testid="soundscape-controller" />,
}));

vi.mock("@/landing/scenes/HeroScene", () => ({
  HeroScene: () => <section data-testid="scene-hero" />,
}));
vi.mock("@/landing/scenes/GalaxySequenceScene", () => ({
  GalaxySequenceScene: () => <section data-testid="scene-galaxy" />,
}));
// Section03CoreArchitecture occupies the `systems` slot (it supersedes
// CoreSystemsScene and declares the same scene id). Mocking CoreSystemsScene
// here would leave the real Section03 — which reads HoloKai context — mounted,
// so the `scene-systems` boundary would never appear.
vi.mock("@/landing/scenes/Section03CoreArchitecture", () => ({
  Section03CoreArchitecture: () => <section data-testid="scene-systems" />,
}));
vi.mock("@/landing/scenes/WorldsScene", () => ({
  WorldsScene: () => <section data-testid="scene-worlds" />,
}));
vi.mock("@/landing/scenes/MissionCapabilityScene", () => ({
  MissionCapabilityScene: () => <section data-testid="scene-missions" />,
}));
vi.mock("@/landing/scenes/ConvergenceScene", () => ({
  ConvergenceScene: () => <section data-testid="scene-convergence" />,
}));
vi.mock("@/landing/scenes/UILoopsScene", () => ({
  UILoopsScene: () => <section data-testid="scene-ui-loops" />,
}));
vi.mock("@/landing/scenes/SectionArchitectOrigin", () => ({
  SectionArchitectOrigin: () => <section data-testid="scene-architect" />,
}));
// P2 IA consolidation (Req 26): the fx-* scenes are retired — their content
// is re-homed into the consolidated Pipeline/FAQ sections rendered after the
// last scene. The scene files stay in the repo for rollback but are no
// longer mounted by the landing.

function renderLanding() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <Index />
    </MemoryRouter>
  );
}

describe("Landing Page (Index.tsx) Verification", () => {
  it("renders the scene boundaries in canonical authoring order", () => {
    renderLanding();

    const sceneOrder = [
      "scene-hero",
      "scene-galaxy",
      "scene-systems",
      "scene-worlds",
      "scene-missions",
      "scene-convergence",
      "scene-ui-loops",
      "scene-architect",
    ];

    const manager = screen.getByTestId("scrollytelling-manager");
    const rendered = Array.from(
      manager.querySelectorAll("[data-testid^='scene-']")
    ).map((node) => node.getAttribute("data-testid"));

    expect(rendered).toEqual(sceneOrder);
  });

  it("renders the consolidated pipeline and FAQ sections after the scenes", () => {
    renderLanding();

    // Req 26: retired fx-* content is re-homed, not discarded.
    expect(screen.getByTestId("landing-section-pipeline")).toBeInTheDocument();
    expect(screen.getByTestId("landing-section-faq")).toBeInTheDocument();
    expect(
      screen.queryByTestId("scene-fx-primitives"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("scene-fx-webgl"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("scene-fx-capabilities"),
    ).not.toBeInTheDocument();
  });

  it("mounts the ambient navigation and soundscape surfaces", () => {
    renderLanding();

    expect(screen.getByTestId("navigation-overlay")).toBeInTheDocument();
    expect(screen.getByTestId("soundscape-controller")).toBeInTheDocument();
  });

  it("does not mount a floating command launcher on the landing", () => {
    renderLanding();

    // SORL spec §14: the floating chatbot/command surface is removed from
    // this experience. Conversation now lives in the Scene 01 SORL dock.
    expect(screen.queryByTestId("command-launcher")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/type \/world/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Command" })).not.toBeInTheDocument();
  });
});
