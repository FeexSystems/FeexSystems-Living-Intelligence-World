/**
 * Request context middleware — attaches a unique requestId to every inbound
 * request and exposes it on res.locals for downstream use by logging and
 * error handlers. Uses the X-Request-Id header if already set (e.g. by a
 * reverse proxy) so trace IDs are preserved end-to-end.
 */

import { Request, Response, NextFunction } from 'express';
import { AsyncLocalStorage } from 'node:async_hooks';
import { logger } from '../logging';

function generateRequestId(): string {
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 9)}`;
}

/**
 * Per-request identity scope (AsyncLocalStorage).
 *
 * Populated once per request by `requestContext` and enriched by the auth
 * middlewares (`authMiddleware` / `optionalAuthenticate`) with the resolved
 * user id. Deep service calls — e.g. AI gateway token accounting — can read
 * the current principal without threading `req` through every layer.
 */
export interface RequestScope {
  requestId?: string;
  userId?: string;
}

export const requestScope = new AsyncLocalStorage<RequestScope>();

/** Record the authenticated principal on the current request scope, if any. */
export function bindRequestScopeUser(userId: string | undefined | null): void {
  const store = requestScope.getStore();
  if (store && userId) store.userId = userId;
}

/** Current request scope, or undefined outside a request context. */
export function currentRequestScope(): RequestScope | undefined {
  return requestScope.getStore();
}

/**
 * Attaches requestId + a correlated child logger to res.locals.
 */
export function requestContext(req: Request, res: Response, next: NextFunction) {
  const requestId =
    (req.headers['x-request-id'] as string | undefined) || generateRequestId();

  res.locals['requestId'] = requestId;
  res.locals['log'] = logger.child(requestId);

  // `sendOk`/`sendError` read `req.id` (or the X-Request-Id header) to populate
  // `meta.requestId` — without this the envelope meta never carries it.
  (req as Request & { id?: string }).id = requestId;

  // Propagate the request ID in the response so clients can correlate errors
  res.setHeader('X-Request-Id', requestId);

  // Everything downstream (route handlers, services, provider calls) runs
  // inside this async context, so `requestScope.getStore()` resolves the
  // per-request identity without explicit parameter threading.
  const scope: RequestScope = { requestId };
  requestScope.run(scope, () => next());
}

/**
 * HTTP request/response access logger.
 * Redacts Authorization headers and cookie values from logs.
 */
export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const start = Date.now();
  const log = (res.locals['log'] ?? logger) as typeof logger;

  // Log on finish so we have the status code
  res.on('finish', () => {
    const duration = Date.now() - start;
    const level = res.statusCode >= 500 ? 'error'
      : res.statusCode >= 400 ? 'warn'
        : 'info';

    log[level](`${req.method} ${req.originalUrl}`, {
      method: req.method,
      path: req.originalUrl,
      status: res.statusCode,
      duration_ms: duration,
      user_id: (req as any).user?.id ?? null,
      ip: req.ip,
    });
  });

  next();
}
