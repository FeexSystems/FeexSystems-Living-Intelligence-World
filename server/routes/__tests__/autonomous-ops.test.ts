/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { prismaMock } from "@server/test/prisma-mock";

vi.mock("../../lib/middleware/auth.middleware", () => ({
  authMiddleware: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const auth = req.headers.authorization;
    if (auth === "Bearer admin-token") {
      req.user = {
        id: "admin-1",
        email: "admin@feexsystems.codes",
        firstName: "Admin",
        lastName: "One",
        role: "ADMIN" as never,
        emailVerified: true,
        profileImageUrl: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        lastLoginAt: null,
      };
      next();
      return;
    }
    if (auth === "Bearer user-token") {
      req.user = {
        id: "user-1",
        email: "user@feexsystems.codes",
        firstName: "User",
        lastName: "One",
        role: "USER" as never,
        emailVerified: true,
        profileImageUrl: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        lastLoginAt: null,
      };
      next();
      return;
    }
    res.status(401).json({
      success: false,
      error: { code: "UNAUTHORIZED", message: "Access token is required" },
    });
  },
}));

vi.mock("../../lib/middleware/tenant-key.middleware", () => ({
  resolveTenantKey: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.tenantKey = (req.headers["x-tenant-test"] as string | undefined) || "tenant-a";
    next();
  },
}));

import { createAutonomousOpsRouter } from "../autonomous-ops";

function buildApp(opts: { enabled?: boolean; enqueueFn?: (taskId: string) => Promise<boolean> } = {}) {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/autonomous-ops",
    createAutonomousOpsRouter({
      db: prismaMock,
      enqueueFn: opts.enqueueFn ?? vi.fn().mockResolvedValue(true),
      autonomousOpsEnabled: () => opts.enabled ?? false,
    }),
  );
  return app;
}

describe("/api/autonomous-ops routes", () => {
  it("rejects unauthenticated requests with 401 and non-admin mutations with 403", async () => {
    const app = buildApp();
    const unauth = await request(app).get("/api/autonomous-ops/overview");
    expect(unauth.status).toBe(401);
    expect(unauth.body.success).toBe(false);

    const forbiddenSchedule = await request(app)
      .post("/api/autonomous-ops/schedules")
      .set("Authorization", "Bearer user-token")
      .send({
        name: "Unauthorized",
        playbookKey: "repo-drift-scan",
        agentId: "A2",
        reviewerId: "A1",
        cronExpression: "0 2 * * *",
      });
    expect(forbiddenSchedule.status).toBe(403);
    expect(forbiddenSchedule.body.error.code).toBe("INSUFFICIENT_PRIVILEGES");

    const forbiddenKill = await request(app)
      .put("/api/autonomous-ops/kill-switches")
      .set("Authorization", "Bearer user-token")
      .send({ scope: "GLOBAL", targetId: "*", active: true });
    expect(forbiddenKill.status).toBe(403);
  });

  it("creates, lists, and patches schedules with strict tenant isolation", async () => {
    const app = buildApp();
    const createRes = await request(app)
      .post("/api/autonomous-ops/schedules")
      .set("Authorization", "Bearer admin-token")
      .set("x-tenant-test", "tenant-a")
      .send({
        name: "Nightly Repo Drift",
        playbookKey: "repo-drift-scan",
        agentId: "A2",
        reviewerId: "A1",
        cronExpression: "0 2 * * *",
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.success).toBe(true);
    expect(createRes.headers["cache-control"]).toBe("no-store");
    const scheduleId = createRes.body.data.schedule.id as string;

    // Cross-tenant patch returns 404
    const crossPatch = await request(app)
      .patch(`/api/autonomous-ops/schedules/${scheduleId}`)
      .set("Authorization", "Bearer admin-token")
      .set("x-tenant-test", "tenant-b")
      .send({ enabled: true });
    expect(crossPatch.status).toBe(404);

    // Same-tenant patch enables schedule and computes nextRunAt
    const ownPatch = await request(app)
      .patch(`/api/autonomous-ops/schedules/${scheduleId}`)
      .set("Authorization", "Bearer admin-token")
      .set("x-tenant-test", "tenant-a")
      .send({ enabled: true });
    expect(ownPatch.status).toBe(200);
    expect(ownPatch.body.data.schedule.enabled).toBe(true);
    expect(ownPatch.body.data.schedule.nextRunAt).toBeTruthy();

    const listRes = await request(app)
      .get("/api/autonomous-ops/schedules")
      .set("Authorization", "Bearer admin-token")
      .set("x-tenant-test", "tenant-a");
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.schedules).toHaveLength(1);
  });

  it("enforces approval digest matching, R4 rollbackPlan, and transitions approved tasks to QUEUED", async () => {
    const enqueueFn = vi.fn().mockResolvedValue(true);
    const app = buildApp({ enabled: true, enqueueFn });
    const digest = "a".repeat(64);

    const task = await prismaMock.autonomousTask.create({
      data: {
        tenantId: "tenant-a",
        idempotencyKey: "r3-app-1",
        playbookKey: "security-posture-digest",
        agentId: "E1",
        reviewerId: "E4",
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        status: "AWAITING_APPROVAL",
        objective: "Consequential security change",
        actionDigest: digest,
        createdBy: "admin-1",
      },
    });
    const approval = await prismaMock.agentApprovalRequest.create({
      data: {
        tenantId: "tenant-a",
        taskId: task.id,
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        actionDigest: digest,
        actionSummary: "Consequential security change",
        status: "PENDING",
        requestedBy: "admin-1",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    // Cross-tenant decide returns 404
    const crossDecide = await request(app)
      .post(`/api/autonomous-ops/approvals/${approval.id}/decide`)
      .set("Authorization", "Bearer admin-token")
      .set("x-tenant-test", "tenant-b")
      .send({
        decision: "APPROVED",
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        actionDigest: digest,
      });
    expect(crossDecide.status).toBe(404);

    // Digest mismatch returns 409
    const mismatch = await request(app)
      .post(`/api/autonomous-ops/approvals/${approval.id}/decide`)
      .set("Authorization", "Bearer admin-token")
      .set("x-tenant-test", "tenant-a")
      .send({
        decision: "APPROVED",
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        actionDigest: "b".repeat(64),
      });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error.code).toBe("APPROVAL_DIGEST_MISMATCH");

    // R4 approval without rollbackPlan fails 400
    const badR4 = await request(app)
      .post(`/api/autonomous-ops/approvals/${approval.id}/decide`)
      .set("Authorization", "Bearer admin-token")
      .set("x-tenant-test", "tenant-a")
      .send({
        decision: "APPROVED",
        riskClass: "R4_IRREVERSIBLE",
        actionDigest: digest,
      });
    expect(badR4.status).toBe(400);

    // Valid R3 approval queues task and enqueues job
    const approve = await request(app)
      .post(`/api/autonomous-ops/approvals/${approval.id}/decide`)
      .set("Authorization", "Bearer admin-token")
      .set("x-tenant-test", "tenant-a")
      .send({
        decision: "APPROVED",
        riskClass: "R3_CONSEQUENTIAL_WRITE",
        actionDigest: digest,
        note: "Verified exact digest",
      });
    expect(approve.status).toBe(200);
    expect(approve.body.data.approval.status).toBe("APPROVED");
    expect(approve.body.data.task.status).toBe("QUEUED");
    expect(enqueueFn).toHaveBeenCalledWith(task.id);
  });

  it("toggles kill-switches, upserts budgets, and serves overview envelope", async () => {
    const app = buildApp();

    const ks = await request(app)
      .put("/api/autonomous-ops/kill-switches")
      .set("Authorization", "Bearer admin-token")
      .send({ scope: "GLOBAL", targetId: "*", active: true, reason: "maintenance" });
    expect(ks.status).toBe(200);
    expect(ks.body.data.killSwitch.active).toBe(true);

    const budget = await request(app)
      .put("/api/autonomous-ops/budgets")
      .set("Authorization", "Bearer admin-token")
      .send({ scopeKey: "tenant", dailyCapUsd: 10, monthlyCapUsd: 100, maxConcurrent: 3 });
    expect(budget.status).toBe(200);
    expect(budget.body.data.budget.dailyCapUsd).toBe(10);

    const overview = await request(app)
      .get("/api/autonomous-ops/overview")
      .set("Authorization", "Bearer admin-token");
    expect(overview.status).toBe(200);
    expect(overview.body.success).toBe(true);
    expect(overview.body.data.enabled).toBe(false);
    expect(overview.body.data.r2DraftsEnabled).toBe(false);
    expect(overview.body.data.playbooks).toHaveLength(7);
    expect(overview.body.data.killSwitches).toHaveLength(1);
    expect(overview.body.data.budgets).toHaveLength(1);
  });
});
