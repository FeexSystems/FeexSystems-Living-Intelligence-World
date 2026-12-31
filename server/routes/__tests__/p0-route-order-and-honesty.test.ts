/** @vitest-environment node */
import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import express from "express";

const prismaMock = vi.hoisted(() => ({
  worldModelProject: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    count: vi.fn(),
  },
  $executeRaw: vi.fn(),
}));

const securityServiceMock = vi.hoisted(() => ({
  getRecentCVEs: vi.fn(),
  getCVE: vi.fn(),
}));

vi.mock("../../lib/database", () => ({
  prisma: prismaMock,
  connectDatabase: vi.fn(),
  disconnectDatabase: vi.fn(),
  checkDatabaseHealth: vi.fn().mockResolvedValue({ status: "healthy" }),
}));

vi.mock("../../lib/middleware/auth.middleware", () => ({
  authMiddleware: (req: any, _res: any, next: any) => {
    req.user = { id: "user-1", uid: "user-1", role: "USER" };
    next();
  },
  authorize: () => (_req: any, _res: any, next: any) => next(),
  optionalAuthenticate: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../../lib/middleware/tenant-key.middleware", () => ({
  resolveTenantKey: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../../lib/middleware/production-security", () => ({
  hardQueryRateLimiter: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../../lib/middleware/rate-limit.middleware", () => ({
  rateLimitMiddleware: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../../lib/security/security-events", () => ({
  emitSecurityEvent: vi.fn(),
}));

vi.mock("../../lib/services/github-pinned.service", () => ({
  getAllProjectsEvidenceSummary: vi.fn(),
  getArtifactContent: vi.fn(),
  getPinnedWorldModelProjects: vi.fn(),
  getProjectEvidence: vi.fn(),
  getWorldModelGraph: vi.fn(),
  processWebhook: vi.fn(),
  retrieveWorld: vi.fn(),
  syncPinnedProjects: vi.fn(),
  verifyRepositoryCommit: vi.fn(),
  verifyGitHubSignature: vi.fn(),
}));

vi.mock("../../lib/services/hybrid-retrieval.service", () => ({
  retrieveWorldHybrid: vi.fn(),
}));
vi.mock("../../lib/services/embedding.service", () => ({
  reindexWorldModelEmbeddings: vi.fn(),
  ensureEmbeddingTables: vi.fn(),
}));
vi.mock("../../lib/services/temporal-reconstruction.service", () => ({
  reconstructProjectState: vi.fn(),
  listProjectEvents: vi.fn(),
}));
vi.mock("../../lib/services/webhook-provisioning.service", () => ({
  provisionWebhooksForWorldModel: vi.fn(),
  createOrUpdateWorldModelWebhook: vi.fn(),
  listRepoWebhooks: vi.fn(),
  getConfiguredWebhookUrl: vi.fn(),
}));
vi.mock("../../lib/services/world-model-maintenance.service", () => ({
  runWorldModelMaintenance: vi.fn(),
  getLastMaintenanceReport: vi.fn(),
  isMaintenanceRunning: vi.fn().mockReturnValue(false),
}));
vi.mock("../../lib/services/llm-grounded.service", () => ({
  getLlmProviderStatus: vi.fn(),
}));
vi.mock("../../lib/services/navigator-enrichment.service", () => ({
  enrichNavigatorResult: vi.fn(),
  sanitizeSceneContext: vi.fn(),
}));
vi.mock("../../lib/services/evidence/evidence-auth", () => ({
  verifyEvidenceSignature: vi.fn(),
}));
vi.mock("../../lib/services/evidence/runtime-event.service", () => ({
  runtimeEventsBatchSchema: {},
}));
vi.mock("../../lib/services/evidence/evidence-ingest-queue", () => ({
  evidenceIngestQueue: { enqueue: vi.fn() },
}));
vi.mock("../../lib/metrics/registry", () => ({
  ingestRejectedTotal: { inc: vi.fn() },
}));

vi.mock("../../lib/services/security.service", () => ({
  securityService: securityServiceMock,
}));
vi.mock("../../lib/services/security-cron.service", () => ({
  securityCronService: {},
}));
vi.mock("../../lib/services/vulnerability-reporting.service", () => ({
  vulnerabilityReportingService: {},
}));
vi.mock("../../lib/services/vulnerability-alerting.service", () => ({
  vulnerabilityAlertingService: {},
}));
vi.mock("../../lib/services/vulnerability-remediation.service", () => ({
  vulnerabilityRemediationService: {},
}));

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

import worldModelRoutes from "../world-model";
import roboticsRoutes from "../robotics";
import securityRoutes from "../security";
import aiAgentsRoutes from "../ai-agents";

const app = express();
app.use(express.json());
app.use("/api/world-model", worldModelRoutes);
app.use("/api/robotics", roboticsRoutes);
app.use("/api/security", securityRoutes);
app.use("/api/ai-agents", aiAgentsRoutes);

describe("P0 route-shadowing and evaluation honesty fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("GET /api/world-model/comparison matches comparison handler before /:worldId", async () => {
    prismaMock.worldModelProject.findMany.mockResolvedValue([
      {
        id: "feexsystems",
        name: "FeexSystems",
        owner: "FeexSystems",
        worldCategory: "AI",
        worldModality: "Platform",
        worldYear: 2026,
        worldStatus: "active",
        verificationVerdict: "verified",
        evidence: [{ id: "ev-1" }],
        artifacts: [],
        events: [],
      },
    ]);

    const res = await request(app).get("/api/world-model/comparison");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(prismaMock.worldModelProject.findMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.worldModelProject.findUnique).not.toHaveBeenCalled();
    expect(Array.isArray(res.body.data.comparison.rows)).toBe(true);
    expect(res.body.data.comparison.matrix).toHaveLength(1);
  });

  it("GET /api/robotics/facets matches facets handler before /:robotId", async () => {
    prismaMock.worldModelProject.findMany.mockResolvedValue([
      {
        worldModality: "humanoid",
        worldStatus: "active",
        worldLifecycle: "production",
        worldOwnerOrg: "FeexSystems",
        worldLicenses: "MIT",
        metadata: {},
      },
    ]);

    const res = await request(app).get("/api/robotics/facets");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(prismaMock.worldModelProject.findMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.worldModelProject.findUnique).not.toHaveBeenCalled();
    expect(res.body.data.modalities).toEqual([
      { value: "humanoid", label: "humanoid", count: 1 },
    ]);
  });

  it("GET /api/robotics/status matches status handler before /:robotId", async () => {
    prismaMock.worldModelProject.count.mockResolvedValue(3);

    const res = await request(app).get("/api/robotics/status");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(prismaMock.worldModelProject.count).toHaveBeenCalledTimes(1);
    expect(prismaMock.worldModelProject.findUnique).not.toHaveBeenCalled();
    expect(res.body.data).toMatchObject({
      service: "robotics",
      roboticsWorldCount: 3,
      status: "operational",
    });
  });

  it("GET /api/security/cve/recent matches recent handler before /cve/:id", async () => {
    securityServiceMock.getRecentCVEs.mockResolvedValue([
      { id: "CVE-2026-0001", severity: "HIGH" },
    ]);

    const res = await request(app).get("/api/security/cve/recent?days=7&limit=10");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(securityServiceMock.getRecentCVEs).toHaveBeenCalledWith(7, 10);
    expect(securityServiceMock.getCVE).not.toHaveBeenCalled();
    expect(res.body.data).toEqual({
      cves: [{ id: "CVE-2026-0001", severity: "HIGH" }],
      days: 7,
      total: 1,
    });
  });

  it("POST /api/ai-agents/observability/evaluate returns 400 on invalid payload", async () => {
    const res = await request(app)
      .post("/api/ai-agents/observability/evaluate")
      .send({ agentId: "agent-1" });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("BAD_REQUEST");
    expect(res.body.error.details).toBeDefined();
    expect(prismaMock.$executeRaw).not.toHaveBeenCalled();
  });

  it("POST /api/ai-agents/observability/evaluate returns 503 when persistence fails", async () => {
    prismaMock.$executeRaw.mockRejectedValueOnce(new Error("DB down"));

    const res = await request(app)
      .post("/api/ai-agents/observability/evaluate")
      .send({
        interactionId: "ix-1",
        agentId: "agent-1",
        evaluator: "human",
        overallScore: 0.9,
      });

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it("POST /api/ai-agents/observability/evaluate returns 201 with id and scores when persisted", async () => {
    prismaMock.$executeRaw.mockResolvedValueOnce(1);

    const res = await request(app)
      .post("/api/ai-agents/observability/evaluate")
      .send({
        interactionId: "ix-1",
        agentId: "agent-1",
        evaluator: "human",
        accuracyScore: 0.8,
        completenessScore: 0.9,
        helpfulnessScore: 1,
        overallScore: 0.9,
        feedback: "Grounded and concise",
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.evaluated).toBe(true);
    expect(typeof res.body.data.id).toBe("string");
    expect(res.body.data.id.length).toBeGreaterThan(0);
    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(1);
    const sqlValues = prismaMock.$executeRaw.mock.calls[0].slice(1);
    expect(sqlValues).toContain(0.8);
    expect(sqlValues).toContain(0.9);
    expect(sqlValues).toContain(1);
  });
});
