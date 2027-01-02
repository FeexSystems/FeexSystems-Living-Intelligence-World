/** @vitest-environment node */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Request, Response } from 'express';
import { AuthProviderKind } from '@prisma/client';
import { prismaMock } from '../../../test/prisma-mock';
import { AuthError } from '../../auth';

const mocks = vi.hoisted(() => ({
  verifySupabaseJwt: vi.fn(),
  ssrGetUser: vi.fn(),
  remoteGetUser: vi.fn(),
  capturedSetAll: null as null | ((cookies: Array<{ name: string; value: string; options?: Record<string, unknown> }>) => void),
}));

vi.mock('../jwks-verifier', () => ({
  verifySupabaseJwt: mocks.verifySupabaseJwt,
}));

vi.mock('@supabase/ssr', async () => {
  const actual = await vi.importActual<typeof import('@supabase/ssr')>('@supabase/ssr');
  return {
    ...actual,
    createServerClient: vi.fn((_url: string, _key: string, opts: { cookies: { setAll: typeof mocks.capturedSetAll } }) => {
      mocks.capturedSetAll = opts.cookies.setAll;
      return {
        auth: {
          getUser: async () => {
            const result = await mocks.ssrGetUser();
            if (result.setCookies) {
              opts.cookies.setAll(result.setCookies);
            }
            return { data: result.data, error: result.error };
          },
        },
      };
    }),
  };
});

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    auth: {
      getUser: mocks.remoteGetUser,
    },
  })),
}));

import {
  authenticateRequestPrincipal,
  resolveActiveAuthAdapter,
} from '../auth-adapter';
import { SupabaseBFFAdapter } from '../adapters/supabase-bff.adapter';

describe('AuthAdapter resolution & modes (Phase 2 / A2.1)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    delete process.env.LOCAL_AUTH_ENABLED;
    delete process.env.ENABLE_LEGACY_FIREBASE_AUTH;
    (prismaMock as unknown as { reset?: () => void }).reset?.();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('defaults to guest-only when neither Supabase nor local auth is configured', async () => {
    const adapter = resolveActiveAuthAdapter(prismaMock);
    expect(adapter.getStatus()).toMatchObject({
      authMode: 'guest-only',
      configured: false,
      legacyFirebaseFallback: false,
    });
    await expect(
      adapter.signIn(
        { req: { headers: {}, cookies: {} } as Request },
        { email: 'a@b.com', password: 'secret' },
      ),
    ).rejects.toMatchObject({ code: 'AUTH_NOT_CONFIGURED' });
  });

  it('supports full local-session signup, cookie verification, login, and logout round-trip', async () => {
    process.env.LOCAL_AUTH_ENABLED = 'true';
    const adapter = resolveActiveAuthAdapter(prismaMock);
    expect(adapter.getStatus().authMode).toBe('local-session');

    const cookies: Record<string, string> = {};
    const res = {
      cookie: vi.fn((name: string, val: string) => {
        cookies[name] = val;
      }),
      clearCookie: vi.fn((name: string) => {
        delete cookies[name];
      }),
    } as unknown as Response;

    const req = { headers: {}, cookies } as unknown as Request;

    const signedUp = await adapter.signUp(
      { req, res },
      {
        email: 'local@example.com',
        password: 'Password123!',
        firstName: 'Local',
        lastName: 'User',
      },
    );
    expect(signedUp.emailVerificationRequired).toBe(false);
    expect(signedUp.principal?.provider).toBe(AuthProviderKind.LOCAL);
    expect(cookies.feex_session).toBeTruthy();

    const verified = await adapter.verifyRequest(req);
    expect(verified?.subject).toBe(signedUp.principal?.subject);

    await adapter.signOut({ req, res });
    expect(cookies.feex_session).toBeUndefined();
    expect(await adapter.verifyRequest(req)).toBeNull();

    const signedIn = await adapter.signIn(
      { req, res },
      { email: 'local@example.com', password: 'Password123!' },
    );
    expect(signedIn.subject).toBe(signedUp.principal?.subject);
    expect(cookies.feex_session).toBeTruthy();
  });

  it('keeps legacy Firebase bearer fallback disabled unless ENABLE_LEGACY_FIREBASE_AUTH=true', async () => {
    const req = {
      headers: {
        authorization: 'Bearer feex-firebase:legacy-fb-1:legacy-fb-1@example.com',
      },
      cookies: {},
    } as unknown as Request;

    const disabledResult = await authenticateRequestPrincipal(req, { db: prismaMock });
    expect(disabledResult).toBeNull();

    process.env.ENABLE_LEGACY_FIREBASE_AUTH = 'true';
    const enabledResult = await authenticateRequestPrincipal(req, { db: prismaMock });
    expect(enabledResult?.provider).toBe(AuthProviderKind.FIREBASE);
    expect(enabledResult?.subject).toBe('legacy-fb-1');
  });

  it('activates remote getUser fallback when JWKS is unavailable', async () => {
    process.env.SUPABASE_URL = 'https://auth.example.test';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'pub-key';
    mocks.verifySupabaseJwt.mockRejectedValueOnce(
      new AuthError('JWKS down', 'JWKS_UNAVAILABLE', 503),
    );
    mocks.remoteGetUser.mockResolvedValueOnce({
      data: {
        user: {
          id: 'supa-fallback-1',
          email: 'fallback@example.com',
          email_confirmed_at: '2027-01-01T00:00:00.000Z',
          user_metadata: { full_name: 'Fallback User' },
        },
      },
      error: null,
    });

    const adapter = new SupabaseBFFAdapter();
    const principal = await adapter.verifyToken('header.payload.sig');
    expect(mocks.remoteGetUser).toHaveBeenCalledWith('header.payload.sig');
    expect(principal).toMatchObject({
      provider: AuthProviderKind.SUPABASE,
      subject: 'supa-fallback-1',
      email: 'fallback@example.com',
      emailVerified: true,
    });
  });

  it('refreshes expired Supabase cookie sessions via @supabase/ssr and appends renewed Set-Cookie headers', async () => {
    process.env.SUPABASE_URL = 'https://auth.example.test';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'pub-key';
    mocks.verifySupabaseJwt.mockRejectedValueOnce(
      new AuthError('Token expired', 'TOKEN_EXPIRED', 401),
    );
    mocks.ssrGetUser.mockResolvedValueOnce({
      data: {
        user: {
          id: 'supa-refresh-1',
          email: 'refresh@example.com',
          email_confirmed_at: '2027-01-01T00:00:00.000Z',
          user_metadata: { full_name: 'Refreshed User' },
        },
      },
      error: null,
      setCookies: [
        {
          name: 'sb-demo-auth-token',
          value: JSON.stringify({ access_token: 'renewed-jwt', refresh_token: 'renewed-rt' }),
          options: { maxAge: 3600 },
        },
      ],
    });

    const appended: Array<[string, string]> = [];
    const res = {
      append: vi.fn((header: string, value: string) => {
        appended.push([header, value]);
      }),
    } as unknown as Response;

    const encodedSession = encodeURIComponent(
      JSON.stringify({ access_token: 'expired-jwt', refresh_token: 'valid-rt' }),
    );
    const req = {
      headers: {
        cookie: `sb-demo-auth-token=${encodedSession}`,
      },
      cookies: {},
    } as unknown as Request;

    const adapter = new SupabaseBFFAdapter();
    const principal = await adapter.verifyRequest(req, res);
    expect(principal).toMatchObject({
      provider: AuthProviderKind.SUPABASE,
      subject: 'supa-refresh-1',
      email: 'refresh@example.com',
    });
    expect(appended.some(([h, v]) => h === 'Set-Cookie' && v.includes('sb-demo-auth-token='))).toBe(
      true,
    );
    expect(appended.some(([h, v]) => h === 'Set-Cookie' && /HttpOnly/i.test(v))).toBe(true);
  });
});
