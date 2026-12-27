import type { Request, Response } from "express";
import type { ApiErrorBody, ApiMeta } from "../../shared/api";

/**
 * Canonical API envelope helpers (ui-ux-design-refinement Phase 4).
 *
 * Target contract: `{ success, data?, error?, meta? }` — see
 * `shared/api.ts` → `ApiEnvelope`. Prefer these helpers over raw
 * `res.json({...})` in `server/routes/*` so the SPA sees one shape.
 *
 * Error `code` defaults to a coarse HTTP-status-derived slug; pass an
 * explicit code when the failure is domain-meaningful (e.g. GPU_TIER_WARMING).
 */

function buildMeta(req: Request): ApiMeta {
  const requestId =
    (req.headers?.["x-request-id"] as string | undefined) ||
    (req as Request & { id?: string }).id;
  return {
    timestamp: new Date().toISOString(),
    ...(requestId ? { requestId } : {}),
  };
}

export function sendOk<T>(
  req: Request,
  res: Response,
  data: T,
  init?: { status?: number; meta?: Partial<ApiMeta> },
): Response {
  return res.status(init?.status ?? 200).json({
    success: true,
    data,
    meta: { ...buildMeta(req), ...init?.meta },
  });
}

export function sendError(
  req: Request,
  res: Response,
  status: number,
  error: string | ApiErrorBody,
  init?: { meta?: Partial<ApiMeta> },
): Response {
  const body =
    typeof error === "string"
      ? { code: statusCodeToErrorCode(status), message: error }
      : error;
  return res.status(status).json({
    success: false,
    error: body,
    meta: { ...buildMeta(req), ...init?.meta },
  });
}

function statusCodeToErrorCode(status: number): string {
  switch (status) {
    case 400: return "BAD_REQUEST";
    case 401: return "UNAUTHORIZED";
    case 403: return "FORBIDDEN";
    case 404: return "NOT_FOUND";
    case 409: return "CONFLICT";
    case 422: return "UNPROCESSABLE_ENTITY";
    case 429: return "RATE_LIMITED";
    case 500: return "INTERNAL_ERROR";
    case 503: return "SERVICE_UNAVAILABLE";
    default: return `HTTP_${status}`;
  }
}
