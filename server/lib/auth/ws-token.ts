/**
 * Short-lived HMAC-signed Socket.IO authentication tickets bound strictly
 * to the canonical immutable `public.users.id`.
 * Roles are NEVER encoded in or trusted from WS tickets.
 */

import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

export const WS_TOKEN_TTL_SEC = 60;

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  return (
    process.env.WS_TOKEN_SECRET?.trim() ||
    process.env.ENCRYPTION_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    EPHEMERAL_FALLBACK_SECRET
  );
}

export function signWsToken(userId: string): { token: string; expiresInSec: number } {
  const token = jwt.sign(
    { sub: userId, typ: 'ws' },
    getSigningSecret(),
    { algorithm: 'HS256', expiresIn: WS_TOKEN_TTL_SEC },
  );
  return { token, expiresInSec: WS_TOKEN_TTL_SEC };
}

export function verifyWsToken(token: string): { userId: string } | null {
  try {
    const decoded = jwt.verify(token, getSigningSecret(), {
      algorithms: ['HS256'],
    });
    if (typeof decoded === 'string' || !decoded || typeof decoded !== 'object') {
      return null;
    }
    const payload = decoded as { sub?: unknown; typ?: unknown };
    if (payload.typ !== 'ws' || typeof payload.sub !== 'string' || !payload.sub.trim()) {
      return null;
    }
    return { userId: payload.sub.trim() };
  } catch {
    return null;
  }
}
