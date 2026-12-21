import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

/**
 * P2.7 — Req 28: DOM accessibility equivalence + CTA audit.
 *
 * Conversational-first spec (feex-sorl-conversational-first): Scene 01 no
 * longer exposes zone pills, INTERACT verbs, or hero CTAs in the DOM —
 * the 3D stage plus the ambient voice/chat dock IS the surface. These
 * tests now assert the inverse contract: zero navigation chrome, and every
 * remaining control (mic, text console) carries an accessible name.
 */

vi.mock("@/landing/components/humanoid/HumanoidStage", () => ({
  HumanoidStage: () => <div data-testid="humanoid-stage-stub" />,
}));

describe("lab surface DOM accessibility (P2.7)", () => {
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
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exposes NO zone-pill DOM controls — voice/chat is the only surface", async () => {
    const { HumanoidHeroScene } = await import(
      "@/landing/scenes/HumanoidHeroScene"
    );
    render(
      <MemoryRouter>
        <HumanoidHeroScene />
      </MemoryRouter>,
    );

    // The 3D stage is present (hotspots remain the embodied nav path)…
    expect(screen.getByTestId("humanoid-stage-stub")).toBeInTheDocument();

    // …and no LAB mode pill survives in the DOM. Zone travel happens via
    // voice/chat → matchZoneInteraction → embodied actor walk.
    expect(
      screen.queryAllByRole("button", { name: /^LAB /i }),
    ).toHaveLength(0);
    expect(
      screen.queryByRole("navigation", { name: /laborator/i }),
    ).not.toBeInTheDocument();
  });

  it("exposes every ambient dock control with an accessible name", async () => {
    const { HumanoidHeroScene } = await import(
      "@/landing/scenes/HumanoidHeroScene"
    );
    render(
      <MemoryRouter>
        <HumanoidHeroScene />
      </MemoryRouter>,
    );

    const dock = screen.getByTestId("sorl-conversation-dock");
    expect(dock).toHaveAttribute("data-ambient", "true");

    // Ambient surface: mic toggle + focus-revealed text console only.
    const mic = screen.getByLabelText(/microphone/i);
    expect(mic).toBeInTheDocument();
    expect(mic.className).toContain("focus-visible:outline");
    const openConsole = screen.getByLabelText(/open text console/i);
    expect(openConsole).toBeInTheDocument();

    // No INTERACT verb cluster, no mute chrome in ambient mode.
    for (const name of [/^GREET$/i, /^OBSERVE/i, /^EXPLAIN/i]) {
      expect(
        screen.queryAllByRole("button", { name }),
      ).toHaveLength(0);
    }
    expect(
      screen.queryByLabelText(/mute bushfeexer voice/i),
    ).not.toBeInTheDocument();

    // Status line is an sr-only aria-live region (kept honest, unpainted).
    expect(dock.querySelector('[role="status"]')).not.toBeNull();

    // Opening the console reveals the chat input + send with names.
    fireEvent.click(openConsole);
    expect(screen.getByLabelText("Message Bushfeexer")).toBeInTheDocument();
    expect(screen.getByLabelText("Send message")).toBeInTheDocument();
    expect(
      screen.getByRole("log", { name: /conversation with bushfeexer/i }),
    ).toBeInTheDocument();
  });

  it("hero carries no CTA links or dead buttons", async () => {
    const { HumanoidHeroScene } = await import(
      "@/landing/scenes/HumanoidHeroScene"
    );
    render(
      <MemoryRouter>
        <HumanoidHeroScene />
      </MemoryRouter>,
    );

    // ENTER FEEX WORLD / EXPLORE THE SYSTEMS were removed with the chrome
    // strip — navigation continues by scrolling the scrollytelling rail.
    expect(
      screen.queryByRole("link", { name: /ENTER FEEX WORLD/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /EXPLORE THE SYSTEMS/i }),
    ).not.toBeInTheDocument();
  });
});
