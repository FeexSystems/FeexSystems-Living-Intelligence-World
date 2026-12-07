import { Request, Response, Router } from "express";
import { executeOmniCommand } from "../lib/services/omni-command.service";
import { validateOmniRequest } from "../../shared/orchestration-schema";
import { hardQueryRateLimiter } from "../lib/middleware/production-security";
import { authMiddleware, rateLimit } from "../lib/middleware/auth.middleware";
import { trackSseConnection } from "../lib/metrics/sse-metrics";

const router = Router();

// Outer guard: coarse per-IP limit on expensive queries (unchanged).
router.use(hardQueryRateLimiter);

// REQ-SEC-053 design decision: Omni-Command spends GPU/AI budget, so it
// REQUIRES authentication. `authMiddleware` resolves req.user; the
// `omni-user` limiter then enforces a per-identity budget (20 req / 15 min)
// keyed on the user id — IP-keyed limits alone are trivially rotated.
// `hardQueryRateLimiter` above remains as the outer unauthenticated-IP guard.
const omniUserRateLimiter = rateLimit({
  scope: "omni-user",
  windowMs: 15 * 60 * 1000,
  maxRequests: 20,
  keyGenerator: (req: Request) => `omni_user_${req.user?.id || "anonymous"}`,
  message: "Omni-Command rate limit exceeded for this account",
});

const omniAuth = [authMiddleware, omniUserRateLimiter];

router.post("/", ...omniAuth, async (req: Request, res: Response) => {
  try {
    const parsed = validateOmniRequest(req.body);
    if (!parsed.success || !parsed.data) {
      return res.status(400).json({
        success: false,
        error: parsed.error || "Invalid Omni-Command request",
      });
    }

    const result = await executeOmniCommand(parsed.data);
    res.json({ success: true, data: result });
  } catch (error) {
    console.error("[omni-command] failed:", error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : "Omni-Command failed",
    });
  }
});

router.post("/stream", ...omniAuth, async (req: Request, res: Response) => {
  const parsed = validateOmniRequest(req.body);
  if (!parsed.success || !parsed.data) {
    return res.status(400).json({
      success: false,
      error: parsed.error || "Invalid Omni-Command request",
    });
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  // R21: SSE connection metrics for the omni-command stream.
  const sseTracker = trackSseConnection("omni-command");
  res.on("close", () => sseTracker.onClose("client_close"));
  res.on("error", () => sseTracker.onError("socket_error"));

  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const result = await executeOmniCommand(parsed.data, (traceStep) => send("trace", traceStep));
    send("result", result);
  } catch (error) {
    send("error", {
      message: error instanceof Error ? error.message : "Omni-Command stream failed",
    });
  } finally {
    res.end();
  }
});

export default router;
