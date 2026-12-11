import { Request, Response, Router } from "express";
import { randomUUID } from "node:crypto";
import { executeOmniCommand } from "../lib/services/omni-command.service";
import { validateOmniRequest } from "../../shared/orchestration-schema";
import { hardQueryRateLimiter } from "../lib/middleware/production-security";
import { authMiddleware, rateLimit } from "../lib/middleware/auth.middleware";
import { resolveTenantKey } from "../lib/middleware/tenant-key.middleware";
import { trackSseConnection } from "../lib/metrics/sse-metrics";
import {
  publishOmniFrame,
  subscribeOmni,
} from "../lib/world-model/world-model-event-bus";
import { GpuTierWarmingError } from "../lib/services/gpu-tier.service";

const router = Router();

// Replica identity for omni fan-out frames (scale-resilience §6.2, req. 44):
// frames published by THIS replica are written directly and skipped on the
// subscriber path; frames from another replica (future off-replica command
// execution) are delivered through the wm:omni:<streamId> channel.
const REPLICA_ID = randomUUID();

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

const omniAuth = [authMiddleware, resolveTenantKey, omniUserRateLimiter];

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
    // Scale-resilience req. 10–11: GPU tier scaling from zero is a distinct,
    // retryable degraded state — 503 + Retry-After + GPU_TIER_WARMING code.
    if (error instanceof GpuTierWarmingError) {
      res.setHeader("Retry-After", String(error.retryAfterSeconds));
      return res.status(error.status).json({
        success: false,
        error: { code: error.code, message: error.message, retryable: true },
      });
    }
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

  // Request-scoped fan-out channel (req. 44): wm:omni:<streamId>. Today the
  // command executes in-process on this replica, so publish+subscribe is a
  // same-replica loopback guarded by REPLICA_ID; if execution ever moves to
  // a queue/worker on another replica, frames still reach this connection.
  const streamId = randomUUID();
  let closed = false;

  const write = (event: string, data: unknown) => {
    if (closed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const send = (event: string, data: unknown) => {
    write(event, data);
    // Fire-and-forget publish for other replicas holding this streamId.
    publishOmniFrame(streamId, event, { origin: REPLICA_ID, payload: data });
  };

  const unsubscribe = subscribeOmni(streamId, (frame) => {
    const envelope = frame.data as { origin?: string; payload?: unknown } | null;
    if (envelope && typeof envelope === "object" && envelope.origin === REPLICA_ID) {
      return; // already written by send() on this replica
    }
    const payload =
      envelope && typeof envelope === "object" && "payload" in envelope
        ? envelope.payload
        : frame.data;
    write(frame.event, payload);
  });

  const cleanup = () => {
    closed = true;
    unsubscribe();
  };

  res.on("close", () => { cleanup(); sseTracker.onClose("client_close"); });
  res.on("error", () => { cleanup(); sseTracker.onError("socket_error"); });

  try {
    const result = await executeOmniCommand(parsed.data, (traceStep) => send("trace", traceStep));
    send("result", result);
  } catch (error) {
    if (error instanceof GpuTierWarmingError) {
      res.setHeader("Retry-After", String(error.retryAfterSeconds));
    }
    send("error", {
      code: error instanceof GpuTierWarmingError ? error.code : undefined,
      message: error instanceof Error ? error.message : "Omni-Command stream failed",
      retryable: error instanceof GpuTierWarmingError,
    });
  } finally {
    cleanup();
    res.end();
  }
});

export default router;
