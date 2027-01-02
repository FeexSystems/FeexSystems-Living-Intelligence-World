import { AuthProviderKind, PrismaClient, type User } from '@prisma/client';
import { AuthError } from '../auth';
import { isLegacyFirebaseFallbackEnabled } from '../auth/adapters/firebase-legacy.adapter';
import { resolveActiveAuthAdapter, type AuthAdapter } from '../auth/auth-adapter';
import { updateFirebaseUserEmail } from '../firebase-admin';
import { UserService, toSafeUser, type SafeUser } from './user.service';

/**
 * AuthService — profile operations delegated through the provider-neutral
 * `AuthAdapter` and immutable `public.users.id`.
 */
export class AuthService {
  private userService: UserService;
  private prisma: PrismaClient;
  private adapterFactory: () => AuthAdapter;

  constructor(prisma: PrismaClient, adapterFactory?: () => AuthAdapter) {
    this.prisma = prisma;
    this.userService = new UserService(prisma);
    this.adapterFactory = adapterFactory ?? (() => resolveActiveAuthAdapter(prisma));
  }

  /**
   * Get canonical user profile by immutable `users.id`.
   * Optionally refreshes mutable display fields (never `id`, `email`, or `role`).
   */
  async getProfile(
    userId: string,
    claims?: {
      email?: string | null;
      firstName?: string | null;
      lastName?: string | null;
      profileImageUrl?: string | null;
      emailVerified?: boolean;
      updateExistingProfile?: boolean;
    },
  ): Promise<SafeUser> {
    const existing = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!existing) {
      throw new AuthError('User not found', 'USER_NOT_FOUND', 404);
    }
    if (!claims?.updateExistingProfile) {
      return toSafeUser(existing);
    }
    return this.userService.updateUserProfile(userId, {
      ...(claims.firstName ? { firstName: claims.firstName } : {}),
      ...(claims.lastName ? { lastName: claims.lastName } : {}),
      ...(claims.profileImageUrl !== undefined ? { profileImageUrl: claims.profileImageUrl } : {}),
    });
  }

  /** Update mutable display fields (name, avatar). */
  async updateProfile(
    userId: string,
    updateData: Partial<{ firstName: string; lastName: string; profileImageUrl: string | null }>,
  ): Promise<Omit<User, 'passwordHash'>> {
    return this.userService.updateUserProfile(userId, updateData);
  }

  /**
   * Change the account's email address via the user's linked identity provider
   * (`SUPABASE` primary; opt-in legacy `FIREBASE` fallback; `LOCAL` DB only).
   */
  async changeEmail(userId: string, email: string): Promise<SafeUser> {
    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await this.userService.findUserByEmail(normalizedEmail);
    if (existingUser && existingUser.id !== userId) {
      throw new AuthError('Email is already taken', 'EMAIL_ALREADY_TAKEN', 400);
    }

    const identities = await this.prisma.userIdentity.findMany({
      where: { userId },
    });
    const supabaseIdentity = identities.find((i) => i.provider === AuthProviderKind.SUPABASE);
    const firebaseIdentity = identities.find((i) => i.provider === AuthProviderKind.FIREBASE);

    if (supabaseIdentity) {
      await this.adapterFactory().updateUserEmail(supabaseIdentity.providerSubject, normalizedEmail);
    } else if (firebaseIdentity && isLegacyFirebaseFallbackEnabled()) {
      try {
        await updateFirebaseUserEmail(firebaseIdentity.providerSubject, normalizedEmail);
      } catch {
        throw new AuthError(
          'Unable to update the email address. Please sign out, sign in again and retry.',
          'EMAIL_UPDATE_FAILED',
          400,
        );
      }
    }

    return this.userService.updateUserEmail(userId, normalizedEmail);
  }
}
