/**
 * Shared Socket.IO authentication middleware helper.
 *
 * Accepts (in order):
 *   1. Short-lived HMAC-signed WS ticket (`socket.handshake.auth.token` via `/api/auth/ws-token`)
 *   2. Bearer token (`auth.token` or `headers.authorization`) verified by `AuthAdapter`
 *   3. HttpOnly session cookie (`headers.cookie`) verified by `AuthAdapter`
 *
 * Always resolves the authoritative immutable `public.users.id` and DB `role`.
 * Never trusts `role` claims or raw provider UIDs from tokens.
 */

import type { Request } from 'express';
import type { PrismaClient } from '@prisma/client';
import { parseCookieHeader } from '@supabase/ssr';
import type { Socket } from 'socket.io';
import {
  authenticateRequestPrincipal,
  type AuthAdapter,
} from '../auth/auth-adapter';
import { verifyWsToken } from '../auth/ws-token';
import { prisma as defaultPrisma } from '../database';
import { UserService, type SafeUser } from './user.service';

export interface AuthenticateSocketDeps {
  db?: PrismaClient;
  adapter?: AuthAdapter;
}

function parseCookies(header: unknown): Record<string, string> {
  if (typeof header !== 'string' || !header.trim()) return {};
  const jar: Record<string, string> = {};
  for (const entry of parseCookieHeader(header)) {
    if (entry.value !== undefined) {
      jar[entry.name] = entry.value;
    }
  }
  return jar;
}

export async function authenticateSocket(
  socket: Socket,
  deps: AuthenticateSocketDeps = {},
): Promise<SafeUser> {
  const db = deps.db ?? defaultPrisma;
  const userService = new UserService(db);

  const authTokenRaw = (socket.handshake.auth as Record<string, unknown> | undefined)?.token;
  const authToken = typeof authTokenRaw === 'string' ? authTokenRaw.trim() : '';
  const authHeader =
    typeof socket.handshake.headers?.authorization === 'string'
      ? socket.handshake.headers.authorization
      : undefined;
  const cookieHeader =
    typeof socket.handshake.headers?.cookie === 'string'
      ? socket.handshake.headers.cookie
      : undefined;

  if (!authToken && !authHeader && !cookieHeader) {
    throw new Error('Authentication token required');
  }

  // 1. Short-lived WS ticket bound strictly to canonical users.id.
  if (authToken) {
    const wsClaims = verifyWsToken(authToken);
    if (wsClaims) {
      const user = await userService.findUserById(wsClaims.userId);
      if (!user) {
        throw new Error('Invalid authentication token');
      }
      socket.data.userId = user.id;
      socket.data.user = user;
      return user;
    }
  }

  // 2. Bearer token or HttpOnly session cookie via provider-neutral AuthAdapter.
  // An expired 2-segment HMAC WS ticket must not shadow a valid session cookie.
  const looksLikeJwt = authToken.split('.').length === 3;
  const bearerHeader = looksLikeJwt
    ? `Bearer ${authToken}`
    : authHeader
      ? authHeader
      : undefined;

  const syntheticReq = {
    headers: {
      ...(bearerHeader ? { authorization: bearerHeader } : {}),
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
    },
    cookies: parseCookies(cookieHeader),
  } as unknown as Request;

  let principal = await authenticateRequestPrincipal(syntheticReq, {
    adapter: deps.adapter,
    db,
  });

  // If a stale Bearer token failed and a session cookie is present, retry cookie-only.
  if (!principal && bearerHeader && cookieHeader) {
    const cookieOnlyReq = {
      headers: { cookie: cookieHeader },
      cookies: parseCookies(cookieHeader),
    } as unknown as Request;
    principal = await authenticateRequestPrincipal(cookieOnlyReq, {
      adapter: deps.adapter,
      db,
    });
  }

  if (!principal) {
    throw new Error('Invalid authentication token');
  }

  const user = await userService.findOrCreateByIdentity({
    provider: principal.provider,
    providerSubject: principal.subject,
    email: principal.email,
    emailVerified: principal.emailVerified,
    firstName: principal.firstName,
    lastName: principal.lastName,
    profileImageUrl: principal.profileImageUrl,
  });

  socket.data.userId = user.id;
  socket.data.user = user;
  return user;
}
