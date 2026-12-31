import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PricingSection } from "@/landing/sections/PricingSection";

function renderPricing() {
  return render(
    <MemoryRouter>
      <PricingSection />
    </MemoryRouter>,
  );
}

describe("PricingSection", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders canonical 4-tier fallback plans when API request fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("offline"));

    renderPricing();

    expect(screen.getByTestId("pricing-catalog-source")).toHaveTextContent(
      "CANONICAL CATALOG",
    );
    expect(screen.getByText("Free")).toBeInTheDocument();
    expect(screen.getByText("Starter")).toBeInTheDocument();
    expect(screen.getByText("Professional")).toBeInTheDocument();
    expect(screen.getByText("Enterprise")).toBeInTheDocument();

    expect(screen.getByText("$0")).toBeInTheDocument();
    expect(screen.getByText("$29")).toBeInTheDocument();
    expect(screen.getByText("$99")).toBeInTheDocument();
    expect(screen.getByText("$299")).toBeInTheDocument();
    expect(screen.getByText(/Unlimited AI requests/i)).toBeInTheDocument();

    const freeLink = screen.getByRole("link", { name: /start free/i });
    expect(freeLink).toHaveAttribute("href", "/register?plan=plan_free");
    const proLink = screen.getAllByRole("link", { name: /start 14-day trial/i })[1];
    expect(proLink).toHaveAttribute("href", "/register?plan=plan_professional");
  });

  it("hydrates from live GET /api/subscriptions/plans envelope", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            plans: [
              {
                id: "plan_live_alpha",
                name: "Live Alpha",
                description: "Live DB plan",
                price: 4900,
                currency: "usd",
                interval: "month",
                trialPeriodDays: 7,
                features: { aiRequestsPerMonth: 250, support: "email" },
                sortOrder: 1,
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    renderPricing();

    await waitFor(() => {
      expect(screen.getByTestId("pricing-catalog-source")).toHaveTextContent(
        "LIVE CATALOG",
      );
    });
    expect(screen.getByText("Live Alpha")).toBeInTheDocument();
    expect(screen.getByText("$49")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /start 7-day trial/i })).toHaveAttribute(
      "href",
      "/register?plan=plan_live_alpha",
    );
  });

  it("does not fabricate annual discounts and links existing users to Billing", () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("offline"));

    renderPricing();

    expect(screen.queryByText(/save \d+%/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/annual discount/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /manage subscription in billing/i }),
    ).toHaveAttribute("href", "/dashboard/billing");
  });
});
