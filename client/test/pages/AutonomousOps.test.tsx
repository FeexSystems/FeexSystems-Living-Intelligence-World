import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AutonomousOps from "@/pages/dashboard/AutonomousOps";

vi.mock("@/lib/firebase-auth", () => ({
  useFirebaseAuth: () => ({
    user: {
      id: "admin-1",
      email: "admin@feexsystems.codes",
      firstName: "Admin",
      lastName: "Feex",
      role: "ADMIN",
    },
    logout: vi.fn(),
    getIdToken: vi.fn().mockResolvedValue("test-id-token"),
  }),
}));

vi.mock("@/components/notifications/NotificationBell", () => ({
  NotificationBell: () => null,
}));
vi.mock("@/components/realtime/RealtimeStatusIndicator", () => ({
  ConnectionStatusIndicator: () => null,
}));

const sampleDigest = "a".repeat(64);

function jsonResponse(data: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ success: true, data }),
  };
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/dashboard/autonomous-ops"]}>
        <AutonomousOps />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("AutonomousOps dashboard page", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/overview")) {
        return jsonResponse({
          enabled: false,
          registryVersion: "0.1.0",
          counts: {
            schedules: 1,
            activeSchedules: 1,
            pendingApprovals: 1,
            runningTasks: 0,
            recentRuns: 1,
          },
          killSwitches: [],
          budgets: [
            {
              id: "b-1",
              scopeKey: "tenant",
              dailyCapUsd: 5,
              monthlyCapUsd: 50,
              dailySpentUsd: 1.25,
              monthlySpentUsd: 10,
              maxConcurrent: 2,
              dayWindow: "2027-01-01",
              monthWindow: "2027-01",
            },
          ],
          playbooks: [
            {
              key: "repo-drift-scan",
              name: "Nightly Repo & Drift Scan",
              defaultAgentId: "A2",
              defaultReviewerId: "A1",
              defaultCron: "0 2 * * *",
              maxRiskClass: "R0_READ",
              allowedTools: ["git.status"],
              defaultOwnedPaths: ["docs/audit/"],
            },
          ],
        });
      }
      if (url.endsWith("/schedules")) {
        return jsonResponse({
          schedules: [
            {
              id: "s-1",
              name: "Nightly Repo Drift",
              playbookKey: "repo-drift-scan",
              agentId: "A2",
              reviewerId: "A1",
              cronExpression: "0 2 * * *",
              riskClass: "R0_READ",
              enabled: true,
              nextRunAt: "2027-01-02T02:00:00.000Z",
              lastEnqueuedAt: null,
              maxCostUsd: 0.25,
            },
          ],
        });
      }
      if (url.endsWith("/approvals")) {
        return jsonResponse({
          approvals: [
            {
              id: "ap-1",
              taskId: "t-1",
              riskClass: "R3_CONSEQUENTIAL_WRITE",
              actionDigest: sampleDigest,
              actionSummary: "Promote staging config update",
              rollbackPlan: null,
              status: "PENDING",
              requestedBy: "admin-1",
              decidedBy: null,
              expiresAt: "2027-01-02T00:00:00.000Z",
              createdAt: "2027-01-01T00:00:00.000Z",
            },
          ],
        });
      }
      if (url.endsWith("/runs")) {
        return jsonResponse({
          runs: [
            {
              id: "r-1",
              taskId: "t-0",
              agentId: "A2",
              attempt: 1,
              status: "COMPLETED",
              sourceLabel: "LIVE",
              costUsd: 0,
              durationMs: 120,
              commitSha: "abc1234",
              summary: "Inventoried 6 World Model projects.",
              error: null,
              policyVerdict: { code: "ALLOWED" },
              startedAt: "2027-01-01T00:00:00.000Z",
            },
          ],
        });
      }
      if (url.endsWith("/kill-switches") && init?.method === "PUT") {
        return jsonResponse({
          killSwitch: {
            id: "ks-1",
            scope: "GLOBAL",
            targetId: "*",
            active: true,
            reason: "drill",
            updatedBy: "admin-1",
            updatedAt: "2027-01-01T00:00:00.000Z",
          },
        });
      }
      if (url.includes("/approvals/ap-1/decide")) {
        return jsonResponse({ approval: { id: "ap-1", status: "APPROVED" } });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  it("renders single h1, spend meters, schedules, and triggers global kill-switch", async () => {
    const user = userEvent.setup();
    renderPage();

    const headings = await screen.findAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent("Autonomous Ops");

    expect(await screen.findByText("DISABLED · FAIL-CLOSED")).toBeInTheDocument();
    expect(await screen.findByText("Nightly Repo Drift")).toBeInTheDocument();
    expect(screen.getByText("$1.25 / $5.00")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Trip Global Halt/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/autonomous-ops/kill-switches",
        expect.objectContaining({ method: "PUT" }),
      );
    });
  });

  it("renders Approval Inbox with SHA-256 digest and Run Ledger tab", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("tab", { name: /Approval Inbox/i }));
    expect(await screen.findByText("Promote staging config update")).toBeInTheDocument();
    expect(screen.getByText(`actionDigest: ${sampleDigest}`)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Approve$/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/autonomous-ops/approvals/ap-1/decide",
        expect.objectContaining({ method: "POST" }),
      );
    });

    await user.click(screen.getByRole("tab", { name: /Run Ledger/i }));
    expect(await screen.findByText("Inventoried 6 World Model projects.")).toBeInTheDocument();
  });
});
