import express from "express";
import { z } from "zod";
import { authMiddleware } from "../lib/middleware/auth.middleware";
import { hardQueryRateLimiter } from "../lib/middleware/production-security";
import { analyticsAgentService } from "../lib/services/analytics-agent.service";
import { agentObservabilityService } from "../lib/services/agent-observability.service";
import { bigQueryAgentAnalyticsExtension } from "../lib/services/bigquery-agent-analytics";
import { analyticsConfigService } from "../lib/services/analytics-config.service";
import { metricExecutorService } from "../lib/services/metric-executor.service";
import "../lib/services/custom-agent.service";
import "../lib/services/mcp-tool-registry.service";
import "../lib/services/a2a-mesh.service";
import { prisma } from "../lib/database";
import { kfcAgentService } from "../lib/services/kfcAgentService";
import { rateLimitMiddleware } from "../lib/middleware/rate-limit.middleware";
import type { KFCExecutionRequest, KFCStreamEvent } from "../../shared/kfc-contracts";
import { sendOk, sendError } from "../lib/api-response";

const router = express.Router();

router.use(authMiddleware);

// ─── Agent CRUD ────────────────────────────────────────────────────

router.get("/agents", async (req, res) => {
  try {
    const tier = (req.query.tier as string) || undefined;
    const agents = await analyticsAgentService.listAgents(tier as any);
    sendOk(req, res, { agents, count: agents.length });
  } catch (error) {
    console.error("[ai-agents] List agents failed:", error);
    sendError(req, res, 500, "Failed to list agents");
  }
});

router.get("/agents/:id", async (req, res) => {
  try {
    const agent = await analyticsAgentService.getAgentById(req.params.id);
    if (!agent) {
      return sendError(req, res, 404, "Agent not found");
    }
    sendOk(req, res, agent);
  } catch (error) {
    console.error("[ai-agents] Get agent failed:", error);
    sendError(req, res, 500, "Failed to get agent");
  }
});

router.post("/agents", async (req, res) => {
  try {
    const body = z
      .object({
        name: z.string().min(1),
        description: z.string().optional(),
        tier: z.enum(["OUT_OF_BOX", "LOW_CODE", "CUSTOM"]),
        config: z.record(z.string(), z.any()).optional(),
        mcpTools: z.array(z.string()).optional(),
        a2aCapabilities: z.array(z.string()).optional(),
      })
      .parse(req.body);

    const agent = await prisma.analytics_agents.create({ data: body as any });
    sendOk(req, res, agent, { status: 201 });
  } catch (error) {
    console.error("[ai-agents] Create agent failed:", error);
    sendError(req, res, 500, "Failed to create agent");
  }
});

// ─── Tier 1: Execute Analytics Query ───────────────────────────────

router.post("/agents/query", hardQueryRateLimiter, rateLimitMiddleware({ action: "ai_request" }), async (req, res) => {
  try {
    const body = z
      .object({
        agentId: z.string().optional(),
        query: z.string().min(1),
        tier: z.enum(["OUT_OF_BOX", "LOW_CODE", "CUSTOM"]),
        context: z.record(z.string(), z.any()).optional(),
      })
      .parse(req.body);

    const result = await analyticsAgentService.executeQuery({
      agentId: body.agentId,
      query: body.query,
      tier: body.tier,
      ...(body.context ? { context: body.context } : {}),
    });

    await agentObservabilityService.logInteraction({
      agentId: body.agentId || "default",
      agentName: "Analytics Agent",
      prompt: body.query,
      response: result.answer,
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      confidence: result.confidence,
      evidenceUsed: result.evidenceAnchors.map((e: any) => e.id),
      mcpToolsCalled: [],
      a2aMessages: [],
    });

    bigQueryAgentAnalyticsExtension.logAgentInteraction({
      agentId: body.agentId || "default",
      agentName: "Analytics Agent",
      prompt: body.query,
      response: result.answer,
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      confidence: result.confidence,
      evidenceCount: result.evidenceAnchors.length,
      mcpToolsCalled: [],
    });

    sendOk(req, res, result);
  } catch (error) {
    console.error("[ai-agents] Query failed:", error);
    sendError(req, res, 500, "Query execution failed");
  }
});

// ─── Observability ──────────────────────────────────────────────────

router.post("/observability/log", async (req, res) => {
  try {
    const body = z
      .object({
        agentId: z.string(),
        agentName: z.string(),
        userId: z.string().optional(),
        prompt: z.string(),
        response: z.string(),
        provider: z.string(),
        model: z.string().optional(),
        tokensUsed: z.number().optional(),
        latencyMs: z.number().optional(),
        confidence: z.number().optional(),
        evidenceUsed: z.array(z.string()).optional(),
        mcpToolsCalled: z.array(z.string()).optional(),
        a2aMessages: z.array(z.string()).optional(),
        qualityScore: z.number().optional(),
      })
      .parse(req.body);

    await agentObservabilityService.logInteraction(body);
    bigQueryAgentAnalyticsExtension.logAgentInteraction({
      agentId: body.agentId,
      agentName: body.agentName,
      prompt: body.prompt,
      response: body.response,
      provider: body.provider,
      model: body.model,
      latencyMs: body.latencyMs,
      confidence: body.confidence,
      evidenceCount: body.evidenceUsed?.length || 0,
      mcpToolsCalled: body.mcpToolsCalled || [],
    });

    sendOk(req, res, { logged: true }, { status: 201 });
  } catch (error) {
    console.error("[ai-agents] Observability log failed:", error);
    sendError(req, res, 500, "Failed to log interaction");
  }
});

router.post("/observability/evaluate", rateLimitMiddleware({ action: "ai_request" }), async (req, res) => {
  const parsed = z
    .object({
      interactionId: z.string().min(1),
      agentId: z.string().min(1),
      evaluator: z.string().min(1),
      accuracyScore: z.number().min(0).max(1).optional(),
      completenessScore: z.number().min(0).max(1).optional(),
      helpfulnessScore: z.number().min(0).max(1).optional(),
      overallScore: z.number().min(0).max(1).optional(),
      groundTruth: z.string().optional(),
      feedback: z.string().optional(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    return sendError(req, res, 400, {
      code: "BAD_REQUEST",
      message: "Invalid evaluation payload",
      details: parsed.error.flatten(),
    });
  }

  const body = parsed.data;
  const evaluationId = crypto.randomUUID();

  try {
    await prisma.$executeRaw`
      INSERT INTO agent_evaluations (
        id, "agentId", "interactionId", evaluator, "accuracyScore",
        "completenessScore", "helpfulnessScore", "overallScore", "groundTruth", "feedback", "createdAt"
      ) VALUES (
        ${evaluationId},
        ${body.agentId},
        ${body.interactionId},
        ${body.evaluator},
        ${body.accuracyScore ?? null},
        ${body.completenessScore ?? null},
        ${body.helpfulnessScore ?? null},
        ${body.overallScore ?? null},
        ${body.groundTruth || null},
        ${body.feedback || null},
        NOW()
      )
    `;
  } catch (error) {
    console.error("[ai-agents] Evaluation persistence failed:", error);
    return sendError(req, res, 503, "Evaluation persistence unavailable");
  }

  sendOk(req, res, { evaluated: true, id: evaluationId }, { status: 201 });
});

router.get("/observability/dashboard", async (req, res) => {
  try {
    const agentId = (req.query.agentId as string) || undefined;
    const limit = parseInt((req.query.limit as string) || "100");

    const data = await agentObservabilityService.getDashboardData(agentId, limit);
    sendOk(req, res, data);
  } catch (error) {
    console.error("[ai-agents] Dashboard failed:", error);
    sendError(req, res, 500, "Failed to load dashboard data");
  }
});

// ─── Tier 2: Metrics CRUD ──────────────────────────────

router.get("/t2/metrics", async (req, res) => {
  try {
    const agentId = (req.query.agentId as string) || undefined;
    const metrics = await analyticsConfigService.listMetrics(agentId);
    sendOk(req, res, { metrics, count: metrics.length });
  } catch (error) {
    console.error("[ai-agents] List metrics failed:", error);
    sendError(req, res, 500, "Failed to list metrics");
  }
});

router.post("/t2/metrics", async (req, res) => {
  try {
    const body = z
      .object({
        name: z.string().min(1),
        description: z.string().optional(),
        expression: z.string().min(1),
        dimensions: z.array(z.string()).optional(),
        filters: z.array(z.record(z.string(), z.any())).optional(),
        cacheTTL: z.number().optional(),
        agentId: z.string().optional(),
      })
      .parse(req.body);

    const metric = await analyticsConfigService.createMetric(body as any);
    sendOk(req, res, metric, { status: 201 });
  } catch (error) {
    console.error("[ai-agents] Create metric failed:", error);
    sendError(req, res, 500, "Failed to create metric");
  }
});

router.get("/t2/metrics/:id", async (req, res) => {
  try {
    const metric = await analyticsConfigService.getMetric(req.params.id);
    if (!metric) {
      return sendError(req, res, 404, "Metric not found");
    }
    sendOk(req, res, metric);
  } catch (error) {
    console.error("[ai-agents] Get metric failed:", error);
    sendError(req, res, 500, "Failed to get metric");
  }
});

// ─── Tier 2: Dashboards ────────────────────────────────

router.post("/t2/dashboards", async (req, res) => {
  try {
    const body = z
      .object({
        name: z.string().min(1),
        layout: z.record(z.string(), z.any()),
        metrics: z.array(z.string()),
        audience: z.record(z.string(), z.any()).optional(),
        agentId: z.string().optional(),
      })
      .parse(req.body);

    const dashboard = await analyticsConfigService.createDashboard(body as any);
    sendOk(req, res, dashboard, { status: 201 });
  } catch (error) {
    console.error("[ai-agents] Create dashboard failed:", error);
    sendError(req, res, 500, "Failed to create dashboard");
  }
});

router.get("/t2/dashboards", async (req, res) => {
  try {
    const agentId = (req.query.agentId as string) || undefined;
    const dashboards = await analyticsConfigService.listDashboards(agentId);
    sendOk(req, res, { dashboards, count: dashboards.length });
  } catch (error) {
    console.error("[ai-agents] List dashboards failed:", error);
    sendError(req, res, 500, "Failed to list dashboards");
  }
});

router.post("/t2/dashboards/:id/render", async (req, res) => {
  try {
    const result = await metricExecutorService.renderDashboard(req.params.id);
    if (!result) {
      return sendError(req, res, 404, "Dashboard not found");
    }
    sendOk(req, res, result);
  } catch (error) {
    console.error("[ai-agents] Render dashboard failed:", error);
    sendError(req, res, 500, "Failed to render dashboard");
  }
});

// ─── KFC Autonomous Agent Spec Pipeline ────────────────────────────

// ENVELOPE-EXEMPT: sse-stream — POST /kfc/stream emits text/event-stream KFC pipeline frames for KFCPipelineCockpit.tsx.
router.post("/kfc/stream", rateLimitMiddleware({ action: "ai_request" }), async (req, res) => {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  const body = req.body || {};
  const executionReq: KFCExecutionRequest = {
    projectName: body.projectName || "FeexSystems Ecosystem Project",
    repository: body.repository || "FeexSystems/feex-world-os",
    prompt: body.prompt || "Analyze and refine architecture",
    targetDomain: body.targetDomain,
  };

  const sendEvent = (event: KFCStreamEvent) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  try {
    await kfcAgentService.executePipeline(executionReq, sendEvent);
  } catch (err) {
    sendEvent({
      type: "error",
      stage: "COMPLETE",
      error: err instanceof Error ? err.message : "Pipeline error",
    });
  } finally {
    res.end();
  }
});

export default router;
