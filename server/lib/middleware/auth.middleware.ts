import { Request, Response, NextFunction } from 'express';
import { UserRole } from '@prisma/client';
import { verifyFirebaseToken } from '../firebase-admin';
import { UserService } from '../services/user.service';
import { RateLimitService } from '../redis';
import { prisma } from '../database';
import { bindRequestScopeUser } from './request-context';
import { emitSecurityEvent } from '../security/security-events';

// Extend Express Request type to include user
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
        firstName: string;
        lastName: string;
        role: UserRole;
        emailVerified: boolean;
        profileImageUrl: string | null;
        createdAt: Date;
        updatedAt: Date;
        lastLoginAt: Date | null;
      };
      sessionId?: string;
    }
  }
}

/**
 * Authentication middleware - verifies Firebase ID token or Mock Auth token
 */
export const authMiddleware = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    // Extract token from Authorization header
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      emitSecurityEvent({
        type: 'auth.failure',
        sourceIp: req.ip,
        resource: req.originalUrl || req.path,
        requestId: (res.locals?.['requestId'] as string | undefined) ?? generateRequestId(),
        detail: { code: 'MISSING_TOKEN' },
      });
      res.status(401).json({
        success: false,
        error: {
          type: 'AUTHENTICATION_ERROR',
          message: 'Access token is required',
          code: 'MISSING_TOKEN',
          timestamp: new Date().toISOString(),
          requestId: generateRequestId(),
        },
      });
      return;
    }

    // `split(' ')[1]` is `string | undefined` under noUncheckedIndexedAccess;
    // the `startsWith('Bearer ')` guard above guarantees a non-empty token.
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({
        success: false,
        error: {
          type: 'AUTHENTICATION_ERROR',
          message: 'Access token is required',
          code: 'MISSING_TOKEN',
          timestamp: new Date().toISOString(),
          requestId: generateRequestId(),
        },
      });
      return;
    }

    // Firebase Auth is the single source of truth for identity. The legacy
    // mock-JWT branch was removed; only Firebase ID tokens are verified below.

    // Verify Firebase ID token
    let decodedToken;
    try {
      decodedToken = await verifyFirebaseToken(token);
    } catch {
      emitSecurityEvent({
        type: 'auth.failure',
        sourceIp: req.ip,
        resource: req.originalUrl || req.path,
        requestId: (res.locals?.['requestId'] as string | undefined) ?? generateRequestId(),
        detail: { code: 'INVALID_TOKEN' },
      });
      res.status(401).json({
        success: false,
        error: {
          type: 'AUTHENTICATION_ERROR',
          message: 'Invalid or expired token',
          code: 'INVALID_TOKEN',
          timestamp: new Date().toISOString(),
          requestId: generateRequestId(),
        },
      });
      return;
    }

    // Resolve the authenticated principal to a local user row.
    //
    // A Firebase-verified token with no local row is a FIRST-TIME SIGN-IN, not
    // an authentication failure. The database is a projection of Firebase
    // identity, so the row is provisioned here on demand with safe defaults
    // (role=USER). Previously this branch returned 401 USER_NOT_FOUND, which
    // permanently locked out every new signup: the provisioning route
    // (`POST /api/auth/sync-user`) is itself behind this middleware, so it could
    // never run to create the row it depended on.
    const userService = new UserService(prisma);
    const user = await userService.findOrCreateFirebaseUser({
      firebaseUid: decodedToken.uid,
      email: decodedToken.email,
      firstName: decodedToken.name?.split(' ')[0] ?? null,
      lastName: decodedToken.name?.split(' ').slice(1).join(' ') ?? null,
      profileImageUrl: decodedToken.picture ?? null,
      emailVerified: Boolean(decodedToken.email_verified),
    });

    // Attach user to request
    req.user = user;
    bindRequestScopeUser(user.id);
    next();
  } catch (error) {
    res.status(500).json({
      success: false,
      error: {
        type: 'INTERNAL_SERVER_ERROR',
        message: 'Authentication failed',
        code: 'AUTH_INTERNAL_ERROR',
        timestamp: new Date().toISOString(),
        requestId: generateRequestId(),
      },
    });
  }
};

/**
 * Optional authentication middleware - doesn't fail if no token provided
 */
export const optionalAuthenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      next();
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      _res.status(401).json({
        success: false,
        error: {
          type: 'AUTHENTICATION_ERROR',
          message: 'Access token is required',
          code: 'MISSING_TOKEN',
          timestamp: new Date().toISOString(),
          requestId: generateRequestId(),
        },
      });
      return;
    }

    // Firebase Auth only — the legacy mock-JWT branch was removed.

    const decodedToken = await verifyFirebaseToken(token);

    // Resolve through the same provisioning path as authMiddleware so a
    // first-time sign-in gets a local row here too, rather than silently
    // proceeding unauthenticated until a protected route is hit.
    const userService = new UserService(prisma);
    const user = await userService.findOrCreateFirebaseUser({
      firebaseUid: decodedToken.uid,
      email: decodedToken.email,
      firstName: decodedToken.name?.split(' ')[0] ?? null,
      lastName: decodedToken.name?.split(' ').slice(1).join(' ') ?? null,
      profileImageUrl: decodedToken.picture ?? null,
      emailVerified: Boolean(decodedToken.email_verified),
    });

    req.user = user;
    bindRequestScopeUser(user.id);

    next();
  } catch {
    // For optional auth, we don't fail on errors, just continue without user
    next();
  }
};

/**
 * Authorization middleware - checks user roles
 */
export const authorize = (...allowedRoles: UserRole[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        success: false,
        error: {
          type: 'AUTHENTICATION_ERROR',
          message: 'Authentication required',
          code: 'AUTHENTICATION_REQUIRED',
          timestamp: new Date().toISOString(),
          requestId: generateRequestId(),
        },
      });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        success: false,
        error: {
          type: 'AUTHORIZATION_ERROR',
          message: 'Insufficient permissions',
          code: 'INSUFFICIENT_PERMISSIONS',
          timestamp: new Date().toISOString(),
          requestId: generateRequestId(),
        },
      });
      return;
    }

    next();
  };
};

/**
 * Email verification middleware - ensures user has verified their email
 */
export const requireEmailVerification = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (!req.user) {
    res.status(401).json({
      success: false,
      error: {
        type: 'AUTHENTICATION_ERROR',
        message: 'Authentication required',
        code: 'AUTHENTICATION_REQUIRED',
        timestamp: new Date().toISOString(),
        requestId: generateRequestId(),
      },
    });
    return;
  }

  if (!req.user.emailVerified) {
    res.status(403).json({
      success: false,
      error: {
        type: 'AUTHORIZATION_ERROR',
        message: 'Email verification required',
        code: 'EMAIL_VERIFICATION_REQUIRED',
        timestamp: new Date().toISOString(),
        requestId: generateRequestId(),
      },
    });
    return;
  }

  next();
};

/**
 * Rate limiting middleware
 *
 * SECURITY / CORRECTNESS:
 *  - The RateLimitService is a module-level singleton. It used to be
 *    constructed inside the factory, so every route registration created its
 *    own instance (and its own Redis-backed state) — the same caller could be
 *    counted against several independent budgets.
 *  - The identity key is normalised: the client IP is canonicalised through
 *    `normalizeIp` so IPv6-mapped IPv4 addresses (`::ffff:127.0.0.1`) and plain
 *    IPv4 (`127.0.0.1`) resolve to one bucket, and the key is prefixed with the
 *    route scope so distinct limiters cannot collide on a shared identifier.
 */
const rateLimitService = new RateLimitService();

/**
 * Canonicalise an address so the same client always lands in the same bucket.
 * Node reports IPv4 clients as `::ffff:a.b.c.d` when listening on `::`; without
 * this, a caller could exhaust one form and be granted a fresh budget in the
 * other.
 */
function normalizeIp(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return mapped?.[1] ?? ip;
}

/**
 * Scopes whose limiter failure must fail CLOSED (HTTP 503) rather than
 * silently allow the request (REQ-SEC-060). These guard authentication,
 * paid AI surfaces, the per-identity Omni-Command budget, and webhook-
 * adjacent paths. Non-security scopes may opt back into fail-open via
 * `failClosed: false`.
 */
const FAIL_CLOSED_SCOPES = new Set([
  'auth',
  'ai-services',
  'omni-user',
  'password-reset',
  'webhook',
]);

/**
 * REQ-SEC-060 kill-switch: `RATE_LIMIT_FAIL_CLOSED=0` restores the legacy
 * fail-open behavior for emergency rollback. Default (unset/anything else)
 * is fail-closed on security scopes.
 */
function failClosedEnabled(): boolean {
  return process.env.RATE_LIMIT_FAIL_CLOSED !== '0';
}

export const rateLimit = (options: {
  windowMs: number;
  maxRequests: number;
  /**
   * Distinguishes limiters that would otherwise share a key. Defaults to a
   * signature derived from the window/limit pair, which is stable across
   * registrations of the same configuration.
   */
  scope?: string;
  keyGenerator?: (req: Request) => string;
  skipSuccessfulRequests?: boolean;
  skipFailedRequests?: boolean;
  message?: string;
  /**
   * REQ-SEC-060: when the limiter itself throws (not the Redis-degraded
   * fallback — that path already degrades to an in-memory window), security
   * scopes return HTTP 503 `RATE_LIMIT_UNAVAILABLE` instead of `next()`.
   * Defaults to `true` for FAIL_CLOSED_SCOPES unless `RATE_LIMIT_FAIL_CLOSED=0`.
   */
  failClosed?: boolean;
}) => {
  const scope = options.scope || `${options.windowMs}:${options.maxRequests}`;
  // RATE_LIMIT_FAIL_CLOSED=0 is a hard kill-switch: it restores the legacy
  // fail-open path for every scope, including explicit failClosed:true.
  const failClosed = failClosedEnabled()
    ? (options.failClosed ?? FAIL_CLOSED_SCOPES.has(scope))
    : false;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (process.env.NODE_ENV === 'test') {
        return next();
      }

      // Prefer the authenticated user, then the normalised client IP. Never
      // trust a raw forwarding header here — express-rate-limit already owns
      // `trust proxy` handling and the two must not disagree about identity.
      const identity = options.keyGenerator
        ? options.keyGenerator(req)
        : req.user?.id || normalizeIp(req.ip);

      const key = `${scope}:${identity}`;

      // Check rate limit
      const result = await rateLimitService.checkRateLimit(
        key,
        options.windowMs,
        options.maxRequests
      );

      // Add rate limit headers
      res.set({
        'X-RateLimit-Limit': options.maxRequests.toString(),
        'X-RateLimit-Remaining': result.remaining.toString(),
        'X-RateLimit-Reset': new Date(result.resetTime).toISOString(),
      });

      if (!result.allowed) {
        emitSecurityEvent({
          type: 'ratelimit.trip',
          sourceIp: req.ip,
          identity: req.user?.id,
          resource: req.originalUrl || req.path,
          requestId: (res.locals?.['requestId'] as string | undefined) ?? generateRequestId(),
          detail: { scope, limit: options.maxRequests, key: identity },
        });
        res.status(429).json({
          success: false,
          error: {
            type: 'RATE_LIMIT_ERROR',
            message: options.message || 'Too many requests',
            code: 'RATE_LIMIT_EXCEEDED',
            timestamp: new Date().toISOString(),
            requestId: generateRequestId(),
            details: {
              limit: options.maxRequests,
              remaining: result.remaining,
              resetTime: new Date(result.resetTime).toISOString(),
            },
          },
        });
        return;
      }

      next();
    } catch (error) {
      // REQ-SEC-060: security scopes fail CLOSED — a limiter that cannot
      // evaluate must not silently allow the request through. Non-security
      // scopes (and the RATE_LIMIT_FAIL_CLOSED=0 rollback) keep the legacy
      // fail-open behavior for availability.
      console.error('Rate limiting error:', error);
      emitSecurityEvent({
        type: 'ratelimit.store.degraded',
        sourceIp: req.ip,
        identity: req.user?.id,
        resource: req.originalUrl || req.path,
        requestId: (res.locals?.['requestId'] as string | undefined) ?? generateRequestId(),
        detail: {
          scope,
          failClosed,
          error: error instanceof Error ? error.message : String(error),
        },
      });
      if (failClosed) {
        res.status(503).json({
          success: false,
          error: {
            type: 'RATE_LIMIT_ERROR',
            message: 'Rate limiting is temporarily unavailable',
            code: 'RATE_LIMIT_UNAVAILABLE',
            timestamp: new Date().toISOString(),
            requestId: generateRequestId(),
          },
        });
        return;
      }
      next();
    }
  };
};

/**
 * Middleware to validate request body against schema
 */
export const validateRequest = (schema: any) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      const validatedData = schema.parse(req.body);
      req.body = validatedData;
      next();
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: {
          type: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          code: 'VALIDATION_FAILED',
          timestamp: new Date().toISOString(),
          requestId: generateRequestId(),
          details: error.errors || error.message,
        },
      });
    }
  };
};

/**
 * Middleware to validate query parameters against schema
 */
export const validateQuery = (schema: any) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      const validatedData = schema.parse(req.query);
      req.query = validatedData;
      next();
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: {
          type: 'VALIDATION_ERROR',
          message: 'Query validation failed',
          code: 'QUERY_VALIDATION_FAILED',
          timestamp: new Date().toISOString(),
          requestId: generateRequestId(),
          details: error.errors || error.message,
        },
      });
    }
  };
};

/**
 * Generate unique request ID for tracking
 */
function generateRequestId(): string {
  return `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

/**
 * Common rate limit configurations
 */
export const rateLimitConfigs = {
  // General API rate limit
  general: {
    scope: 'general',
    windowMs: 15 * 60 * 1000, // 15 minutes
    maxRequests: 100,
    message: 'Too many requests from this IP, please try again later',
  },

  // Authentication endpoints (stricter)
  auth: {
    scope: 'auth',
    windowMs: 15 * 60 * 1000, // 15 minutes
    maxRequests: 10,
    message: 'Too many authentication attempts, please try again later',
  },

  // Password reset (very strict)
  passwordReset: {
    scope: 'password-reset',
    windowMs: 60 * 60 * 1000, // 1 hour
    maxRequests: 3,
    message: 'Too many password reset attempts, please try again later',
  },

  // AI services (per user)
  aiServices: {
    scope: 'ai-services',
    windowMs: 60 * 1000, // 1 minute
    maxRequests: 10,
    keyGenerator: (req: Request) => `ai_${req.user?.id || normalizeIp(req.ip)}`,
    message: 'AI service rate limit exceeded, please wait before making more requests',
  },
};

// Alias for backward compatibility
export const requireAuth = authMiddleware;
