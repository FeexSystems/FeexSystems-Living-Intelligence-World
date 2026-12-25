import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SecurityPage from "@/pages/dashboard/security";

// DashboardLayout and the heavy tab components are irrelevant to the
// Overview tab's honesty guarantees — stub them.
vi.mock("@/components/DashboardLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="dashboard-layout">{children}</div>
  ),
}));

vi.mock("@/components/security/ScanInitiationForm", () => ({
  ScanInitiationForm: () => null,
}));
vi.mock("@/components/security/VulnerabilityDashboard", () => ({
  VulnerabilityDashboard: () => <div data-testid="vuln-dash" />,
}));
vi.mock("@/components/security/ScanHistory", () => ({
  ScanHistory: () => <div data-testid="scan-history" />,
}));
vi.mock("@/components/security/ComplianceReporting", () => ({
  ComplianceReporting: () => <div data-testid="compliance" />,
}));
vi.mock("@/components/security/SecurityAnalytics", () => ({
  SecurityAnalytics: () => <div data-testid="analytics" />,
}));
vi.mock("@/components/security/RemediationTracking", () => ({
  RemediationTracking: () => <div data-testid="remediation" />,
}));

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SecurityPage />
    </QueryClientProvider>
  );
}

const EMPTY_DASHBOARD = {
  success: true,
  data: {
    summary: {
      totalVulnerabilities: 0,
      criticalCount: 0,
      highCount: 0,
      mediumCount: 0,
      lowCount: 0,
      infoCount: 0,
      newThisWeek: 0,
      trendPercentage: 0,
    },
    severityDistribution: [],
    recentVulnerabilities: [],
    topAffectedComponents: [],
  },
};

describe("SecurityPage Overview — no fabricated values (F02)", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/api/security/dashboard")) {
        return { ok: true, json: async () => EMPTY_DASHBOARD };
      }
      return { ok: true, json: async () => ({ success: true, data: { nodes: [], links: [] } }) };
    });
  });

  it("never renders hardcoded scores, compliance claims, or fake findings", async () => {
    renderPage();

    // Wait for the dashboard query to resolve.
    await waitFor(() => {
      expect(screen.getByText("Open Vulnerabilities (30d)")).toBeInTheDocument();
    });

    expect(screen.queryByText(/96 \/ 100/)).not.toBeInTheDocument();
    expect(screen.queryByText(/100% PASS/)).not.toBeInTheDocument();
    expect(screen.queryByText(/HIPAA & SOC-2/)).not.toBeInTheDocument();
    expect(screen.queryByText(/SQL Injection in login endpoint/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Zero critical unpatched CVEs/)).not.toBeInTheDocument();
    expect(screen.getByText("NO DATA")).toBeInTheDocument();
  });

  it("shows an explicit unavailable state when the dashboard endpoint fails", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/api/security/dashboard")) {
        return { ok: false, status: 500, json: async () => ({ success: false }) };
      }
      return { ok: true, json: async () => ({ success: true, data: { nodes: [], links: [] } }) };
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/Security scan data is unavailable/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/96 \/ 100/)).not.toBeInTheDocument();
  });
});
