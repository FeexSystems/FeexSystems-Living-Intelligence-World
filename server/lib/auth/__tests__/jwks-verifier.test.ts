/** @vitest-environment node */
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  resetJwksCacheForTests,
  verifySupabaseJwt,
} from '../jwks-verifier';

function generateRsaKeyPair(kid: string) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const jwk = {
    ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
    kid,
    use: 'sig',
    alg: 'RS256',
  };
  return { privateKey, jwk };
}

function generateEcKeyPair(kid: string) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  const jwk = {
    ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
    kid,
    use: 'sig',
    alg: 'ES256',
  };
  return { privateKey, jwk };
}

describe('jwks-verifier (Phase 2 / A2.1)', () => {
  const jwksUrl = 'https://auth.example.test/auth/v1/.well-known/jwks.json';
  const issuer = 'https://auth.example.test/auth/v1';

  beforeEach(() => {
    resetJwksCacheForTests();
  });

  it('verifies valid RS256 and ES256 tokens and ignores user_metadata.role', async () => {
    const rsa = generateRsaKeyPair('rsa-1');
    const ec = generateEcKeyPair('ec-1');
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ keys: [rsa.jwk, ec.jwk] }),
    })) as unknown as typeof fetch;

    const rsaToken = jwt.sign(
      {
        sub: 'supa-user-rsa',
        email: 'Ada@Example.com',
        email_verified: true,
        aud: 'authenticated',
        iss: issuer,
        user_metadata: {
          full_name: 'Ada Lovelace',
          role: 'SUPER_ADMIN',
        },
      },
      rsa.privateKey,
      { algorithm: 'RS256', keyid: 'rsa-1', expiresIn: '5m' },
    );

    const claimsRsa = await verifySupabaseJwt(rsaToken, { jwksUrl, issuer, fetchFn });
    expect(claimsRsa.subject).toBe('supa-user-rsa');
    expect(claimsRsa.email).toBe('ada@example.com');
    expect(claimsRsa.emailVerified).toBe(true);
    expect(claimsRsa.firstName).toBe('Ada');
    expect(claimsRsa.lastName).toBe('Lovelace');
    expect('role' in claimsRsa).toBe(false);

    const ecToken = jwt.sign(
      {
        sub: 'supa-user-ec',
        email: 'grace@example.com',
        aud: 'authenticated',
        iss: issuer,
      },
      ec.privateKey,
      { algorithm: 'ES256', keyid: 'ec-1', expiresIn: '5m' },
    );
    const claimsEc = await verifySupabaseJwt(ecToken, { jwksUrl, issuer, fetchFn });
    expect(claimsEc.subject).toBe('supa-user-ec');
    expect(fetchFn).toHaveBeenCalledTimes(1); // served from cache
  });

  it('rejects expired tokens, tampered signatures, alg=none, and refreshes once on unknown kid', async () => {
    const k1 = generateRsaKeyPair('k1');
    const k2 = generateRsaKeyPair('k2');
    let serveRotated = false;
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ keys: serveRotated ? [k1.jwk, k2.jwk] : [k1.jwk] }),
    })) as unknown as typeof fetch;

    const expired = jwt.sign(
      { sub: 'u1', iss: issuer, aud: 'authenticated' },
      k1.privateKey,
      { algorithm: 'RS256', keyid: 'k1', expiresIn: -10 },
    );
    await expect(verifySupabaseJwt(expired, { jwksUrl, issuer, fetchFn })).rejects.toMatchObject({
      code: 'TOKEN_EXPIRED',
    });

    const wrongKey = generateRsaKeyPair('k1');
    const tampered = jwt.sign(
      { sub: 'u1', iss: issuer, aud: 'authenticated' },
      wrongKey.privateKey,
      { algorithm: 'RS256', keyid: 'k1', expiresIn: '5m' },
    );
    await expect(verifySupabaseJwt(tampered, { jwksUrl, issuer, fetchFn })).rejects.toMatchObject({
      code: 'INVALID_TOKEN',
    });

    const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const nonePayload = Buffer.from(JSON.stringify({ sub: 'u1', iss: issuer })).toString('base64url');
    await expect(
      verifySupabaseJwt(`${noneHeader}.${nonePayload}.`, { jwksUrl, issuer, fetchFn }),
    ).rejects.toMatchObject({ code: 'INVALID_TOKEN' });

    // Unknown kid triggers refresh and succeeds after key rotation.
    serveRotated = true;
    const rotatedToken = jwt.sign(
      { sub: 'u-rot', iss: issuer, aud: 'authenticated' },
      k2.privateKey,
      { algorithm: 'RS256', keyid: 'k2', expiresIn: '5m' },
    );
    const rotatedClaims = await verifySupabaseJwt(rotatedToken, { jwksUrl, issuer, fetchFn });
    expect(rotatedClaims.subject).toBe('u-rot');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('classifies HTTP non-2xx and network failures as JWKS_UNAVAILABLE', async () => {
    const k1 = generateRsaKeyPair('k-fail');
    const token = jwt.sign(
      { sub: 'u-net', iss: issuer, aud: 'authenticated' },
      k1.privateKey,
      { algorithm: 'RS256', keyid: 'k-fail', expiresIn: '5m' },
    );

    const http500 = vi.fn(async () => ({
      ok: false,
      status: 500,
      json: async () => ({}),
    })) as unknown as typeof fetch;
    await expect(verifySupabaseJwt(token, { jwksUrl, issuer, fetchFn: http500 })).rejects.toMatchObject({
      code: 'JWKS_UNAVAILABLE',
      statusCode: 503,
    });

    resetJwksCacheForTests();
    const networkErr = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    await expect(verifySupabaseJwt(token, { jwksUrl, issuer, fetchFn: networkErr })).rejects.toMatchObject({
      code: 'JWKS_UNAVAILABLE',
      statusCode: 503,
    });
  });

  it('ignores untrusted user_metadata.email_verified claim', async () => {
    const rsa = generateRsaKeyPair('k-meta');
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ keys: [rsa.jwk] }),
    })) as unknown as typeof fetch;

    const token = jwt.sign(
      {
        sub: 'supa-unverified',
        email: 'unverified@example.com',
        aud: 'authenticated',
        iss: issuer,
        user_metadata: { email_verified: true },
      },
      rsa.privateKey,
      { algorithm: 'RS256', keyid: 'k-meta', expiresIn: '5m' },
    );

    const claims = await verifySupabaseJwt(token, { jwksUrl, issuer, fetchFn });
    expect(claims.emailVerified).toBe(false);
  });
});
