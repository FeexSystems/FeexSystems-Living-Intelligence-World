/**
 * E2B Execution Fabric — Phase 1 HTTP surface.
 *
 *   GET  /api/e2b/health — configuration diagnostic; never creates a sandbox
 *   POST /api/e2b/run    — run an allowlisted command profile in an isolated
 *                          E2B sandbox. Body: { "profile": "<id>" }.
 *
 * Per docs/architecture/E2B_EXECUTION_FABRIC.md: authenticated, policy-gated,
 * one fixed profile, bounded output, no secrets in the sandbox. Phase 1 is a
 * proof of concept — no arbitrary commands, no repo writes, no browser code.
 */

import { Router, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { authMiddleware } from "../lib/middleware/auth.middleware";
import {
  e2bExecutionService,
  E2BNotConfiguredError,
  E2B_COMMAND_PROFILES,
} from "../lib/services/e2b-execution.service";
import { e2bJobService, E2BJobError } from "../lib/services/e2b-job.service";

const router = Router();

router.use(authMiddleware);

/** Sandbox creation is expensive and billed — bound request rate per client. */
const e2bRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  handler: (_req, res) => {
    res.status(429).json({ error: "e2b rate limit exceeded" });
  },
});

const runSchema = z
  .object({
    profile: z.string().min(1).max(64),
  })
  .strict();

const submitJobSchema = z
  .object({
    profile: z.string().min(1).max(64),
    idempotencyKey: z.string().min(1).max(128).optional(),
  })
  .strict();

/** Per-user in-flight guard: one sandbox task at a time (Phase 1 PoC scope). */
const inFlight = new Set<string>();

router.get("/health", (_req, res) => {
  res.json({ success: true, ...e2bExecutionService.getConfigStatus() });
});

router.post("/run", e2bRateLimiter, async (req: Request, res: Response) => {
  const parsed = runSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: "body must be { profile: string }" });
    return;
  }
  const { profile } = parsed.data;
  if (!E2B_COMMAND_PROFILES[profile]) {
    res.status(400).json({
      success: false,
      error: `unknown command profile '${profile}'`,
      allowed: Object.keys(E2B_COMMAND_PROFILES),
    });
    return;
  }

  const userId = req.user?.id ?? "anonymous";
  if (inFlight.has(userId)) {
    res.status(409).json({ success: false, error: "a sandbox task is already in flight for this user" });
    return;
  }
  inFlight.add(userId);
  try {
    const result = await e2bExecutionService.runProfile(profile);
    const httpStatus =
      result.status === "provider_error" ? 502 : 200;
    res.status(httpStatus).json({ success: result.status === "succeeded", ...result });
  } catch (err) {
    if (err instanceof E2BNotConfiguredError) {
      res.status(503).json({ success: false, error: err.message });
      return;
    }
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message.slice(0, 300) : "e2b execution failed",
    });
  } finally {
    inFlight.delete(userId);
  }
});

// ── Phase 2: persisted jobs ──────────────────────────────────────────────

function jobErrorStatus(err: E2BJobError): number {
  switch (err.code) {
    case "UNKNOWN_PROFILE":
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
    res.status(400).json({ success: false, error: "body must be { profile, idempotencyKey? }" });
    return;
  }
  try {
    const job = await e2bJobService.submitJob({
      userId: req.user!.id,
      profile: parsed.data.profile,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    res.status(202).json({ success: true, job });
  } catch (err) {
    if (err instanceof E2BJobError) {
      res.status(jobErrorStatus(err)).json({ success: false, error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ success: false, error: "job submission failed" });
  }
});

router.get("/jobs", async (req: Request, res: Response) => {
  const limit = Math.min(parseInt(String(req.query.limit ?? "20"), 10) || 20, 50);
  const jobs = await e2bJobService.listJobs(req.user!.id, limit);
  res.json({ success: true, jobs });
});

router.get("/jobs/:id", async (req: Request, res: Response) => {
  const job = await e2bJobService.getJob(req.params.id, req.user!.id);
  if (!job) {
    res.status(404).json({ success: false, error: "job not found" });
    return;
  }
  res.json({ success: true, job });
});

router.post("/jobs/:id/cancel", async (req: Request, res: Response) => {
  try {
    const job = await e2bJobService.cancelJob(req.params.id, req.user!.id);
    res.json({ success: true, job });
  } catch (err) {
    if (err instanceof E2BJobError) {
      res.status(jobErrorStatus(err)).json({ success: false, error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ success: false, error: "cancel failed" });
  }
});

export default router;
