import { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { authMiddleware } from "../lib/middleware/auth.middleware";
import { resolveTenantKey } from "../lib/middleware/tenant-key.middleware";
import { sendError, sendOk } from "../lib/api-response";
import { BeefreeAuthError, issueBeefreeToken } from "../lib/beefree";

export interface BeefreeRouterOptions {
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Create the Beefree adapter router.
 *
 * All auth/token exchanges happen server-side via `POST /api/beefree/token`
 * behind `authMiddleware` + `resolveTenantKey` + per-IP rate limiting.
 * Any client-supplied `uid` is explicitly ignored.
 */
export function createBeefreeRouter(opts: BeefreeRouterOptions = {}): Router {
  const router = Router();

  const tokenLimiter = rateLimit({
    windowMs: opts.rateLimitWindowMs ?? 15 * 60 * 1000,
    limit: opts.rateLimitMax ?? 20,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req: Request, res: Response) => {
      sendError(req, res, 429, "Too many Beefree token requests");
    },
  });

  router.post(
    "/token",
    authMiddleware,
    resolveTenantKey,
    tokenLimiter,
    async (req: Request, res: Response) => {
      const userId = req.user?.id;
      if (!userId) {
        return sendError(req, res, 401, "Authentication required");
      }

      const tenantKey = req.tenantKey || userId;
      try {
        const tokenData = await issueBeefreeToken({
          userId,
          tenantKey,
          ipAddress: req.ip,
          userAgent: req.get("user-agent"),
          fetchImpl: opts.fetchImpl,
        });
        return sendOk(req, res, tokenData, { status: 200 });
      } catch (error) {
        if (error instanceof BeefreeAuthError) {
          return sendError(req, res, error.status, {
            code: error.code,
            message: error.message,
          });
        }
        return sendError(req, res, 502, {
          code: "BEEFREE_UPSTREAM_ERROR",
          message: "Beefree authentication service unavailable",
        });
      }
    },
  );

  return router;
}

export default createBeefreeRouter();
