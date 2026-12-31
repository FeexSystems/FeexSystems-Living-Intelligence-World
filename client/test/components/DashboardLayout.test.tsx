import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import DashboardLayout from "@/components/DashboardLayout";

let mockRole: "USER" | "ADMIN" | "SUPER_ADMIN" = "USER";

vi.mock("@/lib/firebase-auth", () => ({
  useFirebaseAuth: () => ({
    user: {
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@feexsystems.codes",
      role: mockRole,
      profileImageUrl: undefined,
    },
    logout: vi.fn(),
  }),
}));

vi.mock("@/components/notifications/NotificationBell", () => ({
  NotificationBell: () => <button type="button" aria-label="Notifications" />,
}));

vi.mock("@/components/realtime/RealtimeStatusIndicator", () => ({
  ConnectionStatusIndicator: () => <span>Online</span>,
}));

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <DashboardLayout>
        <p>Panel content</p>
      </DashboardLayout>
    </MemoryRouter>
  );
}

describe("DashboardLayout (Noir Phase 2)", () => {
  beforeEach(() => {
    mockRole = "USER";
  });

  it("renders a .noir-workbench shell with no nested <main>, labeled landmarks, and status bar", () => {
    const { container } = renderAt("/dashboard");

    expect(container.querySelector(".noir-workbench")).toBeInTheDocument();
    expect(container.querySelectorAll("main")).toHaveLength(0);
    expect(screen.getByRole("complementary", { name: "Workspace navigation sidebar" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Dashboard sections" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Dashboard toolbar" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/Operations Workbench/i);
  });

  it("resolves accurate <h1> titles for overview, service, and admin routes", () => {
    const { unmount: unmount1 } = renderAt("/dashboard");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Dashboard Overview");
    unmount1();

    const { unmount: unmount2 } = renderAt("/dashboard/devops");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("DevOps");
    unmount2();

    mockRole = "ADMIN";
    renderAt("/admin/health");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("System Health");
  });

  it("matches canonical /dashboard/ai-services route in sidebar navigation", () => {
    renderAt("/dashboard/ai-services");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("AI Services");
    expect(screen.getByRole("button", { name: "AI Services" })).toHaveAttribute("aria-current", "page");
  });

  it("shows Admin navigation section only for ADMIN/SUPER_ADMIN roles", () => {
    const { unmount } = renderAt("/dashboard");
    expect(screen.queryByRole("button", { name: "System Health" })).not.toBeInTheDocument();
    unmount();

    mockRole = "ADMIN";
    renderAt("/admin");
    expect(screen.getByRole("button", { name: "System Health" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/Admin Control Plane/i);
  });
});
