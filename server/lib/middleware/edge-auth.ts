/**
 * Edge→API shared-secret authentication (REQ-SEC-035/036/037).
 *
 * Caddy injects `X-Feex-Edge-Auth: {$EDGE_SHARED_SECRET}` on every proxied
 * `/api/*` request. This middleware rejects any `/api/*` request that
 * reaches Express WITHOUT a matching header — closing the "bypass the edge"
 * hole where a client hits the API port directly.
 *
 * Enforcement is active only when `EDGE_SHARED_SECRET` is configured:
 *  - unset/empty  → middleware is a no-op (local dev, tests, non-edge
 *                   deployments where the API is intentionally exposed).
 *  - set          → every /api/* request must carry the matching header;
 *                   mismatches get 401 + an `edge.auth.rejected` event.
 *
 * The secret value is never logged; comparisons use timingSafeEqual.
 */

import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { emitSecurityEvent } from "../security/security-events";

export const EDGE_AUTH_HEADER = "x-feex-edge-auth";

function secretsMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function edgeAuthMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const expected = process.env.EDGE_SHARED_SECRET;
  if (!expected) {
    // Edge auth not configured — dev/test/direct-API deployments.
    next();
    return;
  }

  // Only guard the API surface; static/SPA/health paths are unaffected
  // (health probes come from Nomad, not through Caddy's /api/* block).
  if (!req.path.startsWith("/api/")) {
    next();
    return;
  }

  const provided = req.header(EDGE_AUTH_HEADER);
  if (provided && secretsMatch(provided, expected)) {
    next();
    return;
  }

  emitSecurityEvent({
    type: "edge.auth.rejected",
    sourceIp: req.ip,
    resource: req.path,
    detail: { reason: provided ? "header-mismatch" : "header-missing" },
  });

  res.status(401).json({
    success: false,
    error: "Missing or invalid edge authentication",
    code: "EDGE_AUTH_REQUIRED",
  });
}
