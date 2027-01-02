/**
 * Express BFF Auth Routes — Provider-neutral `AuthAdapter`
 * (Supabase Auth HttpOnly cookies primary; opt-in legacy Firebase verification
 * fallback; self-hosted local-session mode for Nebius staging).
 *
 * All JSON endpoints emit canonical `{ success, data?, error?, meta? }`
 * envelopes via `sendOk`/`sendError`. Every response carries
 * `Cache-Control: no-store`.
 */

import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { AuthError } from '../lib/auth';
import { sendError, sendOk } from '../lib/api-response';
import {
  authenticateRequestPrincipal,
  resolveActiveAuthAdapter,
  type AuthAdapter,
  type OAuthProviderName,
} from '../lib/auth/auth-adapter';
import { signWsToken } from '../lib/auth/ws-token';
import { prisma as defaultPrisma } from '../lib/database';
import { authMiddleware as defaultAuthenticate } from '../lib/middleware/auth.middleware';
import {
  csrfOriginGuard,
  sanitizeRedirectPath,
} from '../lib/middleware/csrf-origin.middleware';
import { authRateLimiter } from '../lib/middleware/production-security';
import { AuthService } from '../lib/services/auth.service';
import {
  UnverifiedIdentityLinkError,
  UserService,
  toSafeUser,
} from '../lib/services/user.service';
import { googleProfileSchema, syncUserSchema, type SyncUserInput } from '../lib/validations/user';

const OAUTH_REDIRECT_COOKIE = 'feex_oauth_redirect';
const OAUTH_REDIRECT_TTL_MS = 10 * 60 * 1000;

const SAFE_REDIRECT_PREFIXES = [
  '/dashboard',
  '/projects',
  '/world',
  '/navigator',
  '/evidence',
  '/omni',
  '/robotics',
  '/operations',
  '/rental',
  '/farm',
  '/knowledge',
  '/profile',
  '/admin',
  '/reset-password',
  '/verify-email',
] as const;

function resolveSafeCallbackRedirect(
  candidate: unknown,
  fallback: '/dashboard' | '/reset-password',
): string {
  const sanitized = sanitizeRedirectPath(candidate, fallback);
  try {
    const parsed = new URL(sanitized, 'http://localhost');
    if (parsed.origin !== 'http://localhost') {
      return fallback;
    }
    if (parsed.pathname === '/') {
      return `/${parsed.search}${parsed.hash}`;
    }
    const matchedPrefix = SAFE_REDIRECT_PREFIXES.find(
      (prefix) => parsed.pathname === prefix || parsed.pathname.startsWith(`${prefix}/`),
    );
    if (!matchedPrefix) {
      return fallback;
    }
    const remainder = parsed.pathname.slice(matchedPrefix.length);
    if (remainder && !/^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*$/.test(remainder)) {
      return fallback;
    }
    return `${matchedPrefix}${remainder}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

const registerSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  redirectTo: z.string().optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128),
});

const emailOnlySchema = z.object({
  email: z.string().trim().email(),
});

const verifyEmailSchema = z.object({
  tokenHash: z.string().trim().min(1),
  type: z.enum(['signup', 'email', 'recovery']).default('signup'),
});

const resetPasswordSchema = z.object({
  password: z.string().min(8).max(128),
});

const oauthBodySchema = z.object({
  redirectTo: z.string().optional(),
});

function resolveFrontendOrigin(): string {
  return (process.env.FRONTEND_URL || 'http://localhost:8080').replace(/\/+$/, '');
}

function handleAuthError(
  req: Request,
  res: Response,
  error: unknown,
  fallbackMessage: string,
  fallbackCode: string,
) {
  if (error instanceof UnverifiedIdentityLinkError) {
    return sendError(req, res, 409, {
      code: error.code,
      message: error.message,
      details: { type: 'AUTHENTICATION_ERROR' },
    });
  }
  if (error instanceof AuthError) {
    return sendError(req, res, error.statusCode, {
      code: error.code,
      message: error.message,
      details: { type: 'AUTHENTICATION_ERROR' },
    });
  }
  console.error(fallbackMessage, error);
  return sendError(req, res, 500, {
    code: fallbackCode,
    message: fallbackMessage,
    details: { type: 'INTERNAL_SERVER_ERROR' },
  });
}

function validateSyncUser(req: Request, res: Response, next: NextFunction): void {
  const parsed = syncUserSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    sendError(req, res, 400, {
      code: 'VALIDATION_FAILED',
      message: 'Request validation failed',
      details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues },
    });
    return;
  }
  req.body = parsed.data;
  next();
}

function validateGoogleProfile(req: Request, res: Response, next: NextFunction): void {
  const parsed = googleProfileSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    sendError(req, res, 400, {
      code: 'VALIDATION_FAILED',
      message: 'Request validation failed',
      details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues },
    });
    return;
  }
  req.body = parsed.data;
  next();
}

export interface AuthRouterDeps {
  db?: PrismaClient;
  adapterFactory?: () => AuthAdapter;
  authenticate?: typeof defaultAuthenticate;
}

export function createAuthRouter(deps: AuthRouterDeps = {}): Router {
  const router = Router();
  const db = deps.db ?? defaultPrisma;
  const userService = new UserService(db);
  const authService = new AuthService(db);
  const getAdapter = deps.adapterFactory ?? (() => resolveActiveAuthAdapter(db));
  const authenticate = deps.authenticate ?? defaultAuthenticate;

  router.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // 1. Auth configuration status + lightweight session probe (public).
  // Exposes `authenticated` so unauthenticated SPA loads skip `/me` and avoid
  // spurious HTTP 401 console errors on public routes (e.g. `/`).
  router.get('/status', async (req: Request, res: Response) => {
    const adapter = getAdapter();
    const principal = await authenticateRequestPrincipal(req, { adapter, db, res }).catch(
      () => null,
    );
    return sendOk(req, res, {
      ...adapter.getStatus(),
      authenticated: Boolean(principal),
    });
  });

  // 2. Auth subsystem health (public)
  router.get('/health', async (req: Request, res: Response) => {
    let database = false;
    try {
      await db.$queryRaw`SELECT 1`;
      database = true;
    } catch {
      database = false;
    }
    const status = getAdapter().getStatus();
    return sendOk(req, res, {
      authMode: status.authMode,
      configured: status.configured,
      database,
    });
  });

  // 3. Register (email/password)
  router.post(
    '/register',
    csrfOriginGuard,
    authRateLimiter,
    async (req: Request, res: Response) => {
      const parsed = registerSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return sendError(req, res, 400, {
          code: 'VALIDATION_FAILED',
          message: 'Request validation failed',
          details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues },
        });
      }

      try {
        const adapter = getAdapter();
        const redirectTarget = sanitizeRedirectPath(parsed.data.redirectTo, '/dashboard');
        const emailRedirectTo = `${resolveFrontendOrigin()}/api/auth/callback?next=${encodeURIComponent(redirectTarget)}`;
        const { principal, emailVerificationRequired } = await adapter.signUp(
          { req, res },
          {
            email: parsed.data.email,
            password: parsed.data.password,
            firstName: parsed.data.firstName,
            lastName: parsed.data.lastName,
            emailRedirectTo,
          },
        );

        const user = principal
          ? await userService.findOrCreateByIdentity({
              provider: principal.provider,
              providerSubject: principal.subject,
              email: principal.email ?? parsed.data.email,
              emailVerified: principal.emailVerified,
              firstName: principal.firstName ?? parsed.data.firstName,
              lastName: principal.lastName ?? parsed.data.lastName,
              profileImageUrl: principal.profileImageUrl,
            })
          : null;

        return sendOk(
          req,
          res,
          { user, emailVerificationRequired },
          { status: 201 },
        );
      } catch (error) {
        return handleAuthError(req, res, error, 'Registration failed', 'REGISTER_FAILED');
      }
    },
  );

  // 4. Login (email/password -> HttpOnly cookies)
  router.post(
    '/login',
    csrfOriginGuard,
    authRateLimiter,
    async (req: Request, res: Response) => {
      const parsed = loginSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return sendError(req, res, 400, {
          code: 'VALIDATION_FAILED',
          message: 'Request validation failed',
          details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues },
        });
      }

      try {
        const adapter = getAdapter();
        const principal = await adapter.signIn(
          { req, res },
          { email: parsed.data.email, password: parsed.data.password },
        );
        const user = await userService.findOrCreateByIdentity({
          provider: principal.provider,
          providerSubject: principal.subject,
          email: principal.email ?? parsed.data.email,
          emailVerified: principal.emailVerified,
          firstName: principal.firstName,
          lastName: principal.lastName,
          profileImageUrl: principal.profileImageUrl,
        });
        await userService.updateLastLogin(user.id).catch(() => {});
        return sendOk(req, res, { user });
      } catch (error) {
        return handleAuthError(req, res, error, 'Login failed', 'LOGIN_FAILED');
      }
    },
  );

  // 5. Logout (clear upstream session + HttpOnly cookies)
  router.post('/logout', csrfOriginGuard, async (req: Request, res: Response) => {
    try {
      await getAdapter().signOut({ req, res });
      res.clearCookie(OAUTH_REDIRECT_COOKIE, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
      });
      return sendOk(req, res, { loggedOut: true });
    } catch (error) {
      return handleAuthError(req, res, error, 'Logout failed', 'LOGOUT_FAILED');
    }
  });

  // 6. Current canonical user + linked provider kinds
  router.get('/me', authenticate, async (req: Request, res: Response) => {
    try {
      if (!req.user) {
        return sendError(req, res, 401, {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
          details: { type: 'AUTHENTICATION_ERROR' },
        });
      }
      const rawUser = await db.user.findUnique({ where: { id: req.user.id } });
      const safeUser = rawUser ? toSafeUser(rawUser) : req.user;
      const identities = await db.userIdentity.findMany({
        where: { userId: req.user.id },
        select: { provider: true },
      });
      const providers = Array.from(new Set(identities.map((i) => i.provider)));
      return sendOk(req, res, { user: safeUser, providers });
    } catch (error) {
      return handleAuthError(req, res, error, 'Failed to get user profile', 'GET_PROFILE_FAILED');
    }
  });

  // 7. Start OAuth PKCE flow (google | github)
  router.post('/oauth/:provider', csrfOriginGuard, async (req: Request, res: Response) => {
    const providerParam = req.params.provider;
    if (providerParam !== 'google' && providerParam !== 'github') {
      return sendError(req, res, 400, {
        code: 'INVALID_OAUTH_PROVIDER',
        message: 'Supported OAuth providers are "google" and "github"',
      });
    }
    const parsed = oauthBodySchema.safeParse(req.body ?? {});
    const safeRedirect = sanitizeRedirectPath(
      parsed.success ? parsed.data.redirectTo : undefined,
      '/dashboard',
    );
    try {
      res.cookie(OAUTH_REDIRECT_COOKIE, safeRedirect, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: OAUTH_REDIRECT_TTL_MS,
      });
      const callbackUrl = `${resolveFrontendOrigin()}/api/auth/callback`;
      const result = await getAdapter().startOAuth(
        { req, res },
        providerParam as OAuthProviderName,
        callbackUrl,
      );
      return sendOk(req, res, { url: result.url });
    } catch (error) {
      return handleAuthError(req, res, error, 'Failed to initialize OAuth flow', 'OAUTH_INIT_FAILED');
    }
  });

  // 8. OAuth / PKCE / OTP callback redirect
  // ENVELOPE-EXEMPT: browser OAuth/PKCE HTTP redirect endpoint
  router.get('/callback', async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const tokenHash = typeof req.query.token_hash === 'string' ? req.query.token_hash : '';
    const rawType = typeof req.query.type === 'string' ? req.query.type : '';
    const otpType: 'signup' | 'recovery' | 'email' | null =
      rawType === 'signup' || rawType === 'recovery' || rawType === 'email' ? rawType : null;
    const cookieRedirect = (req.cookies as Record<string, unknown> | undefined)?.[
      OAUTH_REDIRECT_COOKIE
    ];
    const defaultNext: '/dashboard' | '/reset-password' =
      otpType === 'recovery' ? '/reset-password' : '/dashboard';
    const safeRedirect = resolveSafeCallbackRedirect(cookieRedirect ?? req.query.next, defaultNext);

    res.clearCookie(OAUTH_REDIRECT_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
    });

    try {
      const adapter = getAdapter();
      if (code) {
        const principal = await adapter.exchangeCode({ req, res }, code);
        await userService.findOrCreateByIdentity({
          provider: principal.provider,
          providerSubject: principal.subject,
          email: principal.email,
          emailVerified: principal.emailVerified,
          firstName: principal.firstName,
          lastName: principal.lastName,
          profileImageUrl: principal.profileImageUrl,
        });
        res.redirect(302, safeRedirect);
        return;
      }
      if (tokenHash && otpType) {
        const principal = await adapter.verifyOtp({ req, res }, tokenHash, otpType);
        await userService.findOrCreateByIdentity({
          provider: principal.provider,
          providerSubject: principal.subject,
          email: principal.email,
          emailVerified:
            otpType === 'signup' || otpType === 'email' ? true : principal.emailVerified,
          firstName: principal.firstName,
          lastName: principal.lastName,
          profileImageUrl: principal.profileImageUrl,
        });
        res.redirect(302, safeRedirect);
        return;
      }
      res.redirect(302, '/login?error=auth_callback_failed');
    } catch {
      res.redirect(302, '/login?error=auth_callback_failed');
    }
  });

  // 9. Verify email OTP hash
  router.post(
    '/verify-email',
    csrfOriginGuard,
    authRateLimiter,
    async (req: Request, res: Response) => {
      const parsed = verifyEmailSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return sendError(req, res, 400, {
          code: 'VALIDATION_FAILED',
          message: 'Request validation failed',
          details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues },
        });
      }
      try {
        const principal = await getAdapter().verifyOtp(
          { req, res },
          parsed.data.tokenHash,
          parsed.data.type,
        );
        const user = await userService.findOrCreateByIdentity({
          provider: principal.provider,
          providerSubject: principal.subject,
          email: principal.email,
          emailVerified: true,
          firstName: principal.firstName,
          lastName: principal.lastName,
          profileImageUrl: principal.profileImageUrl,
          updateExistingProfile: true,
        });
        await userService.verifyEmail(user.id);
        return sendOk(req, res, { verified: true, user: { ...user, emailVerified: true } });
      } catch (error) {
        return handleAuthError(
          req,
          res,
          error,
          'Email verification failed',
          'VERIFY_EMAIL_FAILED',
        );
      }
    },
  );

  // 10. Resend verification email (never leaks account existence)
  router.post(
    '/resend-verification',
    csrfOriginGuard,
    authRateLimiter,
    async (req: Request, res: Response) => {
      const parsed = emailOnlySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return sendError(req, res, 400, {
          code: 'VALIDATION_FAILED',
          message: 'Valid email is required',
        });
      }
      try {
        const emailRedirectTo = `${resolveFrontendOrigin()}/api/auth/callback?next=${encodeURIComponent('/dashboard')}`;
        await getAdapter().resendVerification(parsed.data.email, emailRedirectTo);
      } catch {
        /* swallow errors to prevent user enumeration */
      }
      return sendOk(req, res, { sent: true });
    },
  );

  // 11. Forgot password (never leaks account existence)
  router.post(
    '/forgot-password',
    csrfOriginGuard,
    authRateLimiter,
    async (req: Request, res: Response) => {
      const parsed = emailOnlySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return sendError(req, res, 400, {
          code: 'VALIDATION_FAILED',
          message: 'Valid email is required',
        });
      }
      try {
        const redirectTo = `${resolveFrontendOrigin()}/api/auth/callback?next=${encodeURIComponent('/reset-password')}`;
        await getAdapter().sendPasswordReset(parsed.data.email, redirectTo, { req, res });
      } catch {
        /* swallow errors to prevent user enumeration */
      }
      return sendOk(req, res, { sent: true });
    },
  );

  // 12. Reset password (requires valid recovery session cookie)
  router.post(
    '/reset-password',
    csrfOriginGuard,
    authRateLimiter,
    async (req: Request, res: Response) => {
      const parsed = resetPasswordSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return sendError(req, res, 400, {
          code: 'VALIDATION_FAILED',
          message: 'Password must be at least 8 characters',
        });
      }
      try {
        await getAdapter().updatePassword({ req, res }, parsed.data.password);
        return sendOk(req, res, { reset: true });
      } catch (error) {
        return handleAuthError(req, res, error, 'Password reset failed', 'RESET_PASSWORD_FAILED');
      }
    },
  );

  // 13. Short-lived Socket.IO ticket bound to immutable users.id
  router.post(
    '/ws-token',
    authenticate,
    csrfOriginGuard,
    (req: Request, res: Response) => {
      if (!req.user) {
        return sendError(req, res, 401, {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
        });
      }
      const ticket = signWsToken(req.user.id);
      return sendOk(req, res, ticket);
    },
  );

  // 14. Legacy-compatible profile sync (never re-keys users.id or modifies email/role)
  router.post(
    '/sync-user',
    authenticate,
    csrfOriginGuard,
    authRateLimiter,
    validateSyncUser,
    async (req: Request, res: Response) => {
      try {
        if (!req.user) {
          return sendError(req, res, 401, {
            code: 'AUTHENTICATION_REQUIRED',
            message: 'Authentication required',
            details: { type: 'AUTHENTICATION_ERROR' },
          });
        }
        const { firstName, lastName, profileImageUrl }: SyncUserInput = req.body;
        const updatedUser = await userService.updateUserProfile(req.user.id, {
          ...(firstName !== undefined ? { firstName } : {}),
          ...(lastName !== undefined ? { lastName } : {}),
          ...(profileImageUrl !== undefined ? { profileImageUrl } : {}),
        });
        return sendOk(req, res, { user: updatedUser });
      } catch (error) {
        return handleAuthError(req, res, error, 'User sync failed', 'SYNC_USER_FAILED');
      }
    },
  );

  // 15. Legacy-compatible Google profile mirror (never re-keys users.id or modifies email/role)
  router.post(
    '/google',
    authenticate,
    csrfOriginGuard,
    validateGoogleProfile,
    async (req: Request, res: Response) => {
      try {
        if (!req.user) {
          return sendError(req, res, 401, {
            code: 'AUTHENTICATION_REQUIRED',
            message: 'Authentication required',
            details: { type: 'AUTHENTICATION_ERROR' },
          });
        }
        const body = (req.body ?? {}) as {
          firstName?: string;
          lastName?: string;
          profileImageUrl?: string;
        };
        const user = await authService.getProfile(req.user.id, {
          firstName: body.firstName ?? req.user.firstName,
          lastName: body.lastName ?? req.user.lastName,
          profileImageUrl: body.profileImageUrl ?? req.user.profileImageUrl ?? null,
          updateExistingProfile: true,
        });
        return sendOk(req, res, { user });
      } catch (error) {
        return handleAuthError(req, res, error, 'Google sign-in sync failed', 'GOOGLE_SYNC_FAILED');
      }
    },
  );

  return router;
}

export default createAuthRouter();
