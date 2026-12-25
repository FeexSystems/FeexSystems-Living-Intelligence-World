import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TestWrapper } from "../utils/test-utils";
import EvidenceExplorer from "@/pages/EvidenceExplorer";

// Same R3F stubs as navigation-flow.test.tsx — @react-three/fiber@8 is
// incompatible with React 19 at module-eval time under jsdom.
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="r3f-canvas">{children}</div>
  ),
  useFrame: () => undefined,
  useThree: () => ({ gl: {}, scene: {}, camera: {}, size: { width: 0, height: 0 } }),
  createPortal: (children: React.ReactNode) => children,
  extend: () => undefined,
}));

vi.mock("@react-three/drei", () => {
  const Stub = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  return {
    OrbitControls: () => null,
    Float: Stub,
    Edges: () => null,
    Stars: () => null,
    Html: Stub,
    Sparkles: () => null,
    Trail: () => null,
    PresentationControls: Stub,
    Sphere: Stub,
    Line: () => null,
    Billboard: Stub,
  };
});

vi.mock("@/components/webgl/DreiProjectsHero", () => ({
  default: () => <div data-testid="drei-projects-hero-mock" />,
  DreiProjectsHero: () => <div data-testid="drei-projects-hero-mock" />,
}));

vi.mock("@/components/webgl/DreiNavigatorHero", () => ({
  default: () => <div data-testid="drei-navigator-hero-mock" />,
  DreiNavigatorHero: () => <div data-testid="drei-navigator-hero-mock" />,
}));

vi.mock("@/components/webgl/ProjectMini3DCard", () => ({
  default: () => <div data-testid="project-mini-3d-mock" />,
  ProjectMini3DCard: () => <div data-testid="project-mini-3d-mock" />,
}));

const PROJECT = {
  id: "github:FeexSystems/test-repo",
  name: "Test Repo",
  repository: "FeexSystems/test-repo",
  url: "https://github.com/FeexSystems/test-repo",
};

const ARTIFACT = {
  id: "art:1",
  projectId: PROJECT.id,
  path: "README.md",
  sha: "a".repeat(40),
  kind: "documentation",
  size: 12,
};

function stubFetch(contentResponse: { ok: boolean; json: () => Promise<any> }) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/api/world-model/evidence/projects")) {
        return { ok: true, json: async () => ({ success: true, data: [PROJECT] }) };
      }
      if (url.includes("/api/world-model/evidence/detail")) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: {
              project: PROJECT,
              evidence: [],
              artifacts: [ARTIFACT],
              events: [],
              technologies: [],
            },
          }),
        };
      }
      if (url.includes("/api/world-model/evidence/content")) {
        return contentResponse;
      }
      return { ok: true, json: async () => ({ success: true }) };
    })
  );
}

describe("EvidenceExplorer integrity states (F01)", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows an explicit unavailable state — never a verified claim — when content fetch fails", async () => {
    stubFetch({ ok: true, json: async () => ({ success: false, error: "nope" }) });

    await act(async () => {
      render(
        <MemoryRouter initialEntries={["/evidence"]}>
          <TestWrapper>
            <EvidenceExplorer />
          </TestWrapper>
        </MemoryRouter>
      );
    });

    expect(await screen.findByText(/Integrity Unverified/i)).toBeInTheDocument();
    expect(screen.getByText(/Artifact content unavailable/i)).toBeInTheDocument();
    expect(screen.queryByText(/Git Blob SHA Verified Match/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/SHA Discrepancy Detected/i)).not.toBeInTheDocument();
    // No fabricated content is rendered.
    expect(screen.queryByText(/Provenance anchor validated/i)).not.toBeInTheDocument();
  });

  it("shows the verified state only when the service reports a real verification", async () => {
    stubFetch({
      ok: true,
      json: async () => ({
        success: true,
        data: {
          projectId: PROJECT.id,
          projectName: "Test Repo",
          repository: "FeexSystems/test-repo",
          path: "README.md",
          kind: "documentation",
          content: "# hi\n",
          size: 5,
          language: "markdown",
          expectedSha: "a".repeat(40),
          actualSha: "a".repeat(40),
          verified: true,
          blobUrl: "https://github.com/FeexSystems/test-repo/blob/main/README.md",
        },
      }),
    });

    await act(async () => {
      render(
        <MemoryRouter initialEntries={["/evidence"]}>
          <TestWrapper>
            <EvidenceExplorer />
          </TestWrapper>
        </MemoryRouter>
      );
    });

    expect(await screen.findByText(/Git Blob SHA Verified Match/i)).toBeInTheDocument();
    expect(screen.getByText("# hi")).toBeInTheDocument();
  });
});
