/**
 * Local JWKS asymmetric JWT verifier for Supabase Auth.
 *
 * Uses Node's built-in `node:crypto` (`createPublicKey({ format: 'jwk' })`) and
 * installed `jsonwebtoken` — zero new dependencies.
 * Never extracts or trusts authorization roles from `user_metadata`.
 */

import crypto from 'node:crypto';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import { AuthError } from '../auth';

export interface VerifiedSupabaseClaims {
  readonly subject: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly profileImageUrl: string | null;
}

export interface VerifySupabaseJwtOptions {
  jwksUrl?: string;
  issuer?: string;
  audience?: string;
  fetchFn?: typeof fetch;
  now?: Date;
}

interface CachedJwks {
  url: string;
  keys: JsonWebKeyWithMeta[];
  fetchedAtMs: number;
}

interface JsonWebKeyWithMeta {
  kid?: string;
  kty?: string;
  use?: string;
  alg?: string;
  [key: string]: unknown;
}

const ALLOWED_ALGS = ['RS256', 'ES256', 'RS384', 'ES384', 'RS512', 'ES512'] as const;
type AllowedAlg = (typeof ALLOWED_ALGS)[number];

const JWKS_TTL_MS = 10 * 60 * 1000;
const JWKS_REFRESH_COOLDOWN_MS = 15 * 1000;
const JWKS_FETCH_TIMEOUT_MS = 5 * 1000;

let jwksCache: CachedJwks | null = null;
let lastForcedRefreshMs = 0;
let inFlightFetch: Promise<JsonWebKeyWithMeta[]> | null = null;

function resolveJwksUrl(explicit?: string): string {
  if (explicit && explicit.trim().length > 0) return explicit.trim();
  if (process.env.SUPABASE_JWKS_URL && process.env.SUPABASE_JWKS_URL.trim().length > 0) {
    return process.env.SUPABASE_JWKS_URL.trim();
  }
  const base = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  return base ? `${base}/auth/v1/.well-known/jwks.json` : '';
}

function resolveExpectedIssuer(explicit?: string): string | undefined {
  if (explicit && explicit.trim().length > 0) return explicit.trim().replace(/\/+$/, '');
  const base = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  return base ? `${base}/auth/v1` : undefined;
}

async function fetchJwksKeys(
  url: string,
  fetchFn: typeof fetch,
  forceRefresh: boolean,
  nowMs: number,
): Promise<JsonWebKeyWithMeta[]> {
  if (
    !forceRefresh &&
    jwksCache &&
    jwksCache.url === url &&
    nowMs - jwksCache.fetchedAtMs < JWKS_TTL_MS
  ) {
    return jwksCache.keys;
  }

  if (inFlightFetch) {
    return inFlightFetch;
  }

  const runFetch = async (): Promise<JsonWebKeyWithMeta[]> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), JWKS_FETCH_TIMEOUT_MS);
    try {
      const response = await fetchFn(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new AuthError(
          `JWKS fetch failed with HTTP ${response.status}`,
          'JWKS_UNAVAILABLE',
          503,
        );
      }
      const body = (await response.json()) as { keys?: unknown };
      if (!Array.isArray(body?.keys)) {
        throw new AuthError('JWKS response missing keys array', 'JWKS_UNAVAILABLE', 503);
      }
      const keys = body.keys.filter(
        (k): k is JsonWebKeyWithMeta => k !== null && typeof k === 'object',
      );
      jwksCache = { url, keys, fetchedAtMs: nowMs };
      return keys;
    } catch (error: unknown) {
      if (error instanceof AuthError) {
        throw error;
      }
      throw new AuthError(
        error instanceof Error ? `JWKS retrieval failed: ${error.message}` : 'JWKS retrieval failed',
        'JWKS_UNAVAILABLE',
        503,
      );
    } finally {
      clearTimeout(timer);
      inFlightFetch = null;
    }
  };

  inFlightFetch = runFetch();
  return inFlightFetch;
}

function splitName(fullName: unknown): { firstName: string | null; lastName: string | null } {
  if (typeof fullName !== 'string') return { firstName: null, lastName: null };
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: null, lastName: null };
  return {
    firstName: parts[0] ?? null,
    lastName: parts.length > 1 ? parts.slice(1).join(' ') : null,
  };
}

function isAllowedAlg(alg: unknown): alg is AllowedAlg {
  return typeof alg === 'string' && (ALLOWED_ALGS as readonly string[]).includes(alg);
}

export async function verifySupabaseJwt(
  token: string,
  opts: VerifySupabaseJwtOptions = {},
): Promise<VerifiedSupabaseClaims> {
  const decoded = jwt.decode(token, { complete: true });
  if (!decoded || typeof decoded !== 'object' || !decoded.header) {
    throw new AuthError('Malformed JWT', 'INVALID_TOKEN', 401);
  }

  const alg = decoded.header.alg;
  if (!isAllowedAlg(alg)) {
    throw new AuthError('Unsupported JWT signing algorithm', 'INVALID_TOKEN', 401);
  }

  const jwksUrl = resolveJwksUrl(opts.jwksUrl);
  if (!jwksUrl) {
    throw new AuthError('SUPABASE_JWKS_URL is not configured', 'JWKS_UNAVAILABLE', 503);
  }

  const fetchFn = opts.fetchFn ?? fetch;
  const nowMs = (opts.now ?? new Date()).getTime();
  const kid = typeof decoded.header.kid === 'string' ? decoded.header.kid : undefined;

  let keys = await fetchJwksKeys(jwksUrl, fetchFn, false, nowMs);
  let matched = kid ? keys.find((k) => k.kid === kid) : keys[0];

  if (!matched && kid) {
    const canForceRefresh =
      Boolean(opts.fetchFn) || nowMs - lastForcedRefreshMs >= JWKS_REFRESH_COOLDOWN_MS;
    if (canForceRefresh) {
      lastForcedRefreshMs = nowMs;
      keys = await fetchJwksKeys(jwksUrl, fetchFn, true, nowMs);
      matched = keys.find((k) => k.kid === kid);
    }
  }

  if (!matched) {
    throw new AuthError('No matching signing key found in JWKS', 'INVALID_TOKEN', 401);
  }

  let publicKeyPem: string;
  try {
    const keyObj = crypto.createPublicKey({
      key: matched as crypto.JsonWebKey,
      format: 'jwk',
    });
    publicKeyPem = keyObj.export({ type: 'spki', format: 'pem' }).toString();
  } catch {
    throw new AuthError('Invalid JWK public key', 'INVALID_TOKEN', 401);
  }

  let verified: JwtPayload;
  try {
    const result = jwt.verify(token, publicKeyPem, {
      algorithms: [alg],
      clockTimestamp: Math.floor(nowMs / 1000),
    });
    if (typeof result === 'string') {
      throw new Error('Unexpected string JWT payload');
    }
    verified = result;
  } catch (error: unknown) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new AuthError('Token expired', 'TOKEN_EXPIRED', 401);
    }
    throw new AuthError('Invalid or expired token', 'INVALID_TOKEN', 401);
  }

  const expectedIssuer = resolveExpectedIssuer(opts.issuer);
  if (expectedIssuer && verified.iss && verified.iss.replace(/\/+$/, '') !== expectedIssuer) {
    throw new AuthError('Invalid token issuer', 'INVALID_TOKEN', 401);
  }

  const expectedAudience = opts.audience ?? 'authenticated';
  if (verified.aud !== undefined) {
    const audList = Array.isArray(verified.aud) ? verified.aud : [verified.aud];
    if (!audList.includes(expectedAudience)) {
      throw new AuthError('Invalid token audience', 'INVALID_TOKEN', 401);
    }
  }

  const subject = typeof verified.sub === 'string' ? verified.sub.trim() : '';
  if (!subject) {
    throw new AuthError('Token missing subject claim', 'INVALID_TOKEN', 401);
  }

  const email = typeof verified.email === 'string' ? verified.email.trim().toLowerCase() : null;
  const emailVerified =
    verified.email_verified === true ||
    typeof verified.email_confirmed_at === 'string' ||
    typeof (verified.user_metadata as Record<string, unknown> | undefined)?.email_verified === 'boolean' &&
      (verified.user_metadata as Record<string, unknown>).email_verified === true;

  // Profile display metadata ONLY — never read or trust `role` from user_metadata.
  const meta =
    verified.user_metadata && typeof verified.user_metadata === 'object'
      ? (verified.user_metadata as Record<string, unknown>)
      : {};
  const split = splitName(meta.full_name ?? meta.name);
  const firstName =
    typeof meta.first_name === 'string' && meta.first_name.trim()
      ? meta.first_name.trim()
      : split.firstName;
  const lastName =
    typeof meta.last_name === 'string' && meta.last_name.trim()
      ? meta.last_name.trim()
      : split.lastName;
  const profileImageUrl =
    typeof meta.avatar_url === 'string' && meta.avatar_url.trim()
      ? meta.avatar_url.trim()
      : typeof meta.picture === 'string' && meta.picture.trim()
        ? meta.picture.trim()
        : null;

  return {
    subject,
    email,
    emailVerified,
    firstName,
    lastName,
    profileImageUrl,
  };
}

export function resetJwksCacheForTests(): void {
  jwksCache = null;
  lastForcedRefreshMs = 0;
  inFlightFetch = null;
}
