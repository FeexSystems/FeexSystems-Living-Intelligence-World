/**
 * Self-hosted Local Session AuthAdapter for strictly self-hosted Nebius staging
 * (when `SUPABASE_URL` is absent and `LOCAL_AUTH_ENABLED === 'true'`).
 *
 * Uses existing `bcryptjs` + `UserService` + `SessionService` + HttpOnly cookie.
 */

import type { Request } from 'express';
import { AuthProviderKind, type PrismaClient } from '@prisma/client';
import { AuthError } from '../../auth';
import { SessionService } from '../../services/session.service';
import { UserService } from '../../services/user.service';
import type {
  AuthAdapter,
  AuthCookieContext,
  AuthStatusInfo,
  OAuthProviderName,
  VerifiedPrincipal,
} from '../auth-adapter';

export const LOCAL_SESSION_COOKIE = 'feex_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function extractLocalSessionToken(req: Pick<Request, 'headers' | 'cookies'>): string | null {
  const cookieToken = (req.cookies as Record<string, unknown> | undefined)?.[LOCAL_SESSION_COOKIE];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  const authHeader = req.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) return token;
  }
  return null;
}

export class LocalSessionAdapter implements AuthAdapter {
  private userService: UserService;
  private sessionService: SessionService;

  constructor(private prisma: PrismaClient) {
    this.userService = new UserService(prisma);
    this.sessionService = new SessionService(prisma);
  }

  getStatus(): AuthStatusInfo {
    return {
      authMode: 'local-session',
      configured: true,
      providers: {
        email: true,
        google: false,
        github: false,
      },
      legacyFirebaseFallback: process.env.ENABLE_LEGACY_FIREBASE_AUTH === 'true',
    };
  }

  async verifyToken(token: string): Promise<VerifiedPrincipal | null> {
    if (!token) return null;
    const session = await this.sessionService.findValidSessionByToken(token);
    if (!session) return null;
    const user = await this.prisma.user.findUnique({ where: { id: session.userId } });
    if (!user) return null;
    return {
      provider: AuthProviderKind.LOCAL,
      subject: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      firstName: user.firstName,
      lastName: user.lastName,
      profileImageUrl: user.profileImageUrl,
    };
  }

  async verifyRequest(req: Request): Promise<VerifiedPrincipal | null> {
    const token = extractLocalSessionToken(req);
    if (!token) return null;
    return this.verifyToken(token);
  }

  async signUp(
    ctx: AuthCookieContext,
    input: { email: string; password: string; firstName: string; lastName: string },
  ): Promise<{ principal: VerifiedPrincipal | null; emailVerificationRequired: boolean }> {
    const existing = await this.userService.findUserByEmail(input.email);
    if (existing) {
      throw new AuthError('An account with this email already exists', 'EMAIL_ALREADY_EXISTS', 409);
    }
    const created = await this.userService.createUser({
      email: input.email,
      password: input.password,
      firstName: input.firstName,
      lastName: input.lastName,
    });
    await this.prisma.userIdentity.create({
      data: {
        userId: created.id,
        provider: AuthProviderKind.LOCAL,
        providerSubject: created.id,
        email: created.email,
      },
    });
    const session = await this.sessionService.createSession(
      created.id,
      new Date(Date.now() + SESSION_TTL_MS),
    );
    ctx.res?.cookie(LOCAL_SESSION_COOKIE, session.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_TTL_MS,
    });
    return {
      principal: {
        provider: AuthProviderKind.LOCAL,
        subject: created.id,
        email: created.email,
        emailVerified: created.emailVerified,
        firstName: created.firstName,
        lastName: created.lastName,
        profileImageUrl: created.profileImageUrl,
      },
      emailVerificationRequired: false,
    };
  }

  async signIn(
    ctx: AuthCookieContext,
    input: { email: string; password: string },
  ): Promise<VerifiedPrincipal> {
    const user = await this.userService.findUserByEmail(input.email);
    if (!user) {
      throw new AuthError('Invalid email or password', 'INVALID_CREDENTIALS', 401);
    }
    const ok = await this.userService.verifyPassword(user, input.password);
    if (!ok) {
      throw new AuthError('Invalid email or password', 'INVALID_CREDENTIALS', 401);
    }
    const session = await this.sessionService.createSession(
      user.id,
      new Date(Date.now() + SESSION_TTL_MS),
    );
    ctx.res?.cookie(LOCAL_SESSION_COOKIE, session.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_TTL_MS,
    });
    return {
      provider: AuthProviderKind.LOCAL,
      subject: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      firstName: user.firstName,
      lastName: user.lastName,
      profileImageUrl: user.profileImageUrl,
    };
  }

  async signOut(ctx: AuthCookieContext): Promise<void> {
    const token = extractLocalSessionToken(ctx.req);
    if (token) {
      await this.sessionService.deleteSession(token).catch(() => {
        /* ignore already-deleted session */
      });
    }
    ctx.res?.clearCookie(LOCAL_SESSION_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
    });
  }

  async startOAuth(
    _ctx: AuthCookieContext,
    _provider: OAuthProviderName,
    _redirectTo: string,
  ): Promise<{ url: string }> {
    throw new AuthError(
      'OAuth is not available in local-session mode',
      'OAUTH_NOT_SUPPORTED',
      400,
    );
  }

  async exchangeCode(): Promise<VerifiedPrincipal> {
    throw new AuthError(
      'OAuth code exchange is not available in local-session mode',
      'OAUTH_NOT_SUPPORTED',
      400,
    );
  }

  async verifyOtp(): Promise<VerifiedPrincipal> {
    throw new AuthError(
      'OTP verification is not available in local-session mode',
      'OTP_NOT_SUPPORTED',
      400,
    );
  }

  async resendVerification(): Promise<void> {
    /* intentional no-op in local-session mode (no enumeration) */
  }

  async sendPasswordReset(): Promise<void> {
    /* intentional no-op in local-session mode (no enumeration) */
  }

  async updatePassword(ctx: AuthCookieContext, newPassword: string): Promise<void> {
    const principal = await this.verifyRequest(ctx.req);
    if (!principal) {
      throw new AuthError('Authentication required', 'AUTHENTICATION_REQUIRED', 401);
    }
    await this.userService.updateUserPassword(principal.subject, newPassword);
  }

  async updateUserEmail(): Promise<void> {
    /* local DB update is performed by AuthService.changeEmail */
  }
}
