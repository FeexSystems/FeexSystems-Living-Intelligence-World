/** @vitest-environment node */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AuthProviderKind, UserRole } from '@prisma/client';
import { prismaMock } from '../../test/prisma-mock';
import { createAuthRouter } from '../auth';
import { sanitizeRedirectPath } from '../../lib/middleware/csrf-origin.middleware';
import { LocalSessionAdapter } from '../../lib/auth/adapters/local-session.adapter';
import { GuestOnlyAdapter, type AuthAdapter } from '../../lib/auth/auth-adapter';
import { signWsToken } from '../../lib/auth/ws-token';

describe('Express BFF /api/auth/* routes (Phase 2 / A2.2)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    (prismaMock as unknown as { reset?: () => void }).reset?.();
    process.env.FRONTEND_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  function buildApp(adapter: AuthAdapter) {
    const app = express();
    app.use(express.json());
    app.use(
      (req, _res, next) => {
        const cookieHeader = req.headers.cookie;
        const jar: Record<string, string> = {};
        if (cookieHeader) {
          for (const part of cookieHeader.split(';')) {
            const idx = part.indexOf('=');
            if (idx > 0) {
              jar[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
            }
          }
        }
        req.cookies = jar;
        next();
      },
    );
    app.use(
      '/api/auth',
      createAuthRouter({
        db: prismaMock,
        adapterFactory: () => adapter,
        authenticate: async (req, res, next) => {
          const principal = await adapter.verifyRequest(req);
          if (!principal) {
            res.status(401).json({
              success: false,
              error: { code: 'MISSING_TOKEN', message: 'Access token is required' },
            });
            return;
          }
          const user = await prismaMock.user.findUnique({ where: { id: principal.subject } });
          if (!user) {
            res.status(401).json({
              success: false,
              error: { code: 'INVALID_TOKEN', message: 'Invalid token' },
            });
            return;
          }
          const { passwordHash: _pw, ...safe } = user;
          req.user = safe;
          next();
        },
      }),
    );
    return app;
  }

  it('sanitizeRedirectPath blocks open redirects and keeps safe relative paths', () => {
    expect(sanitizeRedirectPath('/projects?tab=ai')).toBe('/projects?tab=ai');
    expect(sanitizeRedirectPath('//evil.com')).toBe('/dashboard');
    expect(sanitizeRedirectPath('https://evil.com/phish')).toBe('/dashboard');
    expect(sanitizeRedirectPath('\\evil')).toBe('/dashboard');
    expect(sanitizeRedirectPath('/ok\r\nSet-Cookie: evil=1')).toBe('/dashboard');
  });

  it('serves /status and rejects cross-origin CSRF POST mutations with 403', async () => {
    const app = buildApp(new GuestOnlyAdapter());

    const statusRes = await request(app).get('/api/auth/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.headers['cache-control']).toBe('no-store');
    expect(statusRes.body.data.authMode).toBe('guest-only');
    expect(statusRes.body.data.configured).toBe(false);

    const csrfRes = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://attacker.example')
      .send({ email: 'a@b.com', password: 'secret' });
    expect(csrfRes.status).toBe(403);
    expect(csrfRes.body.error.code).toBe('CSRF_ORIGIN_REJECTED');
  });

  it('runs full local-session register -> /me -> /ws-token -> /logout flow with HttpOnly cookies and non-enumerating recovery routes', async () => {
    const app = buildApp(new LocalSessionAdapter(prismaMock));
    const agent = request.agent(app);

    const reg = await agent
      .post('/api/auth/register')
      .set('Origin', 'http://localhost:8080')
      .send({
        email: 'bff@example.com',
        password: 'Password123!',
        firstName: 'Bff',
        lastName: 'Tester',
      });
    expect(reg.status).toBe(201);
    expect(reg.body.success).toBe(true);
    expect(reg.body.data.user.role).toBe(UserRole.USER);
    expect('passwordHash' in reg.body.data.user).toBe(false);
    const setCookies = Array.isArray(reg.headers['set-cookie'])
      ? reg.headers['set-cookie'].join(';')
      : String(reg.headers['set-cookie'] ?? '');
    expect(setCookies).toContain('HttpOnly');
    expect(setCookies).toContain('feex_session=');

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe('bff@example.com');
    expect(me.body.data.providers).toContain(AuthProviderKind.LOCAL);

    const ws = await agent
      .post('/api/auth/ws-token')
      .set('Origin', 'http://localhost:8080');
    expect(ws.status).toBe(200);
    expect(ws.body.data.expiresInSec).toBe(60);
    expect(typeof ws.body.data.token).toBe('string');

    const forgot = await agent
      .post('/api/auth/forgot-password')
      .set('Origin', 'http://localhost:8080')
      .send({ email: 'does-not-exist@example.com' });
    expect(forgot.status).toBe(200);
    expect(forgot.body.data.sent).toBe(true);

    const resend = await agent
      .post('/api/auth/resend-verification')
      .set('Origin', 'http://localhost:8080')
      .send({ email: 'does-not-exist@example.com' });
    expect(resend.status).toBe(200);
    expect(resend.body.data.sent).toBe(true);

    const logout = await agent
      .post('/api/auth/logout')
      .set('Origin', 'http://localhost:8080');
    expect(logout.status).toBe(200);

    const afterLogout = await agent.get('/api/auth/me');
    expect(afterLogout.status).toBe(401);
    void signWsToken;
  });

  it('redirects /callback safely on failure and sanitizes open redirects', async () => {
    const adapter: AuthAdapter = {
      ...new GuestOnlyAdapter(),
      async exchangeCode() {
        return {
          provider: AuthProviderKind.SUPABASE,
          subject: 'supa-cb-1',
          email: 'cb@example.com',
          emailVerified: true,
          firstName: 'Call',
          lastName: 'Back',
          profileImageUrl: null,
        };
      },
    };
    const app = buildApp(adapter);

    const missing = await request(app).get('/api/auth/callback');
    expect(missing.status).toBe(302);
    expect(missing.headers.location).toBe('/login?error=auth_callback_failed');

    const evilNext = await request(app).get('/api/auth/callback?code=abc&next=https://evil.com');
    expect(evilNext.status).toBe(302);
    expect(evilNext.headers.location).toBe('/dashboard');
  });

  it('forwards { req, res } on /forgot-password for PKCE verifier cookies and persists emailVerified on /callback', async () => {
    let capturedResetCtx: unknown = null;
    const adapter: AuthAdapter = {
      ...new GuestOnlyAdapter(),
      async sendPasswordReset(_email, _redirectTo, ctx) {
        capturedResetCtx = ctx;
      },
      async verifyOtp() {
        return {
          provider: AuthProviderKind.SUPABASE,
          subject: 'supa-verify-1',
          email: 'pending-verify@example.com',
          emailVerified: false,
          firstName: 'Verify',
          lastName: 'User',
          profileImageUrl: null,
        };
      },
    };
    const user = await prismaMock.user.create({
      data: {
        id: 'canon-verify-1',
        email: 'pending-verify@example.com',
        passwordHash: 'SUPABASE_AUTH_MANAGED',
        firstName: 'Verify',
        lastName: 'User',
        role: UserRole.USER,
        emailVerified: false,
      },
    });
    await prismaMock.userIdentity.create({
      data: {
        userId: user.id,
        provider: AuthProviderKind.SUPABASE,
        providerSubject: 'supa-verify-1',
        email: user.email,
      },
    });

    const app = buildApp(adapter);

    const forgot = await request(app)
      .post('/api/auth/forgot-password')
      .set('Origin', 'http://localhost:8080')
      .send({ email: 'pending-verify@example.com' });
    expect(forgot.status).toBe(200);
    expect(capturedResetCtx).toMatchObject({ req: expect.any(Object), res: expect.any(Object) });

    const cb = await request(app).get('/api/auth/callback?token_hash=tok123&type=email');
    expect(cb.status).toBe(302);
    expect(cb.headers.location).toBe('/dashboard');

    const refreshed = await prismaMock.user.findUnique({ where: { id: user.id } });
    expect(refreshed?.emailVerified).toBe(true);
  });

  it('reports authenticated flag on /status, preserves allowlisted callback deep links, and refuses stale-email verification promotion', async () => {
    const app = buildApp(new LocalSessionAdapter(prismaMock));
    const agent = request.agent(app);

    const guestStatus = await agent.get('/api/auth/status');
    expect(guestStatus.status).toBe(200);
    expect(guestStatus.body.data.authenticated).toBe(false);

    await agent
      .post('/api/auth/register')
      .set('Origin', 'http://localhost:8080')
      .send({
        email: 'status-user@example.com',
        password: 'Password123!',
        firstName: 'Status',
        lastName: 'User',
      });
    const authedStatus = await agent.get('/api/auth/status');
    expect(authedStatus.status).toBe(200);
    expect(authedStatus.body.data.authenticated).toBe(true);

    // Callback allows safe deep links under allowlisted prefixes, rejects unknown prefixes
    const cbApp = buildApp({
      ...new GuestOnlyAdapter(),
      async exchangeCode() {
        return {
          provider: AuthProviderKind.SUPABASE,
          subject: 'supa-deep-link',
          email: 'deep@example.com',
          emailVerified: true,
          firstName: 'Deep',
          lastName: 'Link',
          profileImageUrl: null,
        };
      },
    });
    const deepRes = await request(cbApp).get(
      '/api/auth/callback?code=abc&next=%2Fdashboard%2Fsettings%3Ftab%3Dprofile',
    );
    expect(deepRes.status).toBe(302);
    expect(deepRes.headers.location).toBe('/dashboard/settings?tab=profile');

    const badPrefixRes = await request(cbApp).get('/api/auth/callback?code=abc&next=%2Funknown-route');
    expect(badPrefixRes.status).toBe(302);
    expect(badPrefixRes.headers.location).toBe('/dashboard');

    // Stale pre-email-change verified JWT must NOT promote newly changed canonical email
    const changed = await prismaMock.user.create({
      data: {
        id: 'canon-changed-email',
        email: 'new@example.com',
        passwordHash: 'SUPABASE_AUTH_MANAGED',
        firstName: 'Changed',
        lastName: 'Email',
        role: UserRole.USER,
        emailVerified: false,
      },
    });
    await prismaMock.userIdentity.create({
      data: {
        userId: changed.id,
        provider: AuthProviderKind.SUPABASE,
        providerSubject: 'supa-changed-1',
        email: 'old@example.com',
      },
    });
    const { UserService } = await import('../../lib/services/user.service');
    const result = await new UserService(prismaMock).findOrCreateByIdentity({
      provider: AuthProviderKind.SUPABASE,
      providerSubject: 'supa-changed-1',
      email: 'old@example.com',
      emailVerified: true,
    });
    expect(result.emailVerified).toBe(false);
    const persisted = await prismaMock.user.findUnique({ where: { id: changed.id } });
    expect(persisted?.emailVerified).toBe(false);
  });
});
