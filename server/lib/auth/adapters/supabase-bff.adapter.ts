/**
 * Supabase Auth Express BFF Adapter (`@supabase/ssr` HttpOnly cookies +
 * local JWKS asymmetric verification).
 *
 * Zero secrets or access tokens are exposed to client `localStorage`.
 */

import type { Request, Response } from 'express';
import { AuthProviderKind } from '@prisma/client';
import { createServerClient, parseCookieHeader, serializeCookieHeader } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { AuthError } from '../../auth';
import { verifySupabaseJwt } from '../jwks-verifier';
import type {
  AuthAdapter,
  AuthCookieContext,
  AuthStatusInfo,
  OAuthProviderName,
  VerifiedPrincipal,
} from '../auth-adapter';

function getSupabaseEnv(): { url: string; publishableKey: string; secretKey: string } {
  return {
    url: process.env.SUPABASE_URL?.trim() ?? '',
    publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ?? '',
    secretKey: process.env.SUPABASE_SECRET_KEY?.trim() ?? '',
  };
}

function makeCookieOptions(options?: Record<string, unknown>) {
  return {
    ...(options ?? {}),
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  };
}

function createExpressSupabaseClient(ctx: AuthCookieContext) {
  const { url, publishableKey } = getSupabaseEnv();
  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        const cookieHeader = ctx.req.headers.cookie;
        if (typeof cookieHeader === 'string' && cookieHeader.length > 0) {
          return parseCookieHeader(cookieHeader).map((c) => ({
            name: c.name,
            value: c.value ?? '',
          }));
        }
        const parsed = ctx.req.cookies as Record<string, unknown> | undefined;
        if (!parsed) return [];
        return Object.entries(parsed)
          .filter(([, value]) => typeof value === 'string')
          .map(([name, value]) => ({ name, value: value as string }));
      },
      setAll(cookiesToSet) {
        if (!ctx.res) return;
        for (const { name, value, options } of cookiesToSet) {
          const serialized = serializeCookieHeader(
            name,
            value,
            makeCookieOptions(options as Record<string, unknown> | undefined),
          );
          ctx.res.append('Set-Cookie', serialized);
        }
      },
    },
  });
}

function decodeCookieSessionAccessToken(rawValue: string): string | null {
  try {
    let candidate = rawValue;
    if (candidate.startsWith('base64-')) {
      candidate = Buffer.from(candidate.slice('base64-'.length), 'base64url').toString('utf8');
    }
    const parsed = JSON.parse(candidate) as { access_token?: unknown };
    return typeof parsed?.access_token === 'string' && parsed.access_token.trim()
      ? parsed.access_token.trim()
      : null;
  } catch {
    return null;
  }
}

function readCookieJar(req: Pick<Request, 'headers' | 'cookies'>): Record<string, string> {
  const jar: Record<string, string> = {};
  if (typeof req.headers?.cookie === 'string' && req.headers.cookie.length > 0) {
    for (const entry of parseCookieHeader(req.headers.cookie)) {
      if (entry.value !== undefined) jar[entry.name] = entry.value;
    }
  } else if (req.cookies && typeof req.cookies === 'object') {
    for (const [k, v] of Object.entries(req.cookies as Record<string, unknown>)) {
      if (typeof v === 'string') jar[k] = v;
    }
  }
  return jar;
}

function extractBearerToken(req: Pick<Request, 'headers'>): string | null {
  const authHeader = req.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice('Bearer '.length).trim();
    if (bearer) return bearer;
  }
  return null;
}

function hasSupabaseSessionCookie(req: Pick<Request, 'headers' | 'cookies'>): boolean {
  const jar = readCookieJar(req);
  return Object.keys(jar).some((name) => /^sb-.+-auth-token(\.\d+)?$/.test(name));
}

/** Extract a Supabase JWT from Authorization Bearer header or `@supabase/ssr` cookies. */
export function extractSupabaseTokenFromReq(req: Pick<Request, 'headers' | 'cookies'>): string | null {
  const bearer = extractBearerToken(req);
  if (bearer) return bearer;

  const jar = readCookieJar(req);

  // Single cookie: sb-<ref>-auth-token
  for (const [name, value] of Object.entries(jar)) {
    if (/^sb-.+-auth-token$/.test(name)) {
      const token = decodeCookieSessionAccessToken(value);
      if (token) return token;
    }
  }

  // Chunked cookies: sb-<ref>-auth-token.0, .1, ...
  const chunkPrefixes = new Set<string>();
  for (const name of Object.keys(jar)) {
    const match = name.match(/^(sb-.+-auth-token)\.\d+$/);
    if (match?.[1]) chunkPrefixes.add(match[1]);
  }
  for (const prefix of chunkPrefixes) {
    let combined = '';
    for (let i = 0; i < 20; i += 1) {
      const chunk = jar[`${prefix}.${i}`];
      if (chunk === undefined) break;
      combined += chunk;
    }
    if (combined) {
      const token = decodeCookieSessionAccessToken(combined);
      if (token) return token;
    }
  }

  return null;
}

function mapSupabaseUserToPrincipal(user: {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
  user_metadata?: Record<string, unknown> | null;
}): VerifiedPrincipal {
  const meta = user.user_metadata && typeof user.user_metadata === 'object' ? user.user_metadata : {};
  const fullName = typeof meta.full_name === 'string' ? meta.full_name : typeof meta.name === 'string' ? meta.name : '';
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return {
    provider: AuthProviderKind.SUPABASE,
    subject: user.id,
    email: user.email ? user.email.trim().toLowerCase() : null,
    emailVerified: Boolean(user.email_confirmed_at),
    firstName:
      typeof meta.first_name === 'string' && meta.first_name.trim()
        ? meta.first_name.trim()
        : parts[0] ?? null,
    lastName:
      typeof meta.last_name === 'string' && meta.last_name.trim()
        ? meta.last_name.trim()
        : parts.length > 1
          ? parts.slice(1).join(' ')
          : null,
    profileImageUrl:
      typeof meta.avatar_url === 'string' && meta.avatar_url.trim()
        ? meta.avatar_url.trim()
        : typeof meta.picture === 'string' && meta.picture.trim()
          ? meta.picture.trim()
          : null,
  };
}

export class SupabaseBFFAdapter implements AuthAdapter {
  getStatus(): AuthStatusInfo {
    const { url, publishableKey } = getSupabaseEnv();
    const configured = Boolean(url && publishableKey);
    return {
      authMode: 'supabase-bff',
      configured,
      providers: {
        email: configured,
        google: configured,
        github: configured,
      },
      legacyFirebaseFallback: process.env.ENABLE_LEGACY_FIREBASE_AUTH === 'true',
    };
  }

  async verifyToken(token: string): Promise<VerifiedPrincipal | null> {
    if (!token) return null;
    try {
      const claims = await verifySupabaseJwt(token);
      return {
        provider: AuthProviderKind.SUPABASE,
        subject: claims.subject,
        email: claims.email,
        emailVerified: claims.emailVerified,
        firstName: claims.firstName,
        lastName: claims.lastName,
        profileImageUrl: claims.profileImageUrl,
      };
    } catch (err) {
      // Only fall back to remote getUser() when JWKS is unavailable/unreachable.
      if (err instanceof AuthError && err.code === 'JWKS_UNAVAILABLE') {
        const { url, publishableKey } = getSupabaseEnv();
        if (!url || !publishableKey) return null;
        const client = createClient(url, publishableKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data, error } = await client.auth.getUser(token);
        if (error || !data?.user) return null;
        return mapSupabaseUserToPrincipal(data.user);
      }
      return null;
    }
  }

  async verifyRequest(req: Request, res?: Response): Promise<VerifiedPrincipal | null> {
    const bearer = extractBearerToken(req);
    if (bearer) {
      return this.verifyToken(bearer);
    }

    const cookieToken = extractSupabaseTokenFromReq(req);
    if (cookieToken) {
      const verified = await this.verifyToken(cookieToken);
      if (verified) return verified;
    }

    // Refresh expired cookie sessions via request-scoped `@supabase/ssr` client
    // so valid refresh tokens renew HttpOnly cookies instead of returning 401.
    if (hasSupabaseSessionCookie(req)) {
      const { url, publishableKey } = getSupabaseEnv();
      if (!url || !publishableKey) return null;
      const client = createExpressSupabaseClient({ req, res });
      const { data, error } = await client.auth.getUser();
      if (!error && data?.user) {
        return mapSupabaseUserToPrincipal(data.user);
      }
    }

    return null;
  }

  async signUp(
    ctx: AuthCookieContext,
    input: {
      email: string;
      password: string;
      firstName: string;
      lastName: string;
      emailRedirectTo?: string;
    },
  ): Promise<{ principal: VerifiedPrincipal | null; emailVerificationRequired: boolean }> {
    const client = createExpressSupabaseClient(ctx);
    const { data, error } = await client.auth.signUp({
      email: input.email.trim().toLowerCase(),
      password: input.password,
      options: {
        data: {
          first_name: input.firstName.trim(),
          last_name: input.lastName.trim(),
          full_name: `${input.firstName.trim()} ${input.lastName.trim()}`.trim(),
        },
        ...(input.emailRedirectTo ? { emailRedirectTo: input.emailRedirectTo } : {}),
      },
    });
    if (error) {
      throw new AuthError(error.message || 'Registration failed', 'SIGNUP_FAILED', 400);
    }
    if (!data.user) {
      return { principal: null, emailVerificationRequired: true };
    }
    return {
      principal: mapSupabaseUserToPrincipal(data.user),
      emailVerificationRequired: !data.session,
    };
  }

  async signIn(
    ctx: AuthCookieContext,
    input: { email: string; password: string },
  ): Promise<VerifiedPrincipal> {
    const client = createExpressSupabaseClient(ctx);
    const { data, error } = await client.auth.signInWithPassword({
      email: input.email.trim().toLowerCase(),
      password: input.password,
    });
    if (error || !data.user) {
      throw new AuthError(
        error?.message || 'Invalid email or password',
        'INVALID_CREDENTIALS',
        401,
      );
    }
    return mapSupabaseUserToPrincipal(data.user);
  }

  async signOut(ctx: AuthCookieContext): Promise<void> {
    const client = createExpressSupabaseClient(ctx);
    await client.auth.signOut().catch(() => {
      /* always clear cookies even if upstream session is already gone */
    });
    const res = ctx.res as Response | undefined;
    if (!res) return;
    const cookies = (ctx.req.cookies ?? {}) as Record<string, unknown>;
    for (const name of Object.keys(cookies)) {
      if (/^sb-.+-auth-token(\.\d+)?$/.test(name)) {
        res.clearCookie(name, { httpOnly: true, sameSite: 'lax', path: '/' });
      }
    }
  }

  async startOAuth(
    ctx: AuthCookieContext,
    provider: OAuthProviderName,
    redirectTo: string,
  ): Promise<{ url: string }> {
    const client = createExpressSupabaseClient(ctx);
    const { data, error } = await client.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo,
        skipBrowserRedirect: true,
      },
    });
    if (error || !data?.url) {
      throw new AuthError(
        error?.message || `Failed to start ${provider} OAuth flow`,
        'OAUTH_INIT_FAILED',
        400,
      );
    }
    return { url: data.url };
  }

  async exchangeCode(ctx: AuthCookieContext, code: string): Promise<VerifiedPrincipal> {
    const client = createExpressSupabaseClient(ctx);
    const { data, error } = await client.auth.exchangeCodeForSession(code);
    if (error || !data.user) {
      throw new AuthError(
        error?.message || 'Invalid or expired authorization code',
        'OAUTH_CALLBACK_FAILED',
        401,
      );
    }
    return mapSupabaseUserToPrincipal(data.user);
  }

  async verifyOtp(
    ctx: AuthCookieContext,
    tokenHash: string,
    type: 'signup' | 'recovery' | 'email',
  ): Promise<VerifiedPrincipal> {
    const client = createExpressSupabaseClient(ctx);
    const { data, error } = await client.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    });
    if (error || !data.user) {
      throw new AuthError(
        error?.message || 'Invalid or expired verification token',
        'OTP_VERIFICATION_FAILED',
        400,
      );
    }
    return mapSupabaseUserToPrincipal(data.user);
  }

  async resendVerification(email: string, emailRedirectTo?: string): Promise<void> {
    const { url, publishableKey } = getSupabaseEnv();
    const client = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await client.auth.resend({
      type: 'signup',
      email: email.trim().toLowerCase(),
      ...(emailRedirectTo ? { options: { emailRedirectTo } } : {}),
    });
  }

  async sendPasswordReset(
    email: string,
    redirectTo?: string,
    ctx?: AuthCookieContext,
  ): Promise<void> {
    if (ctx) {
      const client = createExpressSupabaseClient(ctx);
      await client.auth.resetPasswordForEmail(
        email.trim().toLowerCase(),
        redirectTo ? { redirectTo } : undefined,
      );
      return;
    }
    const { url, publishableKey } = getSupabaseEnv();
    const client = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await client.auth.resetPasswordForEmail(
      email.trim().toLowerCase(),
      redirectTo ? { redirectTo } : undefined,
    );
  }

  async updatePassword(ctx: AuthCookieContext, newPassword: string): Promise<void> {
    const client = createExpressSupabaseClient(ctx);
    const { error } = await client.auth.updateUser({ password: newPassword });
    if (error) {
      throw new AuthError(
        error.message || 'Unable to update password',
        'PASSWORD_UPDATE_FAILED',
        400,
      );
    }
  }

  async updateUserEmail(providerSubject: string, newEmail: string): Promise<void> {
    const { url, secretKey } = getSupabaseEnv();
    if (!url || !secretKey) {
      throw new AuthError(
        'Server-side Supabase admin credentials are not configured',
        'EMAIL_UPDATE_FAILED',
        503,
      );
    }
    const admin = createClient(url, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await admin.auth.admin.updateUserById(providerSubject, {
      email: newEmail.trim().toLowerCase(),
    });
    if (error) {
      throw new AuthError(
        error.message || 'Unable to update email address',
        'EMAIL_UPDATE_FAILED',
        400,
      );
    }
  }
}
