/**
 * GET /metrics — canonical Prometheus exposition endpoint (R19, R26, R27, R41, R43).
 *
 * Returns `registry.metrics()` — pure in-memory serialization, zero DB/Redis
 * calls on the scrape path (R26). Counters restart from zero on process
 * restart without error (R27).
 *
 * Auth: `Authorization: Bearer ${METRICS_BEARER_TOKEN}`. When the env var is
 * unset the endpoint returns 503 `metrics_not_configured` (safe default,
 * R41) — it never falls back to unauthenticated exposition.
 *
 * NOTE (R28): `/health/metrics` (routes/health.ts) remains the JSON
 * process-health probe for admin dashboards. THIS endpoint is the canonical
 * Prometheus target. Caddy returns 404 for public `/metrics` requests —
 * scrapes must reach the alloc directly inside the cluster network (R43).
 */

import { timingSafeEqual } from "node:crypto";
import { Request, Response, Router } from "express";
import { registry } from "../lib/metrics/registry";
import { config } from "../lib/config/app-config";
import { sendError } from "../lib/api-response";

const router = Router();

router.get("/", async (req: Request, res: Response) => {
  const token = config.observability.metricsBearerToken;
  if (!token) {
    return sendError(req, res, 503, {
      code: "METRICS_NOT_CONFIGURED",
      message: "METRICS_BEARER_TOKEN is not set",
    });
  }

  const auth = req.header("authorization") || "";
  const expected = `Bearer ${token}`;
  const a = Buffer.from(auth, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return sendError(req, res, 401, {
      code: "INVALID_METRICS_TOKEN",
      message: "invalid_metrics_token",
    });
  }

  const body = await registry.metrics();
  res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
  // ENVELOPE-EXEMPT: non-json — Prometheus text exposition format, not JSON.
  res.status(200).send(body);
});

export default router;
