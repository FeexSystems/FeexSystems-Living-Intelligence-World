/** @vitest-environment node */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Request, Response } from 'express';
import { AuthProviderKind } from '@prisma/client';
import { prismaMock } from '../../../test/prisma-mock';
import {
  authenticateRequestPrincipal,
  resolveActiveAuthAdapter,
} from '../auth-adapter';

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
});
