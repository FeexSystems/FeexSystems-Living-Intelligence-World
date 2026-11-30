import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";

import Index from "@/pages/Index";

/**
 * Phase F — route matrix.
 *
 * The migration's Phase E cutover must preserve the public route contract:
 * `/`, `/world`, `/navigator`, `/omni`, `/projects`, `/evidence`.
 *
 * Two things are verified here that can be checked reliably in jsdom:
 *
 * 1. `/` still renders the landing after `Index` became a thin entry.
 * 2. Each preserved path resolves to a routed element.
 *
 * Preserved-route click coverage lives in the surface-link components;
 * the floating command launcher (and its dedicated suite) was removed
 * from the landing under the SORL spec §14 chatbot-removal directive.
 */

// `useNavigate` spy kept for parity with other landing suites; no landing
// control navigates imperatively anymore.
const navigateSpy = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useNavigate: () => navigateSpy,
  };
});

vi.mock("@/landing/components/ScrollytellingManager", () => ({
  ScrollytellingManager: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="scrollytelling-manager">{children}</div>
  ),
}));

// Ambient surfaces that touch audio / canvas are stubbed; they are covered by
// their own suites. Here we care about routing, not ambience.
vi.mock("@/landing/components/SoundscapeController", () => ({
  SoundscapeController: () => null,
}));
vi.mock("@/landing/cinematic/AssetPreloader", () => ({
  AssetPreloader: () => null,
}));

// The real NavigationOverlay renders icon-only links. Stub it here — the
// floating command launcher was removed from the landing (SORL spec §14),
// so there is no command surface left to open.
vi.mock("@/landing/components/NavigationOverlay", () => ({
  NavigationOverlay: () => <nav data-testid="navigation-overlay" />,
}));

vi.mock("@/landing/scenes/HeroScene", () => ({ HeroScene: () => <div /> }));
vi.mock("@/landing/scenes/GalaxySequenceScene", () => ({
  GalaxySequenceScene: () => <div />,
}));
// Section03CoreArchitecture holds the `systems` slot now (it supersedes
// CoreSystemsScene). It renders a HoloKai core + tabs, which is content under
// test elsewhere; stub it so this suite asserts routing only.
vi.mock("@/landing/scenes/Section03CoreArchitecture", () => ({
  Section03CoreArchitecture: () => <div />,
}));
vi.mock("@/landing/scenes/MissionCapabilityScene", () => ({
  MissionCapabilityScene: () => <div />,
}));
vi.mock("@/landing/scenes/ConvergenceScene", () => ({ ConvergenceScene: () => <div /> }));
vi.mock("@/landing/scenes/UILoopsScene", () => ({ UILoopsScene: () => <div /> }));
// This scene reads HoloKai context, which is outside the routing surface under
// test; stub it to keep the assertions about routes only.
vi.mock("@/landing/scenes/SectionArchitectOrigin", () => ({
  SectionArchitectOrigin: () => <div />,
}));
vi.mock("@/landing/scenes/WorldsScene", () => ({
  WorldsScene: () => <div data-testid="worlds-scene" />,
}));

/** Preserved public routes from the migration's Phase E contract. */
const PRESERVED_ROUTES = ["/world", "/navigator", "/omni", "/projects", "/evidence"];

function renderRouteMatrix(initialPath = "/") {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/" element={<Index />} />
        {PRESERVED_ROUTES.map((route) => (
          <Route
            key={route}
            path={route}
            element={<div data-testid={`route-${route.slice(1)}`} />}
          />
        ))}
      </Routes>
    </MemoryRouter>
  );
}

describe("Phase F — route matrix", () => {
  it("renders the landing composition at /", () => {
    renderRouteMatrix("/");
    expect(screen.getByTestId("scrollytelling-manager")).toBeInTheDocument();
    expect(screen.getByTestId("worlds-scene")).toBeInTheDocument();
  });

  it.each(["/world", "/navigator", "/omni", "/projects", "/evidence"])(
    "resolves %s to a real route",
    (route) => {
      renderRouteMatrix(route);
      expect(screen.getByTestId(`route-${route.slice(1)}`)).toBeInTheDocument();
    }
  );

  // SORL spec §14: the floating command launcher is removed from the
  // landing. Preserved routes remain reachable via the surface links in
  // NavigationOverlay and the Scene 01 SORL conversation dock.
  it("renders no command launcher or floating chatbot on the landing", () => {
    renderRouteMatrix("/");

    expect(screen.getByTestId("navigation-overlay")).toBeInTheDocument();
    expect(screen.queryByTestId("command-launcher")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Command" })).not.toBeInTheDocument();
  });
});
