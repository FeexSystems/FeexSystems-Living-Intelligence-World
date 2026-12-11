/**
 * HTTP metrics middleware (R20, R26).
 *
 * Records `http_request_duration_seconds` + `http_requests_total` on every
 * response finish. Route labels are collapsed to the bounded `route_class`
 * enum — raw paths/URLs are never used as labels (cardinality cap).
 *
 * Mounted once in `createServer()` right after `requestContext`, so it covers
 * every route including /metrics itself and the SPA fallback.
 */

import type { Request, Response, NextFunction } from "express";
import {
  classifyRoute,
  httpRequestDurationSeconds,
  httpRequestsTotal,
  type RouteClass,
} from "./registry";

function statusClass(status: number): string {
  if (status >= 500) return "5xx";
  if (status >= 400) return "4xx";
  if (status >= 300) return "3xx";
  return "2xx";
}

export function httpMetricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const start = process.hrtime.bigint();
  const routeClass: RouteClass = classifyRoute(req.path || req.originalUrl || "/");

  res.on("finish", () => {
    const durationSeconds = Number(process.hrtime.bigint() - start) / 1e9;
    try {
      httpRequestDurationSeconds.observe({ route_class: routeClass }, durationSeconds);
      httpRequestsTotal.inc({
        route_class: routeClass,
        status_class: statusClass(res.statusCode),
      });
    } catch {
      /* metrics must never break the response path */
    }
  });

  next();
}
