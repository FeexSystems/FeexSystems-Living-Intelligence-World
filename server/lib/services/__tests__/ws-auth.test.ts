/** @vitest-environment node */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { AuthProviderKind, UserRole } from '@prisma/client';
import type { Socket } from 'socket.io';
import { prismaMock } from '../../../test/prisma-mock';
import { signWsToken } from '../../auth/ws-token';
import { LocalSessionAdapter } from '../../auth/adapters/local-session.adapter';
import { SessionService } from '../session.service';
import { authenticateSocket } from '../ws-auth';

describe('authenticateSocket (Phase 2 / A2.3)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    (prismaMock as unknown as { reset?: () => void }).reset?.();
    delete process.env.ENABLE_LEGACY_FIREBASE_AUTH;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('rejects sockets without credentials', async () => {
    const socket = { handshake: { auth: {}, headers: {} }, data: {} } as unknown as Socket;
    await expect(authenticateSocket(socket, { db: prismaMock })).rejects.toThrow(
      'Authentication token required',
    );
  });

  it('authenticates short-lived ws-token and returns authoritative DB role', async () => {
    const user = await prismaMock.user.create({
      data: {
        id: 'ws-user-1',
        email: 'ws1@example.com',
        passwordHash: 'SUPABASE_AUTH_MANAGED',
        firstName: 'Ws',
        lastName: 'User',
        role: UserRole.USER,
      },
    });
    const { token } = signWsToken(user.id);
    const socket = {
      handshake: { auth: { token }, headers: {} },
      data: {},
    } as unknown as Socket;

    const authed = await authenticateSocket(socket, { db: prismaMock });
    expect(authed.id).toBe(user.id);
    expect(authed.role).toBe(UserRole.USER);
    expect(socket.data.userId).toBe(user.id);
    expect('passwordHash' in authed).toBe(false);
  });

  it('authenticates via HttpOnly feex_session cookie in local-session mode', async () => {
    const user = await prismaMock.user.create({
      data: {
        id: 'ws-cookie-user',
        email: 'wscookie@example.com',
        passwordHash: 'LOCAL_AUTH_MANAGED',
        firstName: 'Cookie',
        lastName: 'User',
        role: UserRole.ADMIN,
      },
    });
    await prismaMock.userIdentity.create({
      data: {
        userId: user.id,
        provider: AuthProviderKind.LOCAL,
        providerSubject: user.id,
        email: user.email,
      },
    });
    const session = await new SessionService(prismaMock).createSession(
      user.id,
      new Date(Date.now() + 60_000),
    );
    const socket = {
      handshake: {
        auth: {},
        headers: { cookie: `feex_session=${session.token}` },
      },
      data: {},
    } as unknown as Socket;

    const authed = await authenticateSocket(socket, {
      db: prismaMock,
      adapter: new LocalSessionAdapter(prismaMock),
    });
    expect(authed.id).toBe(user.id);
    expect(authed.role).toBe(UserRole.ADMIN);
  });

  it('falls back to valid HttpOnly session cookie when auth.token is an expired 2-segment WS ticket', async () => {
    const user = await prismaMock.user.create({
      data: {
        id: 'ws-expired-ticket-user',
        email: 'wsexp@example.com',
        passwordHash: 'LOCAL_AUTH_MANAGED',
        firstName: 'Expired',
        lastName: 'Ticket',
        role: UserRole.USER,
      },
    });
    await prismaMock.userIdentity.create({
      data: {
        userId: user.id,
        provider: AuthProviderKind.LOCAL,
        providerSubject: user.id,
        email: user.email,
      },
    });
    const session = await new SessionService(prismaMock).createSession(
      user.id,
      new Date(Date.now() + 60_000),
    );
    const expiredTicket = `${Buffer.from(JSON.stringify({ uid: user.id, exp: 1 })).toString('base64url')}.invalidsig`;
    const socket = {
      handshake: {
        auth: { token: expiredTicket },
        headers: { cookie: `feex_session=${session.token}` },
      },
      data: {},
    } as unknown as Socket;

    const authed = await authenticateSocket(socket, {
      db: prismaMock,
      adapter: new LocalSessionAdapter(prismaMock),
    });
    expect(authed.id).toBe(user.id);
    expect(socket.data.userId).toBe(user.id);
  });
});
