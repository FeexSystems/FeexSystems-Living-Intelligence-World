import { onRequest } from "firebase-functions/v2/https";
import express from "express";
import cors from "cors";
import compression from "compression";
import cookieParser from "cookie-parser";
import dotenv from "dotenv";
import path from "path";
import helmet from "helmet";
import { createServer as createHttpServer } from "http";
import { fileURLToPath } from "url";
import { initializeSentry, setupSentryErrorHandler } from "./lib/logging/sentry";
import { validateEnv, requireValidEnv } from "./lib/config/validate-env";
import { applyProductionSecurity } from "./lib/middleware/production-security";
import { requestContext, requestLogger } from "./lib/middleware/request-context";
import { errorHandler, notFoundHandler } from "./lib/middleware/error.middleware";
import { sendOk, sendError } from "./lib/api-response";
import { logger } from "./lib/logging";
import { handleDemo } from "./routes/demo";
import { handleChat } from "./routes/chat";
import { handleHealthCheck, handleReadinessCheck, handleLivenessCheck, handleMetrics, handleCapabilitiesCheck } from "./routes/health";
import { handlePerformanceMetrics } from "./routes/analytics";
import subscriptionRoutes from "./routes/subscriptions";
import authRoutes from "./routes/auth";
import userRoutes from "./routes/users";
import usageRoutes from "./routes/usage";
import billingRoutes from "./routes/billing";
import paystackRoutes from "./routes/paystack";
import aiRoutes from "./routes/ai";
import devopsRoutes from "./routes/devops";
import securityRoutes from "./routes/security";
import teamRoutes from "./routes/teams";
import adminRoutes from "./routes/admin";
import worldModelRoutes from "./routes/world-model";
import worldIntelligenceRoutes from "./routes/world-model-intelligence";
import roboticsRoutes from "./routes/robotics";
import worldModelTelemetryStreamRoutes from "./routes/world-model-telemetry-stream";
import omniCommandRoutes from "./routes/omni-command";
import omniWorkspaceRoutes from "./routes/omni-workspaces";
import omniTaskRoutes from "./routes/omni-tasks";
import omniProjectsRoutes from "./routes/omni-projects";
import marketingRoutes from "./routes/marketing";
import marketingTelemetryRoutes from "./routes/marketing-telemetry";
import marketingIntelligenceRoutes from "./routes/marketing-intelligence";
import beefreeRoutes from "./routes/beefree";
import autonomousOpsRoutes from "./routes/autonomous-ops";
import aiAgentsRoutes from "./routes/ai-agents";
import errorReportingRoutes from "./routes/error-reporting";
import operationsRoutes from "./routes/operations";
import rentalRoutes from "./routes/rental";
import farmRoutes from "./routes/farm";
import knowledgeRoutes from "./routes/knowledge";
import mcpRoutes from "./routes/mcp";
import labVoiceRoutes from "./routes/lab-voice";
import bqRemoteRoutes from "./routes/bq-remote";
import e2bRoutes from "./routes/e2b";
import { apiVersionMiddleware } from "./lib/middleware/api-version.middleware";
import { edgeAuthMiddleware } from "./lib/middleware/edge-auth";
import { httpMetricsMiddleware } from "./lib/metrics/http-metrics";
import metricsRoutes from "./routes/metrics";
import { evidenceIngestQueue } from "./lib/services/evidence/evidence-ingest-queue";
import { setCircuitEvidenceSink } from "./ai/providers/circuit-breaker";
import { normalizeCircuitTransition } from "./lib/services/evidence/runtime-event.service";
import { enqueueRuntimeEvents } from "./lib/services/evidence/evidence-ingest-queue";
import { monitoringService } from "./lib/monitoring/monitoring.service";
import { setupSwagger } from "./lib/docs/swagger";
import { connectDatabase, disconnectDatabase } from "./lib/database";
import { createRedisClient, disconnectRedis } from "./lib/redis";
import { aiService } from "./lib/services/ai.service";
import { securityService } from "./lib/services/security.service";
import { securityCronService } from "./lib/services/security-cron.service";
import { initializeDeploymentWebSocket } from "./lib/services/deployment-websocket.service";
import { syncPinnedProjects } from "./lib/services/github-pinned.service";
import { startWorldModelMaintenanceScheduler } from "./lib/services/world-model-maintenance.service";
import { registerMarketingWebhookListener } from "./lib/marketing/github-marketing.service";
import { initializeTelemetryWebSocket } from "./lib/services/telemetry-websocket.service";
import { initializeSecurityWebSocket } from "./lib/services/security-websocket.service";
import { initializeTeamActivityWebSocket } from "./lib/services/team-activity.websocket";
import { initializeAIWebSocket } from "./lib/services/ai-websocket.service";

// Feature‑flag Cloud Functions vs local Express server
// -------------------------------------------------------------------
// In Firebase Functions environment, the `api` function (defined per‑route under
// server/functions/) will be auto‑deployed by the Firebase CLI.
// When running locally via `npm run start` the Express app uses the same
// handlers to keep parity.
//
// -------------------------------------------------------------------
const isFirebaseEnvironment = !!(
  process.env.FUNCTION_TARGET ||
  process.env.FUNCTIONS_EMULATOR ||
  process.env.FUNCTIONS_CONTROL_API ||
  process.env.FUNCTIONS_MANIFEST_OUTPUT_PATH ||
  process.env.K_SERVICE ||
  process.env.FIREBASE_CONFIG ||
  process.env.FUNCTIONS_ANALYSIS ||
  process.env.X_GOOGLE_ENTRY_POINT
);

if (!isFirebaseEnvironment) {
  dotenv.config();
}

// Enforce environment validation at startup
validateEnv();

export function createServer(): express.Application {
  const app = express();

  app.use(compression());

  // Lazy infrastructure initialization for Firebase Functions (Invariant #3)
  app.use((_req, _res, next) => {
    const isFirebaseFunction = process.env.FUNCTIONS_EMULATOR === "true" || !!process.env.FUNCTION_TARGET;
    if (isFirebaseFunction) {
      initializeInfrastructure().catch(err => {
        logger.error('Infrastructure initialization failed in middleware', { error: err instanceof Error ? err.message : err });
      });
    }
    next();
  });

  // Security middleware
  //
  // CSP is environment-specific. Production receives the full, explicit policy
  // from `applyProductionSecurity()` further down, while the local Vite dev
  // server needs CSP relaxed (HMR injects inline/eval scripts). Previously this
  // `contentSecurityPolicy: false` helmet ran for EVERY environment, so the
  // relaxed dev configuration was also applied in production and the hardened
  // policy was not the single source of truth. Scope the relaxed instance to
  // non-production so `applyProductionSecurity()` alone owns production CSP.
  if (process.env.NODE_ENV !== "production") {
    app.use(helmet({
      contentSecurityPolicy: false, // Disabled for local development / Vite
      crossOriginEmbedderPolicy: false,
    }));
  }

  // Trust reverse proxy (Cloud Run, Firebase Hosting, Google Cloud Load Balancer)
  app.set("trust proxy", 1);

  if (process.env.NODE_ENV === "production" && process.env.SENTRY_DSN) {
    initializeSentry(app);
  }

  if (process.env.NODE_ENV === "production") {
    applyProductionSecurity(app);
  } else {
    app.use(
      cors({
        origin: process.env.FRONTEND_URL || "http://localhost:8080",
        credentials: true,
      })
    );
  }

  app.set("json replacer", (_key: string, value: unknown) =>
    typeof value === "bigint" ? value.toString() : value
  );

  app.use(
    express.json({
      limit: "10mb",
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: "10mb" }));
  app.use(cookieParser());
  app.use(requestContext);
  // R20: HTTP request metrics — in-memory only, never blocks (R26).
  app.use(httpMetricsMiddleware);
  app.use(requestLogger);
  app.use(apiVersionMiddleware);
  // Edge→API shared-secret gate (REQ-SEC-035): no-op unless
  // EDGE_SHARED_SECRET is configured; when set, every /api/* request must
  // carry the X-Feex-Edge-Auth header injected by Caddy.
  app.use(edgeAuthMiddleware);
  app.use("/uploads", express.static("uploads"));

  // Request-time env enforcement for the Firebase Functions deployment: the
  // `api` export is created at import time (analysis-safe, no validation), so
  // the first real request — when runtime env IS provisioned — validates the
  // schema and fails with the missing-var message instead of boot-looping or
  // silently misbehaving. The CLI analyzer never reaches these routes (its own
  // server only requests /__/functions.yaml while discovering exports).
  app.use((_req, _res, next) => {
    try {
      requireValidEnv();
      next();
    } catch (err) {
      next(err);
    }
  });

  app.get("/health", handleHealthCheck);
  app.get("/health/ready", handleReadinessCheck);
  app.get("/health/live", handleLivenessCheck);
  // R28: /health/metrics stays the JSON process-health probe; GET /metrics
  // (mounted below) is the canonical Prometheus exposition target.
  app.get("/health/metrics", handleMetrics);
  app.get("/health/capabilities", handleCapabilitiesCheck);

  // R19/R43: canonical Prometheus endpoint — bearer-auth'd, mounted at the
  // root (outside /api, outside worldModelRoutes) BEFORE the /api 404
  // catch-all. Caddy returns 404 for public /metrics; scrapes reach the
  // alloc directly inside the cluster network.
  app.use("/metrics", metricsRoutes);

  app.use("/api/demo", handleDemo);
  app.use("/api/chat", handleChat);
  app.post("/api/analytics/performance", handlePerformanceMetrics);

  // Firebase Auth is the single source of truth for identity; the mock-auth
  // router and its dedicated JWT secrets were removed.
  app.use("/api/auth", authRoutes);
  app.use("/api/users", userRoutes);
  app.use("/api/usage", usageRoutes);
  app.use("/api/billing", billingRoutes);
  app.use("/api/subscriptions", subscriptionRoutes);
  app.use("/api/paystack", paystackRoutes);
  app.use("/api/bq-remote", bqRemoteRoutes);
  app.use("/api/e2b", e2bRoutes);

  app.use("/api/ai", aiRoutes);
  app.use("/api/devops", devopsRoutes);
  app.use("/api/security", securityRoutes);
  app.use("/api/teams", teamRoutes);
  app.use("/api/admin", adminRoutes);

  // World Model family: register specific sub-paths BEFORE the parent
  // prefix (same pattern as the marketing family below) so the
  // intelligence / omni-command / telemetry sub-routers are never shadowed
  // by the /api/world-model router.
  app.use("/api/world-model/intelligence", worldIntelligenceRoutes);
  app.use("/api/world-model/omni-command", omniCommandRoutes);
  app.use("/api/omni/workspaces", omniWorkspaceRoutes);
  app.use("/api/omni/tasks", omniTaskRoutes);
  app.use("/api/omni/projects", omniProjectsRoutes);
  // Canonical WorldModelEvent SSE telemetry stream for the Feex Sovereign Engine HUD.
  // Mounted as a dedicated sub-router so it is reachable without auth and never
  // blocked by the blanket marketing middleware (same pattern as /omni-command).
  app.use("/api/world-model/telemetry", worldModelTelemetryStreamRoutes);
  app.use("/api/world-model", worldModelRoutes);
  app.use("/api/robotics", roboticsRoutes);
  // SORL lab voice proxy (ElevenLabs TTS + Deepgram token) — public landing
  // surface, provider keys stay server-side, fail-closed 503 when unset.
  app.use("/api/lab/voice", labVoiceRoutes);
  // Mount sub-routers BEFORE the /api/marketing router: Express runs middleware
  // in registration order, and marketingRoutes applies a blanket authMiddleware
  // at the /api/marketing prefix. Mounting the sub-paths first keeps them
  // reachable (public ingestion for telemetry, dedicated auth for intelligence)
  // instead of being shadowed by that blanket middleware.
  app.use("/api/marketing/telemetry", marketingTelemetryRoutes);
  app.use("/api/marketing/intelligence", marketingIntelligenceRoutes);
  app.use("/api/marketing", marketingRoutes);
  app.use("/api/beefree", beefreeRoutes);
  app.use("/api/autonomous-ops", autonomousOpsRoutes);
  app.use("/api/ai-agents", aiAgentsRoutes);
  app.use("/api/operations", operationsRoutes);
  app.use("/api/rental", rentalRoutes);
  app.use("/api/farm", farmRoutes);
  app.use("/api/knowledge", knowledgeRoutes);
  app.use("/api/mcp", mcpRoutes);
  app.use("/api/errors", errorReportingRoutes);

  // API documentation — available in dev always, in prod only if ENABLE_DOCS=true
  // Accessible at GET /api/docs  (Swagger UI)
  //              GET /api/docs/spec.json  (raw OpenAPI JSON)
  setupSwagger(app);

  if (process.env.NODE_ENV === "production" && process.env.SENTRY_DSN) {
    setupSentryErrorHandler(app);
  }

  app.get("/api/ping", (req, res) =>
    sendOk(req, res, {
      message: "Hello from FeexSystems Living Intelligence Platform!",
      timestamp: new Date().toISOString(),
      version: "2.0.0",
      ecosystem: "FEEXSYSTEMS",
    })
  );

  if (process.env.NODE_ENV === "production") {
    const spaPath = path.resolve(process.cwd(), "dist", "spa");
    app.use(express.static(spaPath));
    app.use((req, res, next) => {
      if (req.originalUrl.startsWith("/api/")) return next();
      res.sendFile(path.join(spaPath, "index.html"));
    });
  }

  app.use("/api", (req, res) =>
    sendError(req, res, 404, {
      code: "API_ENDPOINT_NOT_FOUND",
      message: "API endpoint not found",
      details: { type: "NOT_FOUND_ERROR" },
    })
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createServer();

export const api = onRequest({ cors: true, region: "us-central1", invoker: "public" }, app);

let isInfrastructureInitialized = false;

export async function initializeInfrastructure() {
  if (isInfrastructureInitialized) return;
  isInfrastructureInitialized = true;

  logger.info("Initializing infrastructure...");
  requireValidEnv();
  try {
    connectDatabase().catch((err) => {
      logger.warn("Database connection deferred during startup", { reason: err instanceof Error ? err.message : err });
    });

    syncPinnedProjects()
      .then((projects) => logger.info(`World Model synchronized pinned GitHub projects`, { count: projects.length }))
      .catch((error) => logger.warn("GitHub World Model sync skipped", { reason: error instanceof Error ? error.message : error }));

    try {
      createRedisClient();
    } catch (err) {
      logger.warn("Redis initialization deferred", { reason: err instanceof Error ? err.message : err });
    }

    aiService.initialize().catch((err) => logger.warn("AI Service init deferred", { reason: err }));
    securityService.initialize().catch((err) => logger.warn("Security Service init deferred", { reason: err }));
    securityCronService.initialize().catch((err) => logger.warn("Security Cron init deferred", { reason: err }));

    try {
      startWorldModelMaintenanceScheduler();
    } catch (e) {
      logger.warn("World Model maintenance scheduler skipped", { reason: e });
    }

    registerMarketingWebhookListener();

    // Non-blocking APM initialization (invariant #3)
    setImmediate(() => {
      try { monitoringService.initialize(); } catch { /* graceful degradation */ }
    });

    // Serverless degradation notice: under Cloud Functions / Cloud Run the
    // standalone HTTP listener (startServer) never runs, so the WebSocket
    // services, node-cron schedules, and Bull queue workers wired there are
    // inactive. Request-scoped paths (SSE telemetry, REST routes) still work.
    if (process.env.FUNCTION_TARGET || process.env.K_SERVICE || process.env.FIREBASE_CONFIG) {
      logger.warn(
        "Serverless runtime detected: deployment/security/team/AI WebSockets, " +
        "node-cron schedules, and Bull queue workers are NOT active in this " +
        "environment (they require the always-on startServer() path)."
      );
    }

    logger.info("Infrastructure initialized successfully");
  } catch (error) {
    logger.error("Infrastructure initialization failed", { error });
    throw error;
  }
}

export async function startServer(options?: { deferInfraInit?: boolean }) {
  const port = process.env.APP_PORT || process.env.PORT || 3001;
  if (options?.deferInfraInit) {
    // Non-blocking invariant: start listening first so health probes succeed
    // immediately, while database/Redis/AI/GitHub sync initialize in background.
    initializeInfrastructure().catch((err) => {
      logger.warn("Infrastructure background initialization warning", {
        error: err instanceof Error ? err.message : err,
      });
    });
  } else {
    await initializeInfrastructure();
  }
  const httpServer = createHttpServer(app);
  try {
    initializeDeploymentWebSocket(httpServer);
    initializeTelemetryWebSocket(httpServer);
    initializeSecurityWebSocket(httpServer);
    initializeTeamActivityWebSocket(httpServer);
    initializeAIWebSocket(httpServer);
  } catch (wsErr) {
    logger.warn("WebSocket deployment/telemetry init skipped", { error: wsErr instanceof Error ? wsErr.message : wsErr });
  }
  httpServer.listen(port, () => {
    logger.info(`Server running`, { port, env: process.env.NODE_ENV });
    logger.info(`Health check: http://localhost:${port}/health`);
    logger.info(`API ping: http://localhost:${port}/api/ping`);
    logger.info(`World Model API: http://localhost:${port}/api/world-model/projects`);
    logger.info(`Omni-Command: http://localhost:${port}/api/world-model/omni-command`);
  });

  // Runtime observability workers — started ONLY on the persistent path
  // (never in createServer()/serverless, mirroring bullQueueWorkers). Both
  // are wrapped so observability can never block readiness (AGENTS.md #8).
  try {
    setCircuitEvidenceSink((transition) => {
      enqueueRuntimeEvents([normalizeCircuitTransition(transition)]);
    });
    evidenceIngestQueue.start();
  } catch (obsErr) {
    logger.warn("Runtime observability init skipped", {
      error: obsErr instanceof Error ? obsErr.message : obsErr,
    });
  }

  return httpServer;
}

// Detect whether this module was executed directly (e.g. `node dist/server/index.js`)
// rather than imported (e.g. by the Vite dev middleware or a test).
// Comparing import.meta.url to a hand-built `file://` string is unreliable on
// Windows because import.meta.url is URL-encoded (spaces -> %20) and uses three
// slashes, while process.argv[1] is a raw OS path. fileURLToPath + path.resolve
// normalizes both sides into comparable filesystem paths.
function isMainModule(): boolean {
  if (
    process.env.FUNCTION_TARGET ||
    process.env.K_SERVICE ||
    process.env.FIREBASE_CONFIG ||
    process.env.FUNCTIONS_EMULATOR ||
    process.env.X_GOOGLE_ENTRY_POINT
  ) {
    return false;
  }
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(entry);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  startServer().catch(err => {
    logger.error('Server startup failed', { error: err instanceof Error ? err.message : err });
    process.exit(1);
  });

  const gracefulShutdown = async () => {
    logger.info("SIGTERM/SIGINT received. Shutting down gracefully...");
    evidenceIngestQueue.stop();
    await disconnectDatabase();
    await disconnectRedis();
    process.exit(0);
  };

  process.on("SIGTERM", gracefulShutdown);
  process.on("SIGINT", gracefulShutdown);
}
