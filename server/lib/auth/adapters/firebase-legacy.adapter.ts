/**
 * Opt-in legacy Firebase verification-only fallback.
 *
 * Disabled by default (`ENABLE_LEGACY_FIREBASE_AUTH !== 'true'`).
 * Never used for primary login, signup, password reset, or email updates.
 */

import { AuthProviderKind } from '@prisma/client';
import { verifyFirebaseToken } from '../../firebase-admin';
import type { VerifiedPrincipal } from '../auth-adapter';

export function isLegacyFirebaseFallbackEnabled(): boolean {
  return process.env.ENABLE_LEGACY_FIREBASE_AUTH === 'true';
}

export async function verifyLegacyFirebaseBearer(
  token: string,
): Promise<VerifiedPrincipal | null> {
  if (!isLegacyFirebaseFallbackEnabled()) {
    return null;
  }
  try {
    const decoded = await verifyFirebaseToken(token);
    const parts = typeof decoded.name === 'string' ? decoded.name.trim().split(/\s+/) : [];
    return {
      provider: AuthProviderKind.FIREBASE,
      subject: decoded.uid,
      email: decoded.email ? decoded.email.trim().toLowerCase() : null,
      emailVerified: Boolean(decoded.email_verified),
      firstName: parts[0] ?? null,
      lastName: parts.length > 1 ? parts.slice(1).join(' ') : null,
      profileImageUrl: typeof decoded.picture === 'string' ? decoded.picture : null,
    };
  } catch {
    return null;
  }
}
