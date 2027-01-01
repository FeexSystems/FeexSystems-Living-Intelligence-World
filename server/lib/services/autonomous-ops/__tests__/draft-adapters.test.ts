/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { prismaMock } from "@server/test/prisma-mock";

vi.mock("../../../middleware/auth.middleware", () => ({
  authMiddleware: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = {
      id: "admin-1",
      email: "admin@feex.test",
      role: "ADMIN" as never,
    } as typeof req.user;
    next();
  },
}));

vi.mock("../../../middleware/tenant-key.middleware", () => ({
  resolveTenantKey: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.tenantKey = "t1";
    next();
  },
}));

import { createAutonomousOpsRouter } from "../../../../routes/autonomous-ops";
import {
  DraftAdapterPolicyError,
  executeDraftMarketingBrief,
  executeDraftPrProposal,
  type DraftPrTransport,
} from "../draft-adapters";
import { evaluateAutonomousPolicy } from "../policy-engine";

const NOW = new Date("2027-01-01T00:00:00Z");

describe("draft-adapters (S4.1 opt-in R2 draft-only)", () => {
  it("draft-marketing-brief fails closed without allowDraftWrite, reviewer separation, scope, or draft-only state", async () => {
    const baseCtx = {
      tenantId: "t1",
      taskId: "task-mb-1",
      runId: "run-mb-1",
      agentId: "F4",
      reviewerId: "F3",
      idempotencyKey: "brief-key-1",
      db: prismaMock,
      now: NOW,
    };

    await expect(
      executeDraftMarketingBrief({ ...baseCtx, input: { title: "Launch Brief" } }),
    ).rejects.toMatchObject({ code: "DRAFT_OPT_IN_REQUIRED" });

    await expect(
      executeDraftMarketingBrief({
        ...baseCtx,
        reviewerId: "F4",
        input: { allowDraftWrite: true, title: "Launch Brief" },
      }),
    ).rejects.toMatchObject({ code: "SELF_REVIEW_FORBIDDEN" });

    await expect(
      executeDraftMarketingBrief({
        ...baseCtx,
        input: { allowDraftWrite: true },
      }),
    ).rejects.toMatchObject({ code: "MISSING_REQUIRED_SCOPE" });

    for (const badInput of [
      { allowDraftWrite: true, title: "Bad", state: "PUBLISHED" },
      { allowDraftWrite: true, title: "Bad", publish: true },
      { allowDraftWrite: true, title: "Bad", send: true },
    ]) {
      await expect(
        executeDraftMarketingBrief({ ...baseCtx, input: badInput }),
      ).rejects.toBeInstanceOf(DraftAdapterPolicyError);
      await expect(
        executeDraftMarketingBrief({ ...baseCtx, input: badInput }),
      ).rejects.toMatchObject({ code: "DRAFT_ONLY_VIOLATION" });
    }
  });

  it("draft-marketing-brief records uncertainty when 0 verified claims exist, grounds verified claims, and deduplicates idempotently", async () => {
    const emptyOut = await executeDraftMarketingBrief({
      tenantId: "t1",
      taskId: "task-mb-empty",
      runId: "run-mb-empty",
      agentId: "F4",
      reviewerId: "F3",
      idempotencyKey: "brief-empty-1",
      input: { allowDraftWrite: true, title: "No Claims Brief" },
      db: prismaMock,
      now: NOW,
    });
    expect(emptyOut.metrics.uncertaintyFlag).toBe(true);
    expect(emptyOut.metrics.state).toBe("DRAFT");
    expect(emptyOut.metrics.published).toBe(false);
    expect(emptyOut.metrics.sent).toBe(false);
    expect(emptyOut.metrics.deduplicated).toBe(false);

    const product = await prismaMock.marketingProduct.create({
      data: { id: "mp-s4", name: "Control Plane" },
    });
    await prismaMock.marketingClaim.create({
      data: {
        id: "mc-s4-verified",
        productId: product.id,
        statement: "All autonomous ops default to AUTONOMOUS_OPS_ENABLED=false.",
        isVerified: true,
      },
    });

    const first = await executeDraftMarketingBrief({
      tenantId: "t1",
      taskId: "task-mb-2",
      runId: "run-mb-2",
      agentId: "F4",
      reviewerId: "F3",
      idempotencyKey: "brief-idem-1",
      input: {
        allowDraftWrite: true,
        title: "Verified Brief",
        topic: "Release Readiness",
      },
      db: prismaMock,
      now: NOW,
    });
    expect(first.metrics.verifiedClaimCount).toBe(1);
    expect(first.metrics.uncertaintyFlag).toBe(false);
    expect(first.metrics.deduplicated).toBe(false);
    expect(first.outputDigest).toMatch(/^[a-f0-9]{64}$/);

    const second = await executeDraftMarketingBrief({
      tenantId: "t1",
      taskId: "task-mb-3",
      runId: "run-mb-3",
      agentId: "F4",
      reviewerId: "F3",
      idempotencyKey: "brief-idem-1",
      input: {
        allowDraftWrite: true,
        title: "Verified Brief",
      },
      db: prismaMock,
      now: NOW,
    });
    expect(second.metrics.deduplicated).toBe(true);

    const rows = await prismaMock.marketingContentAsset.findMany({
      where: { type: "autonomous-draft-brief" },
    });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.state === "DRAFT")).toBe(true);
  });

  it("draft-pr-proposal blocks missing opt-in, self-review, missing scope, protected branches, and merge flags", async () => {
    const spyTransport: DraftPrTransport = {
      createDraftProposal: vi.fn(async (payload) => ({
        packetId: payload.packetId,
        headBranch: payload.headBranch,
        baseBranch: payload.baseBranch,
        title: payload.title,
        reviewerId: payload.reviewerId,
        draft: true,
        merged: false,
        published: false,
      })),
    };

    const baseCtx = {
      tenantId: "t1",
      taskId: "task-pr-1",
      runId: "run-pr-1",
      agentId: "A2",
      reviewerId: "E1",
      idempotencyKey: "pr-key-1",
      db: prismaMock,
      now: NOW,
    };

    await expect(
      executeDraftPrProposal(
        {
          ...baseCtx,
          input: { title: "Draft", branchName: "feat/draft-docs", summary: "Notes" },
        },
        spyTransport,
      ),
    ).rejects.toMatchObject({ code: "DRAFT_OPT_IN_REQUIRED" });

    await expect(
      executeDraftPrProposal(
        {
          ...baseCtx,
          reviewerId: "A2",
          input: {
            allowDraftWrite: true,
            title: "Draft",
            branchName: "feat/draft-docs",
            summary: "Notes",
          },
        },
        spyTransport,
      ),
    ).rejects.toMatchObject({ code: "SELF_REVIEW_FORBIDDEN" });

    await expect(
      executeDraftPrProposal(
        {
          ...baseCtx,
          input: { allowDraftWrite: true, title: "Draft" },
        },
        spyTransport,
      ),
    ).rejects.toMatchObject({ code: "MISSING_REQUIRED_SCOPE" });

    for (const protectedBranch of ["main", "master", "release/v1.0"]) {
      await expect(
        executeDraftPrProposal(
          {
            ...baseCtx,
            input: {
              allowDraftWrite: true,
              title: "Draft",
              branchName: protectedBranch,
              summary: "Notes",
            },
          },
          spyTransport,
        ),
      ).rejects.toMatchObject({ code: "PROTECTED_BRANCH_FORBIDDEN" });
    }

    for (const badInput of [
      { allowDraftWrite: true, title: "D", branchName: "feat/x", summary: "S", draft: false },
      { allowDraftWrite: true, title: "D", branchName: "feat/x", summary: "S", merge: true },
      { allowDraftWrite: true, title: "D", branchName: "feat/x", summary: "S", autoMerge: true },
    ]) {
      await expect(
        executeDraftPrProposal({ ...baseCtx, input: badInput }, spyTransport),
      ).rejects.toMatchObject({ code: "DRAFT_ONLY_VIOLATION" });
    }

    expect(spyTransport.createDraftProposal).not.toHaveBeenCalled();

    const valid = await executeDraftPrProposal(
      {
        ...baseCtx,
        input: {
          allowDraftWrite: true,
          title: "Add audit summary",
          branchName: "feat/audit-draft",
          baseBranch: "main",
          summary: "Draft documentation refresh.",
        },
      },
      spyTransport,
    );
    expect(valid.metrics.draft).toBe(true);
    expect(valid.metrics.merged).toBe(false);
    expect(valid.metrics.published).toBe(false);
    expect(valid.outputDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(spyTransport.createDraftProposal).toHaveBeenCalledTimes(1);
  });

  it("enforces R2_DRAFTS_DISABLED in PolicyEngine and schedule routes until opted in", async () => {
    const denied = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        callerRole: "ADMIN",
        playbookKey: "draft-marketing-brief",
        agentId: "F4",
        reviewerId: "F3",
        riskClass: "R2_REVERSIBLE_WRITE",
        ownedPaths: ["client/landing/"],
        allowedTools: ["marketing.create_draft_brief"],
        estimatedCostUsd: 0.05,
        actionDigest: "a".repeat(64),
        now: NOW,
      },
      { db: prismaMock, autonomousOpsEnabled: true, r2DraftsEnabled: false },
    );
    expect(denied.allowed).toBe(false);
    expect(denied.code).toBe("R2_DRAFTS_DISABLED");

    const allowed = await evaluateAutonomousPolicy(
      {
        tenantId: "t1",
        callerRole: "ADMIN",
        playbookKey: "draft-marketing-brief",
        agentId: "F4",
        reviewerId: "F3",
        riskClass: "R2_REVERSIBLE_WRITE",
        ownedPaths: ["client/landing/"],
        allowedTools: ["marketing.create_draft_brief"],
        estimatedCostUsd: 0.05,
        actionDigest: "a".repeat(64),
        now: NOW,
      },
      { db: prismaMock, autonomousOpsEnabled: true, r2DraftsEnabled: true },
    );
    expect(allowed.allowed).toBe(true);
    expect(allowed.code).toBe("ALLOWED");

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: "admin-1", email: "admin@feex.test", role: "ADMIN" } as typeof req.user;
      req.tenantKey = "t1";
      next();
    });
    let r2Flag = false;
    app.use(
      "/api/autonomous-ops",
      createAutonomousOpsRouter({
        db: prismaMock,
        autonomousOpsEnabled: () => true,
        r2DraftsEnabled: () => r2Flag,
      }),
    );

    const scheduleBody = {
      name: "Weekly draft brief",
      playbookKey: "draft-marketing-brief",
      agentId: "F4",
      reviewerId: "F3",
      cronExpression: "0 7 * * 1",
      riskClass: "R2_REVERSIBLE_WRITE",
      ownedPaths: ["client/landing/"],
      allowedTools: ["marketing.create_draft_brief"],
      inputTemplate: {},
    };

    const disabledRes = await request(app)
      .post("/api/autonomous-ops/schedules")
      .send(scheduleBody);
    expect(disabledRes.status).toBe(403);
    expect(disabledRes.body.error.code).toBe("R2_DRAFTS_DISABLED");

    r2Flag = true;
    const missingOptInRes = await request(app)
      .post("/api/autonomous-ops/schedules")
      .send(scheduleBody);
    expect(missingOptInRes.status).toBe(400);
    expect(missingOptInRes.body.error.code).toBe("DRAFT_OPT_IN_REQUIRED");

    const createdRes = await request(app)
      .post("/api/autonomous-ops/schedules")
      .send({
        ...scheduleBody,
        inputTemplate: { allowDraftWrite: true, title: "Weekly Digest" },
      });
    expect(createdRes.status).toBe(201);
    expect(createdRes.body.success).toBe(true);
  });
});
