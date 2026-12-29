/**
 * E2B Execution Fabric — HTTP surface (Phases 1–3).
 *
 *   GET  /api/e2b/health        — configuration diagnostic; never creates a sandbox
 *   POST /api/e2b/run           — run an allowlisted command profile in an isolated
 *                                 E2B sandbox. Body: { "profile": "<id>", "params"? }.
 *   POST /api/e2b/jobs          — persisted async job (Phase 2). Body adds
 *                                 optional "idempotencyKey".
 *   GET  /api/e2b/jobs          — list caller's jobs
 *   GET  /api/e2b/jobs/:id      — job status + bounded output
 *   POST /api/e2b/jobs/:id/cancel — cooperative cancel (kills live sandbox)
 *
 * Per docs/architecture/E2B_EXECUTION_FABRIC.md: authenticated, policy-gated,
 * allowlisted profiles only, bounded output, no secrets in the sandbox.
 * Repo profiles take only validated owner/repo + pinned 40-char SHA.
 */

import { Router, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { authMiddleware } from "../lib/middleware/auth.middleware";
import {
  e2bExecutionService,
  E2BNotConfiguredError,
  E2B_COMMAND_PROFILES,
  parseProfileParams,
} from "../lib/services/e2b-execution.service";
import { e2bJobService, E2BJobError } from "../lib/services/e2b-job.service";
import { sendOk, sendError } from "../lib/api-response";

const router = Router();

router.use(authMiddleware);

/** Sandbox creation is expensive and billed — bound request rate per client. */
const e2bRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  handler: (req, res) => {
    sendError(req, res, 429, "e2b rate limit exceeded");
  },
});

const runSchema = z
  .object({
    profile: z.string().min(1).max(64),
    params: z.record(z.string().max(64), z.string().max(256)).optional(),
  })
  .strict();

const submitJobSchema = z
  .object({
    profile: z.string().min(1).max(64),
    idempotencyKey: z.string().min(1).max(128).optional(),
    params: z.record(z.string().max(64), z.string().max(256)).optional(),
  })
  .strict();

/** Per-user in-flight guard: one sandbox task at a time (Phase 1 PoC scope). */
const inFlight = new Set<string>();

router.get("/health", (req, res) => {
  sendOk(req, res, e2bExecutionService.getConfigStatus());
});

router.post("/run", e2bRateLimiter, async (req: Request, res: Response) => {
  const parsed = runSchema.safeParse(req.body);
  if (!parsed.success) {
    sendError(req, res, 400, "body must be { profile: string }");
    return;
  }
  const { profile } = parsed.data;
  if (!E2B_COMMAND_PROFILES[profile]) {
    sendError(req, res, 400, {
      code: "UNKNOWN_COMMAND_PROFILE",
      message: `unknown command profile '${profile}'`,
      details: { allowed: Object.keys(E2B_COMMAND_PROFILES) },
    });
    return;
  }
  const params = parseProfileParams(profile, parsed.data.params);
  if (params === null) {
    sendError(req, res, 400, { code: "INVALID_PROFILE_PARAMS", message: `invalid params for profile '${profile}'` });
    return;
  }

  const userId = req.user?.id ?? "anonymous";
  if (inFlight.has(userId)) {
    sendError(req, res, 409, { code: "E2B_TASK_IN_FLIGHT", message: "a sandbox task is already in flight for this user" });
    return;
  }
  inFlight.add(userId);
  try {
    const result = await e2bExecutionService.runProfile(profile, { params });
    const httpStatus = result.status === "provider_error" ? 502 : 200;
    if (result.status === "succeeded") {
      sendOk(req, res, result);
    } else {
      sendError(req, res, httpStatus, {
        code: `E2B_RUN_${result.status.toUpperCase()}`,
        message: result.error ?? `Sandbox task ended with status '${result.status}'`,
        details: { result },
      });
    }
  } catch (err) {
    if (err instanceof E2BNotConfiguredError) {
      sendError(req, res, 503, err.message);
      return;
    }
    sendError(req, res, 500, {
      code: "E2B_EXECUTION_FAILED",
      message: err instanceof Error ? err.message.slice(0, 300) : "e2b execution failed",
    });
  } finally {
    inFlight.delete(userId);
  }
});

// ── Phase 2: persisted jobs ──────────────────────────────────────────────

function jobErrorStatus(err: E2BJobError): number {
  switch (err.code) {
    case "UNKNOWN_PROFILE":
    case "INVALID_PARAMS":
      return 400;
    case "CONCURRENCY_LIMIT":
      return 409;
    case "NOT_FOUND":
      return 404;
    case "ALREADY_TERMINAL":
      return 409;
  }
}

router.post("/jobs", e2bRateLimiter, async (req: Request, res: Response) => {
  const parsed = submitJobSchema.safeParse(req.body);
  if (!parsed.success) {
    sendError(req, res, 400, "body must be { profile, idempotencyKey? }");
    return;
  }
  try {
    const job = await e2bJobService.submitJob({
      userId: req.user!.id,
      profile: parsed.data.profile,
      idempotencyKey: parsed.data.idempotencyKey,
      params: parsed.data.params,
    });
    sendOk(req, res, { job }, { status: 202 });
  } catch (err) {
    if (err instanceof E2BJobError) {
      sendError(req, res, jobErrorStatus(err), { code: err.code, message: err.message });
      return;
    }
    sendError(req, res, 500, { code: "JOB_SUBMIT_FAILED", message: "job submission failed" });
  }
});

router.get("/jobs", async (req: Request, res: Response) => {
  const limit = Math.min(parseInt(String(req.query.limit ?? "20"), 10) || 20, 50);
  const jobs = await e2bJobService.listJobs(req.user!.id, limit);
  sendOk(req, res, { jobs });
});

router.get("/jobs/:id", async (req: Request, res: Response) => {
  const job = await e2bJobService.getJob(req.params.id!, req.user!.id);
  if (!job) {
    sendError(req, res, 404, "job not found");
    return;
  }
  sendOk(req, res, { job });
});

router.post("/jobs/:id/cancel", async (req: Request, res: Response) => {
  try {
    const job = await e2bJobService.cancelJob(req.params.id!, req.user!.id);
    sendOk(req, res, { job });
  } catch (err) {
    if (err instanceof E2BJobError) {
      sendError(req, res, jobErrorStatus(err), { code: err.code, message: err.message });
      return;
    }
    sendError(req, res, 500, { code: "JOB_CANCEL_FAILED", message: "cancel failed" });
  }
});

export default router;
