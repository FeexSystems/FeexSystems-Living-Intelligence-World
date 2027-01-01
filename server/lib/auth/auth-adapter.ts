/**
 * Provider-neutral AuthAdapter contract and factory.
 *
 * Resolution order:
 *   1. `SupabaseBFFAdapter` when `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are set.
 *   2. `LocalSessionAdapter` when `LOCAL_AUTH_ENABLED === 'true'` (Nebius staging).
 *   3. `GuestOnlyAdapter` otherwise (honest unconfigured mode).
 *
 * Opt-in legacy Firebase JWT verification (`ENABLE_LEGACY_FIREBASE_AUTH === 'true'`)
 * runs ONLY as a fallback verifier inside `authenticateRequestPrincipal()`.
 */

import type { Request, Response } from 'express';
import type { AuthProviderKind, PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from '../database';
import { AuthError } from '../auth';
import {
  isLegacyFirebaseFallbackEnabled,
  verifyLegacyFirebaseBearer,
} from './adapters/firebase-legacy.adapter';
import { LocalSessionAdapter } from './adapters/local-session.adapter';
import { SupabaseBFFAdapter } from './adapters/supabase-bff.adapter';

export type AuthMode = 'supabase-bff' | 'local-session' | 'guest-only';
export type OAuthProviderName = 'google' | 'github';

export interface VerifiedPrincipal {
  readonly provider: AuthProviderKind;
  readonly subject: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly profileImageUrl: string | null;
}

export interface AuthStatusInfo {
  readonly authMode: AuthMode;
  readonly configured: boolean;
  readonly providers: {
    readonly email: boolean;
    readonly google: boolean;
    readonly github: boolean;
  };
  readonly legacyFirebaseFallback: boolean;
}

export interface AuthCookieContext {
  readonly req: Request;
  readonly res?: Response;
}

export interface AuthAdapter {
  getStatus(): AuthStatusInfo;
  verifyToken(token: string): Promise<VerifiedPrincipal | null>;
  verifyRequest(req: Request, res?: Response): Promise<VerifiedPrincipal | null>;
  signUp(
    ctx: AuthCookieContext,
    input: {
      email: string;
      password: string;
      firstName: string;
      lastName: string;
      emailRedirectTo?: string;
    },
  ): Promise<{ principal: VerifiedPrincipal | null; emailVerificationRequired: boolean }>;
  signIn(
    ctx: AuthCookieContext,
    input: { email: string; password: string },
  ): Promise<VerifiedPrincipal>;
  signOut(ctx: AuthCookieContext): Promise<void>;
  startOAuth(
    ctx: AuthCookieContext,
    provider: OAuthProviderName,
    redirectTo: string,
  ): Promise<{ url: string }>;
  exchangeCode(ctx: AuthCookieContext, code: string): Promise<VerifiedPrincipal>;
  verifyOtp(
    ctx: AuthCookieContext,
    tokenHash: string,
    type: 'signup' | 'recovery' | 'email',
  ): Promise<VerifiedPrincipal>;
  resendVerification(email: string, emailRedirectTo?: string): Promise<void>;
  sendPasswordReset(
    email: string,
    redirectTo?: string,
    ctx?: AuthCookieContext,
  ): Promise<void>;
  updatePassword(ctx: AuthCookieContext, newPassword: string): Promise<void>;
  updateUserEmail(providerSubject: string, newEmail: string): Promise<void>;
}

export class GuestOnlyAdapter implements AuthAdapter {
  getStatus(): AuthStatusInfo {
    return {
      authMode: 'guest-only',
      configured: false,
      providers: {
        email: false,
        google: false,
        github: false,
      },
      legacyFirebaseFallback: isLegacyFirebaseFallbackEnabled(),
    };
  }

  private unavailable(): never {
    throw new AuthError(
      'Authentication provider is not configured',
      'AUTH_NOT_CONFIGURED',
      503,
    );
  }

  async verifyToken(): Promise<VerifiedPrincipal | null> {
    return null;
  }

  async verifyRequest(): Promise<VerifiedPrincipal | null> {
    return null;
  }

  async signUp(): Promise<{ principal: VerifiedPrincipal | null; emailVerificationRequired: boolean }> {
    this.unavailable();
  }

  async signIn(): Promise<VerifiedPrincipal> {
    this.unavailable();
  }

  async signOut(): Promise<void> {
    /* nothing to clear in guest-only mode */
  }

  async startOAuth(): Promise<{ url: string }> {
    this.unavailable();
  }

  async exchangeCode(): Promise<VerifiedPrincipal> {
    this.unavailable();
  }

  async verifyOtp(): Promise<VerifiedPrincipal> {
    this.unavailable();
  }

  async resendVerification(): Promise<void> {
    this.unavailable();
  }

  async sendPasswordReset(): Promise<void> {
    this.unavailable();
  }

  async updatePassword(): Promise<void> {
    this.unavailable();
  }

  async updateUserEmail(): Promise<void> {
    this.unavailable();
  }
}

export function resolveActiveAuthAdapter(db: PrismaClient = defaultPrisma): AuthAdapter {
  if (process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_PUBLISHABLE_KEY?.trim()) {
    return new SupabaseBFFAdapter();
  }
  if (process.env.LOCAL_AUTH_ENABLED === 'true') {
    return new LocalSessionAdapter(db);
  }
  return new GuestOnlyAdapter();
}

export async function authenticateRequestPrincipal(
  req: Request,
  opts: { adapter?: AuthAdapter; db?: PrismaClient; res?: Response } = {},
): Promise<VerifiedPrincipal | null> {
  const adapter = opts.adapter ?? resolveActiveAuthAdapter(opts.db);
  const primary = await adapter.verifyRequest(req, opts.res);
  if (primary) return primary;

  if (isLegacyFirebaseFallbackEnabled()) {
    const authHeader = req.headers?.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (token) {
        return verifyLegacyFirebaseBearer(token);
      }
    }
  }

  return null;
}
