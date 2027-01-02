import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TeamsPage from "@/pages/dashboard/teams";

vi.mock("@/components/DashboardLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="dashboard-layout">{children}</div>
  ),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuthContext: () => ({ isAuthenticated: true, user: { id: "u1", role: "ADMIN" } }),
}));

vi.mock("@/hooks/useTeamWebSocket", () => ({
  useTeamWebSocket: () => ({ activeUsers: new Set<string>() }),
}));

vi.mock("@/hooks/use-toast", () => ({
  toast: vi.fn(),
}));

const getTeams = vi.fn();
const getTeamActivity = vi.fn();
const createTeam = vi.fn();
const inviteMember = vi.fn();
vi.mock("@/lib/api/teams.api", () => ({
  teamApi: {
    getTeams: (...args: unknown[]) => getTeams(...args),
    getTeamActivity: (...args: unknown[]) => getTeamActivity(...args),
    createTeam: (...args: unknown[]) => createTeam(...args),
    inviteMember: (...args: unknown[]) => inviteMember(...args),
  },
}));

const TEAMS = {
  teams: [
    {
      id: "team_1",
      name: "Engineering",
      description: "Core product team",
      members: [
        { id: "m1", name: "Ada Lovelace", email: "ada@example.com", role: "OWNER", status: "active", contributions: 12 },
      ],
      projects: 2,
      activity: 5,
    },
  ],
};

function renderPage() {
  getTeams.mockResolvedValue(TEAMS);
  getTeamActivity.mockResolvedValue({ activities: [] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TeamsPage />
    </QueryClientProvider>
  );
}

describe("TeamsPage — no fabricated invitations or dead controls (F08)", () => {
  beforeEach(() => {
    getTeams.mockReset();
    getTeamActivity.mockReset();
  });

  it("renders real teams and never the hardcoded pending invitations", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Engineering")).toBeInTheDocument();
    });

    // The removed mock invitations must not appear anywhere.
    expect(screen.queryByText("john.doe@example.com")).not.toBeInTheDocument();
    expect(screen.queryByText("jane.smith@example.com")).not.toBeInTheDocument();
    expect(screen.queryByText("bob.johnson@example.com")).not.toBeInTheDocument();
    expect(screen.queryByText("Pending Invites")).not.toBeInTheDocument();
    expect(screen.queryByText("DevOps Team")).not.toBeInTheDocument();
    expect(screen.queryByText("Security Team")).not.toBeInTheDocument();
  });

  it("shows an honest unavailable state on the Invitations tab", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Engineering")).toBeInTheDocument();
    });

    // Radix Tabs only mounts the active TabsContent — activate the tab first.
    const tab = screen.getByRole("tab", { name: "Invitations" });
    fireEvent.mouseDown(tab, { button: 0 });
    fireEvent.click(tab);

    await waitFor(() => {
      expect(screen.getByText("Invitation tracking is not available")).toBeInTheDocument();
    });
  });
});
