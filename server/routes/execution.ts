import express from "express";
import { z } from "zod";
import { authMiddleware } from "../lib/middleware/auth.middleware";
import { hardQueryRateLimiter } from "../lib/middleware/production-security";
import {
  e2bExecutionService,
  ExecutionRejectedError,
} from "../lib/services/e2b-execution.service";

const router = express.Router();

router.use(authMiddleware);

/**
 * Non-secret execution readiness diagnostic. Does not create a sandbox.
 */
router.get("/health", (_req, res) => {
  res.json({ success: true, data: e2bExecutionService.getStatus() });
});

/**
 * Run one allowlisted execution profile. The request names a profile only —
 * never a command, environment or credential.
 */
router.post("/run", hardQueryRateLimiter, async (req, res) => {
  const requestId =
    typeof res.locals.requestId === "string" ? res.locals.requestId : undefined;

  try {
    const body = z
      .object({
        profile: z.string().min(1).max(64),
      })
      .parse(req.body);

    const result = await e2bExecutionService.run(body.profile, {
      userId: req.user?.id ?? "unknown",
      ...(requestId ? { requestId } : {}),
    });

    res.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({
        success: false,
        error: {
          code: "invalid_request",
          message: "A single `profile` string is required.",
        },
      });
      return;
    }

    if (error instanceof ExecutionRejectedError) {
      const statusByCode: Record<ExecutionRejectedError["code"], number> = {
        unknown_profile: 400,
        concurrency_limit: 429,
        budget_exhausted: 429,
        disabled: 503,
        not_configured: 503,
      };

      res.status(statusByCode[error.code]).json({
        success: false,
        error: { code: error.code, message: error.message },
      });
      return;
    }

    console.error("[execution] run failed:", error);
    res.status(500).json({
      success: false,
      error: { code: "execution_failed", message: "Execution failed" },
    });
  }
});

export default router;
