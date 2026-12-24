/** @vitest-environment node */
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import express from "express";

const prismaMock = vi.hoisted(() => ({
  analytics_agents: {
    create: vi.fn(),
    findMany: vi.fn().mockResolvedValue([]),
    findUnique: vi.fn().mockResolvedValue(null),
  },
  $executeRaw: vi.fn().mockResolvedValue(1),
}));

vi.mock("../../lib/middleware/auth.middleware", () => ({
  authMiddleware: (req: any, _res: any, next: any) => {
    req.user = { id: "user-1", uid: "user-1" };
    next();
  },
}));

vi.mock("../../lib/middleware/production-security", () => ({
  hardQueryRateLimiter: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../../lib/middleware/rate-limit.middleware", () => ({
  rateLimitMiddleware: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../../lib/database", () => ({
  prisma: prismaMock,
  connectDatabase: vi.fn(),
  disconnectDatabase: vi.fn(),
  checkDatabaseHealth: vi.fn().mockResolvedValue({ status: "healthy" }),
}));

// Stub the service modules the route imports for their side effects.
vi.mock("../../lib/services/analytics-agent.service", () => ({
  analyticsAgentService: {
    listAgents: vi.fn().mockResolvedValue([]),
    getAgentById: vi.fn().mockResolvedValue(null),
    executeQuery: vi.fn(),
  },
}));
vi.mock("../../lib/services/agent-observability.service", () => ({
  agentObservabilityService: {
    logInteraction: vi.fn(),
    getDashboardData: vi.fn().mockResolvedValue({}),
  },
}));
vi.mock("../../lib/services/bigquery-agent-analytics", () => ({
  bigQueryAgentAnalyticsExtension: { logAgentInteraction: vi.fn() },
}));
vi.mock("../../lib/services/analytics-config.service", () => ({
  analyticsConfigService: {
    listMetrics: vi.fn().mockResolvedValue([]),
    createMetric: vi.fn(),
    getMetric: vi.fn(),
    createDashboard: vi.fn(),
    listDashboards: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock("../../lib/services/metric-executor.service", () => ({
  metricExecutorService: { renderDashboard: vi.fn() },
}));
vi.mock("../../lib/services/custom-agent.service", () => ({}));
vi.mock("../../lib/services/mcp-tool-registry.service", () => ({}));
vi.mock("../../lib/services/a2a-mesh.service", () => ({}));
vi.mock("../../lib/services/kfcAgentService", () => ({
  kfcAgentService: { executePipeline: vi.fn() },
}));

import aiAgentsRoutes from "../ai-agents";

const app = express();
app.use(express.json());
app.use("/api/ai-agents", aiAgentsRoutes);

const VALID_BODY = {
  name: "Test Agent",
  description: "desc",
  tier: "CUSTOM",
  config: {},
  mcpTools: [],
  a2aCapabilities: [],
};

describe("POST /api/ai-agents/agents — persistence honesty (F03)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 201 with the persisted agent on success", async () => {
    const persisted = { id: "agent-1", ...VALID_BODY, createdAt: new Date(), updatedAt: new Date() };
    prismaMock.analytics_agents.create.mockResolvedValue(persisted);

    const res = await request(app).post("/api/ai-agents/agents").send(VALID_BODY);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.id).toBe("agent-1");
    expect(prismaMock.analytics_agents.create).toHaveBeenCalledTimes(1);
  });

  it("returns a failure response — never 201 or a fabricated agent — when persistence fails", async () => {
    prismaMock.analytics_agents.create.mockRejectedValue(new Error("db down"));

    const res = await request(app).post("/api/ai-agents/agents").send(VALID_BODY);

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
    expect(res.body.data).toBeUndefined();
  });

  it("still validates the request body before attempting persistence", async () => {
    const res = await request(app).post("/api/ai-agents/agents").send({ name: "" });
    expect(res.status).toBe(500);
    expect(prismaMock.analytics_agents.create).not.toHaveBeenCalled();
  });
});
