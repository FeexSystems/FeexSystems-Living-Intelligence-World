import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import BillingPage from "@/pages/dashboard/billing";

vi.mock("@/components/DashboardLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="dashboard-layout">{children}</div>
  ),
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { email: "user@example.com" } }),
}));

vi.mock("@/lib/services/paystack-client", () => ({
  startPaystackCheckout: vi.fn(),
  verifyPaystackReference: vi.fn().mockResolvedValue({ success: false }),
}));

const apiGet = vi.fn();
const apiDelete = vi.fn();
vi.mock("@/lib/api-client", () => ({
  apiClient: {
    get: (...args: unknown[]) => apiGet(...args),
    delete: (...args: unknown[]) => apiDelete(...args),
    post: vi.fn(),
    put: vi.fn(),
  },
  handleApiError: (e: any) => e?.message || "Request failed",
}));

const PLANS = {
  data: {
    plans: [
      {
        id: "plan_free",
        name: "Free",
        description: "Getting started",
        price: 0,
        currency: "usd",
        interval: "month",
        intervalCount: 1,
        features: { aiRequestsPerMonth: 10, deploymentsPerMonth: 2, teamMembers: 1 },
      },
      {
        id: "plan_pro",
        name: "Pro",
        description: "For teams",
        price: 9900,
        currency: "usd",
        interval: "month",
        intervalCount: 1,
        features: {
          aiRequestsPerMonth: 500,
          deploymentsPerMonth: 50,
          securityScansPerMonth: 25,
          storageGB: 100,
          teamMembers: 25,
          support: "priority",
        },
      },
    ],
  },
};

const USAGE = {
  data: {
    limits: { aiRequestsPerMonth: 500, deploymentsPerMonth: 50, securityScansPerMonth: 25, storageGB: 100, teamMembers: 25 },
    usage: { aiRequestsCount: 42, deploymentCount: 3, securityScansCount: 1, storageUsed: 5_000_000_000 },
    period: "2026-12",
  },
};

function renderPage(subscription: unknown = null) {
  apiGet.mockImplementation(async (endpoint: string) => {
    if (endpoint === "/subscriptions/plans") return PLANS;
    if (endpoint === "/subscriptions/current") return { data: { subscription } };
    if (endpoint === "/subscriptions/usage") return USAGE;
    throw new Error(`unexpected endpoint ${endpoint}`);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <BillingPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function activateTab(name: string) {
  const tab = screen.getByRole("tab", { name });
  fireEvent.mouseDown(tab, { button: 0 });
  fireEvent.click(tab);
}

describe("BillingPage — no fabricated billing data (F08)", () => {
  beforeEach(() => {
    apiGet.mockReset();
    apiDelete.mockReset();
  });

  it("renders plan prices from the live catalog, never the old mock tiers", async () => {
    renderPage();
    activateTab("Plans");

    await waitFor(() => {
      expect(screen.getByText("Pro")).toBeInTheDocument();
    });

    // Catalog price is $99/mo — the removed mock claimed $49/mo.
    expect(screen.getAllByText("$99").length).toBeGreaterThan(0);
    expect(screen.queryByText("$49")).not.toBeInTheDocument();
    expect(screen.queryByText("$199")).not.toBeInTheDocument();
    expect(screen.queryByText("$39")).not.toBeInTheDocument();
    // Removed fabrications.
    expect(screen.queryByText(/123 Innovation Drive/)).not.toBeInTheDocument();
    expect(screen.queryByText(/INV-2026-001/)).not.toBeInTheDocument();
    expect(screen.queryByText(/•••• 4242/)).not.toBeInTheDocument();
    expect(screen.queryByText("Export Billing Data")).not.toBeInTheDocument();
    expect(screen.queryByText("SAVE 20%")).not.toBeInTheDocument();
  });

  it("shows honest unavailable states for invoices and payment methods", async () => {
    renderPage();
    activateTab("Invoices");

    await waitFor(() => {
      expect(screen.getByText("Invoice history is not available in-app")).toBeInTheDocument();
    });

    activateTab("Payment");
    await waitFor(() => {
      expect(screen.getByText("Card details are handled by Paystack")).toBeInTheDocument();
    });
  });

  it("shows real usage metrics and the free tier when no subscription exists", async () => {
    renderPage(null);

    await waitFor(() => {
      expect(screen.getByText("Free Tier")).toBeInTheDocument();
    });
    expect(screen.getByText("No active subscription")).toBeInTheDocument();
    expect(screen.getByText("2026-12")).toBeInTheDocument();
    // Real usage values from the API.
    expect(screen.getAllByText(/42/).length).toBeGreaterThan(0);
    activateTab("Plans");
    await waitFor(() => {
      expect(screen.getByText("Included free tier")).toBeInTheDocument();
    });
    expect(screen.queryByText("Cancel Subscription")).not.toBeInTheDocument();
  });

  it("renders the active subscription and wires cancel to the API", async () => {
    const subscription = {
      id: "sub_1",
      planId: "plan_pro",
      status: "ACTIVE",
      currentPeriodEnd: "2027-01-15T00:00:00.000Z",
      plan: PLANS.data.plans[1],
    };
    renderPage(subscription);

    await waitFor(() => {
      expect(screen.getByText("Pro Plan")).toBeInTheDocument();
    });
    expect(screen.getByText("ACTIVE")).toBeInTheDocument();

    const cancelButton = screen.getByText("Cancel Subscription");
    apiDelete.mockResolvedValue({ data: { subscription: { ...subscription, status: "CANCELED" } } });
    // window.confirm guard — approve it.
    vi.spyOn(window, "confirm").mockReturnValue(true);
    cancelButton.click();

    await waitFor(() => {
      expect(apiDelete).toHaveBeenCalledWith("/subscriptions/sub_1/cancel");
    });
  });
});
