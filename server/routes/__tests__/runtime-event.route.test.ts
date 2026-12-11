/** @vitest-environment node */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import express, { NextFunction, Request, Response } from "express";
import { createHmac } from "node:crypto";
import worldModelRoutes from "../world-model.js";

// Same mock surface as server/test/routes/world-model.test.ts — the router
// pulls in retrieval/LLM services we don't exercise here.
vi.mock("../../lib/services/github-pinned.service.js", () => ({
  getPinnedWorldModelProjects: vi.fn(),
  getWorldModelGraph: vi.fn(),
  getAllProjectsEvidenceSummary: vi.fn(),
  getArtifactContent: vi.fn(),
  getProjectEvidence: vi.fn(),
  retrieveWorld: vi.fn(),
  processWebhook: vi.fn(),
  verifyGitHubSignature: vi.fn(),
  syncPinnedProjects: vi.fn(),
  verifyRepositoryCommit: vi.fn(),
}));
vi.mock("../../lib/services/hybrid-retrieval.service.js", () => ({
  retrieveWorldHybrid: vi.fn(),
}));
vi.mock("../../lib/services/embedding.service.js", () => ({
  reindexWorldModelEmbeddings: vi.fn(),
  ensureEmbeddingTables: vi.fn(),
}));
vi.mock("../../lib/services/temporal-reconstruction.service.js", () => ({
  reconstructProjectState: vi.fn(),
  listProjectEvents: vi.fn(),
}));
vi.mock("../../lib/services/webhook-provisioning.service.js", () => ({
  provisionWebhooksForWorldModel: vi.fn(),
  createOrUpdateWorldModelWebhook: vi.fn(),
  listRepoWebhooks: vi.fn(),
  getConfiguredWebhookUrl: vi.fn(),
}));
vi.mock("../../lib/services/world-model-maintenance.service.js", () => ({
  runWorldModelMaintenance: vi.fn(),
  getLastMaintenanceReport: vi.fn(),
  isMaintenanceRunning: vi.fn(),
}));
vi.mock("../../lib/services/gemini.service.js", () => ({
  geminiService: { generateInteractiveResponse: vi.fn() },
}));
vi.mock("../../lib/services/llm-grounded.service.js", () => ({
  generateGroundedAnswer: vi.fn(),
  getLlmProviderStatus: vi.fn(),
}));
vi.mock("../../lib/middleware/auth.middleware.js", () => ({
  authMiddleware: vi.fn((_req: any, _res: any, next: any) => next()),
  authorize: () => (_req: any, _res: any, next: any) => next(),
  optionalAuthenticate: vi.fn((_req: any, _res: any, next: any) => next()),
}));

// Rate limiter passthrough unless the test opts into a 429 via header.
vi.mock("../../lib/middleware/production-security.js", () => ({
  hardQueryRateLimiter: (req: Request, res: Response, next: NextFunction) => {
    if (req.headers["x-test-force-429"]) {
      return res.status(429).json({ success: false, error: "rate_limited" });
    }
    next();
  },
}));

import { evidenceIngestQueue } from "../../lib/services/evidence/evidence-ingest-queue";

const SECRET = "route-test-secret";
const PATH = "/api/world-model/evidence/runtime-event";

function validEvent(i = 0) {
  return {
    eventId: `route-test-event-${i}-abcdefgh`,
    sourceSystem: "nomad",
    eventType: "alloc-placed",
    occurredAt: new Date().toISOString(),
    sourceRef: "alloc-1",
    metadata: { jobId: "feex-core" },
  };
}

function signedPost(app: express.Express, body: unknown, secret = SECRET) {
  const raw = JSON.stringify(body);
  const sig = createHmac("sha256", secret).update(raw).digest("hex");
  return request(app)
    .post(PATH)
    .set("Content-Type", "application/json")
    .set("x-feex-evidence-signature", sig)
    .send(raw);
}

const app = express();
app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
    },
  })
);
app.use("/api/world-model", worldModelRoutes);

describe("POST /api/world-model/evidence/runtime-event", () => {
  const prevSecret = process.env.WORLD_MODEL_EVIDENCE_SECRET;

  beforeEach(() => {
    process.env.WORLD_MODEL_EVIDENCE_SECRET = SECRET;
    vi.spyOn(evidenceIngestQueue, "enqueue").mockReturnValue(true);
  });

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.WORLD_MODEL_EVIDENCE_SECRET;
    else process.env.WORLD_MODEL_EVIDENCE_SECRET = prevSecret;
    vi.restoreAllMocks();
  });

  it("returns 503 when WORLD_MODEL_EVIDENCE_SECRET is unset", async () => {
    delete process.env.WORLD_MODEL_EVIDENCE_SECRET;
    const res = await request(app)
      .post(PATH)
      .set("Content-Type", "application/json")
      .set("x-feex-evidence-signature", "whatever")
      .send(JSON.stringify({ events: [validEvent()] }));
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/not configured/i);
    expect(evidenceIngestQueue.enqueue).not.toHaveBeenCalled();
  });

  it("returns 401 on a missing signature", async () => {
    const res = await request(app)
      .post(PATH)
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ events: [validEvent()] }));
    expect(res.status).toBe(401);
  });

  it("returns 401 on a bad signature", async () => {
    const res = await request(app)
      .post(PATH)
      .set("Content-Type", "application/json")
      .set("x-feex-evidence-signature", "deadbeef".repeat(8))
      .send(JSON.stringify({ events: [validEvent()] }));
    expect(res.status).toBe(401);
  });

  it("returns 401 when signed with the wrong secret", async () => {
    const res = await signedPost(app, { events: [validEvent()] }, "wrong-secret");
    expect(res.status).toBe(401);
  });

  it("returns 400 with issues on schema violation", async () => {
    const bad = { events: [{ eventId: "short", sourceSystem: "kubernetes", eventType: "x" }] };
    const res = await signedPost(app, bad);
    expect(res.status).toBe(400);
    expect(res.body.issues).toBeDefined();
    expect(evidenceIngestQueue.enqueue).not.toHaveBeenCalled();
  });

  it("returns 400 on oversized batch (>100 events)", async () => {
    const events = Array.from({ length: 101 }, (_, i) => ({
      ...validEvent(i),
      eventId: `route-test-event-${i}-abcdefgh`.slice(0, 60),
    }));
    const res = await signedPost(app, { events });
    expect(res.status).toBe(400);
  });

  it("returns 202 and enqueues on a valid signed batch", async () => {
    const res = await signedPost(app, { events: [validEvent(), validEvent(1)] });
    expect(res.status).toBe(202);
    expect(res.body.data.accepted).toBe(true);
    expect(res.body.data.queued).toBe(true);
    expect(evidenceIngestQueue.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "runtime-events",
        payload: expect.objectContaining({ events: expect.any(Array) }),
      })
    );
  });

  it("returns 429 when the rate limiter rejects", async () => {
    const body = { events: [validEvent()] };
    const raw = JSON.stringify(body);
    const sig = createHmac("sha256", SECRET).update(raw).digest("hex");
    const res = await request(app)
      .post(PATH)
      .set("Content-Type", "application/json")
      .set("x-feex-evidence-signature", sig)
      .set("x-test-force-429", "1")
      .send(raw);
    expect(res.status).toBe(429);
    expect(evidenceIngestQueue.enqueue).not.toHaveBeenCalled();
  });
});
