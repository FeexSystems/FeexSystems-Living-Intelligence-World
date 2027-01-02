/**
 * CSRF Origin/Referer guard and safe same-origin redirect sanitizer
 * for cookie-authenticated Express BFF `/api/auth/*` endpoints.
 */

import type { NextFunction, Request, Response } from 'express';
import { sendError } from '../api-response';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Validate redirect targets strictly to single-leading-slash relative paths
 * to block open-redirect attacks (`//evil.com`, `https://evil.com`, `\evil`).
 */
export function sanitizeRedirectPath(raw: unknown, fallback = '/dashboard'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('://') ||
    trimmed.includes('\\') ||
    /[\r\n\0]/.test(trimmed)
  ) {
    return fallback;
  }
  return trimmed;
}

function parseOrigin(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).origin.toLowerCase();
  } catch {
    return null;
  }
}

function getAllowedOrigins(req: Request): Set<string> {
  const allowed = new Set<string>([
    'http://localhost:8080',
    'http://127.0.0.1:8080',
  ]);
  for (const raw of [process.env.FRONTEND_URL, process.env.CORS_ORIGIN]) {
    if (!raw) continue;
    for (const part of raw.split(',')) {
      const origin = parseOrigin(part.trim());
      if (origin) allowed.add(origin);
    }
  }
  const host = req.get('host');
  if (host) {
    const proto = req.protocol || 'http';
    allowed.add(`${proto}://${host}`.toLowerCase());
    allowed.add(`https://${host}`.toLowerCase());
    allowed.add(`http://${host}`.toLowerCase());
  }
  return allowed;
}

/**
 * Reject cross-origin state-changing requests whose `Origin` or `Referer`
 * header is present and outside the allowed frontend/self origin set.
 */
export function csrfOriginGuard(req: Request, res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const originHeader = req.get('origin');
  const refererHeader = req.get('referer');

  if (!originHeader && !refererHeader) {
    // Non-browser clients (curl/tests/server-to-server) omit Origin & Referer.
    next();
    return;
  }

  const candidateOrigin = originHeader
    ? parseOrigin(originHeader)
    : refererHeader
      ? parseOrigin(refererHeader)
      : null;

  const allowed = getAllowedOrigins(req);
  if (!candidateOrigin || !allowed.has(candidateOrigin)) {
    sendError(req, res, 403, {
      code: 'CSRF_ORIGIN_REJECTED',
      message: 'Cross-origin request rejected',
      details: { type: 'AUTHORIZATION_ERROR' },
    });
    return;
  }

  next();
}
