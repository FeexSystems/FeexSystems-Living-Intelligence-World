import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { HeroScene } from "@/landing/scenes/HeroScene";

describe("HeroScene (Scene 2)", () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  });

  it("renders identity hero without the OpenJarvis adoption preview overlay", () => {
    render(
      <MemoryRouter>
        <HeroScene />
      </MemoryRouter>,
    );

    expect(
      screen.getByText(/EXPLORE THE PLANETARY INTELLIGENCE\./i),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("openjarvis-adoption-panel")).toBeNull();
    expect(screen.queryByText(/openjarvis/i)).toBeNull();
  });
});
