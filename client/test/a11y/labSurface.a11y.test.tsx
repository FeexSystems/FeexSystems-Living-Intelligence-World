import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { LAB_MODES } from "@/lib/lab/feex-lab-state";
import { LAB_ZONE_IDS } from "@/lib/lab/lab-zone-graph";
import { LAB_MODE_TO_NODE } from "@/lib/lab/feex-lab-state";

/**
 * P2.7 — Req 28: DOM accessibility equivalence + CTA audit.
 *
 * Every lab control must exist in the DOM with an accessible name and a
 * visible focus state; every 3D-clickable hotspot (one navigate beacon per
 * lab zone) must have an equivalent DOM control — the LAB_MODES pill nav.
 */

vi.mock("@/landing/components/humanoid/HumanoidStage", () => ({
  HumanoidStage: () => <div data-testid="humanoid-stage-stub" />,
}));

describe("lab surface DOM accessibility (P2.7)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exposes a DOM control for every LAB mode (3D hotspot equivalence)", async () => {
    const { HumanoidHeroScene } = await import(
      "@/landing/scenes/HumanoidHeroScene"
    );
    render(
      <MemoryRouter>
        <HumanoidHeroScene />
      </MemoryRouter>,
    );

    // 1:1 coverage — every registry mode renders a focusable button whose
    // accessible name contains the visible label (WCAG 2.5.3).
    for (const mode of LAB_MODES) {
      const button = screen.getByRole("button", {
        name: new RegExp(`LAB ${mode.label}\\b`),
      });
      expect(button).toBeEnabled();
      expect(button.className).toContain("focus-visible:outline");
    }

    // Every zone hotspot kind="navigate" maps to a zone-backed LAB mode —
    // no zone may lack a DOM navigation control.
    const zoneModes = LAB_MODES.filter((m) =>
      (LAB_ZONE_IDS as readonly string[]).includes(LAB_MODE_TO_NODE[m.id]),
    );
    expect(zoneModes.length).toBe(LAB_ZONE_IDS.length);
  });

  it("exposes every dock control with an accessible name", async () => {
    const { HumanoidHeroScene } = await import(
      "@/landing/scenes/HumanoidHeroScene"
    );
    render(
      <MemoryRouter>
        <HumanoidHeroScene />
      </MemoryRouter>,
    );

    const dock = screen.getByTestId("sorl-conversation-dock");
    expect(dock).toBeInTheDocument();

    // Conversation controls.
    expect(screen.getByLabelText("Message SORL")).toBeInTheDocument();
    expect(screen.getByLabelText("Send message")).toBeInTheDocument();
    expect(
      screen.getByLabelText(/microphone/i),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/mute sorl voice/i),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Stop SORL speech and movement"),
    ).toBeInTheDocument();

    // Absorbed INTERACT verbs (P2.6) — all three present as buttons.
    for (const name of [/GREET/, /OBSERVE/, /EXPLAIN/]) {
      expect(
        screen.getAllByRole("button", { name }).length,
      ).toBeGreaterThan(0);
    }

    // Status line is an aria-live region.
    expect(dock.querySelector('[role="status"]')).not.toBeNull();
    // Transcript log keeps its accessible name.
    expect(screen.getByRole("log", { name: /conversation with sorl/i })).toBeInTheDocument();
  });

  it("hero CTAs are anchors for navigation (no dead buttons)", async () => {
    const { HumanoidHeroScene } = await import(
      "@/landing/scenes/HumanoidHeroScene"
    );
    render(
      <MemoryRouter>
        <HumanoidHeroScene />
      </MemoryRouter>,
    );

    const world = screen.getByRole("link", { name: /ENTER FEEX WORLD/i });
    expect(world).toHaveAttribute("href", "/world");
    const systems = screen.getByRole("link", { name: /EXPLORE THE SYSTEMS/i });
    expect(systems).toHaveAttribute("href", "#systems");
  });
});
