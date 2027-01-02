import { AuthProviderKind, PrismaClient, User, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { 
  RegisterUserInput, 
  UpdateUserProfileInput, 
  CreateUserInput,
  isSafeProfileImageUrl
} from '../validations/user';
import { AuthError } from '../auth';

export type SafeUser = Omit<User, 'passwordHash'>;

/** Strip `passwordHash` reliably before returning any User record outside auth flows. */
export function toSafeUser(user: User): SafeUser {
  const { passwordHash: _passwordHash, ...safe } = user;
  return safe;
}

export class UnverifiedIdentityLinkError extends Error {
  readonly code = 'UNVERIFIED_EMAIL_CONFLICT';

  constructor(message: string) {
    super(message);
    this.name = 'UnverifiedIdentityLinkError';
  }
}

/**
 * Detect a Prisma unique-constraint violation (P2002).
 *
 * Used to make the first-sign-in provisioning path idempotent under
 * concurrent requests: two parallel first-time requests can both attempt to
 * create the row, and exactly one of them must win.
 */
function isUniqueConstraintError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const code = (error as { code?: unknown }).code;
  return code === 'P2002';
}

export class UserService {
  constructor(private prisma: PrismaClient) {}
  /**
   * Create a new user
   */
  async createUser(userData: RegisterUserInput): Promise<Omit<User, 'passwordHash'>> {
    const hashedPassword = await bcrypt.hash(userData.password, 12);

    const user = await this.prisma.user.create({
      data: {
        id: crypto.randomUUID(),
        email: userData.email.toLowerCase(),
        passwordHash: hashedPassword,
        firstName: userData.firstName,
        lastName: userData.lastName,
      },
    });

    // Return user without password hash
    return toSafeUser(user);
  }

  /**
   * Create user by admin (with additional options)
   */
  async createUserByAdmin(userData: CreateUserInput): Promise<Omit<User, 'passwordHash'>> {
    const hashedPassword = await bcrypt.hash(userData.password, 12);

    const user = await this.prisma.user.create({
      data: {
        id: crypto.randomUUID(),
        email: userData.email.toLowerCase(),
        passwordHash: hashedPassword,
        firstName: userData.firstName,
        lastName: userData.lastName,
        role: userData.role || UserRole.USER,
        emailVerified: userData.emailVerified || false,
      },
    });

    return toSafeUser(user);
  }

  /**
   * Find user by email
   */
  async findUserByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
    });
  }

  /**
   * Find user by ID
   */
  async findUserById(id: string): Promise<Omit<User, 'passwordHash'> | null> {
    const user = await this.prisma.user.findUnique({
      where: { id },
    });

    if (!user) return null;

    return toSafeUser(user);
  }

  /**
   * Find user by ID with password (for authentication)
   */
  async findUserByIdWithPassword(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({
      where: { id },
    });
  }

  /**
   * Provider-neutral identity resolver backed by `user_identities`.
   *
   * `public.users.id` is IMMUTABLE so none of the 25+ non-FK actor/owner columns
   * referencing `users.id` are ever orphaned when linking or migrating providers.
   * Roles are never copied from upstream claims or metadata.
   */
  async findOrCreateByIdentity(params: {
    provider: AuthProviderKind;
    providerSubject: string;
    email?: string | null;
    emailVerified?: boolean;
    firstName?: string | null;
    lastName?: string | null;
    profileImageUrl?: string | null;
    updateExistingProfile?: boolean;
  }): Promise<SafeUser> {
    const {
      provider,
      providerSubject,
      email,
      emailVerified,
      firstName,
      lastName,
      profileImageUrl,
      updateExistingProfile = false,
    } = params;

    const normalizedEmail = email?.trim().toLowerCase() || null;

    const maybeRefreshProfile = async (user: User): Promise<SafeUser> => {
      const emailMatchesCanonical = Boolean(
        normalizedEmail && normalizedEmail === user.email.toLowerCase(),
      );
      if (!updateExistingProfile) {
        // Only promote emailVerified when the provider's verified email matches
        // the canonical address (prevents stale pre-email-change JWTs from
        // re-verifying a newly changed canonical email).
        if (emailVerified === true && !user.emailVerified && emailMatchesCanonical) {
          const verifiedUser = await this.prisma.user.update({
            where: { id: user.id },
            data: { emailVerified: true },
          });
          return toSafeUser(verifiedUser);
        }
        return toSafeUser(user);
      }
      const nextEmailVerified =
        emailVerified === true && emailMatchesCanonical
          ? true
          : emailVerified !== undefined && !user.emailVerified && emailMatchesCanonical
            ? emailVerified
            : undefined;
      const updated = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          ...(normalizedEmail ? { email: normalizedEmail } : {}),
          ...(firstName ? { firstName } : {}),
          ...(lastName ? { lastName } : {}),
          ...(profileImageUrl ? { profileImageUrl } : {}),
          ...(nextEmailVerified !== undefined ? { emailVerified: nextEmailVerified } : {}),
        },
      });
      return toSafeUser(updated);
    };

    const attachIdentity = async (userId: string): Promise<void> => {
      try {
        await this.prisma.userIdentity.create({
          data: {
            userId,
            provider,
            providerSubject,
            email: normalizedEmail,
          },
        });
      } catch (error: unknown) {
        if (!isUniqueConstraintError(error)) {
          throw error;
        }
      }
    };

    // 1. Existing UserIdentity mapping -> immutable users.id.
    const existingIdentity = await this.prisma.userIdentity.findUnique({
      where: {
        provider_providerSubject: { provider, providerSubject },
      },
    });
    if (existingIdentity) {
      const linkedUser = await this.prisma.user.findUnique({
        where: { id: existingIdentity.userId },
      });
      if (linkedUser) {
        return maybeRefreshProfile(linkedUser);
      }
    }

    // 2. Legacy Firebase UID already stored as users.id -> link without re-keying.
    if (provider === AuthProviderKind.FIREBASE) {
      const legacyByUid = await this.prisma.user.findUnique({
        where: { id: providerSubject },
      });
      if (legacyByUid) {
        await attachIdentity(legacyByUid.id);
        return maybeRefreshProfile(legacyByUid);
      }
    }

    // 3. Verified email match -> link onto existing immutable users.id (never mutate id/role).
    if (normalizedEmail) {
      const existingByEmail = await this.prisma.user.findUnique({
        where: { email: normalizedEmail },
      });
      if (existingByEmail) {
        if (emailVerified !== true) {
          throw new UnverifiedIdentityLinkError(
            'An account with this email already exists; verify email before linking identity',
          );
        }
        await attachIdentity(existingByEmail.id);
        return maybeRefreshProfile(existingByEmail);
      }
    }

    // 4. First-time user -> mint immutable UUID users.id + linked UserIdentity.
    const fallbackDomain =
      provider === AuthProviderKind.FIREBASE
        ? 'users.noreply.firebaseid.com'
        : 'users.noreply.feexsystems.local';

    try {
      const created = await this.prisma.user.create({
        data: {
          id: crypto.randomUUID(),
          email: normalizedEmail || `${providerSubject}@${fallbackDomain}`,
          passwordHash: `${provider}_AUTH_MANAGED`,
          firstName: firstName || 'Feex',
          lastName: lastName || 'Explorer',
          role: UserRole.USER,
          emailVerified: emailVerified ?? false,
          profileImageUrl: profileImageUrl ?? null,
        },
      });
      await attachIdentity(created.id);
      return toSafeUser(created);
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        const winningIdentity = await this.prisma.userIdentity.findUnique({
          where: {
            provider_providerSubject: { provider, providerSubject },
          },
        });
        if (winningIdentity) {
          const winningUser = await this.prisma.user.findUnique({
            where: { id: winningIdentity.userId },
          });
          if (winningUser) return toSafeUser(winningUser);
        }
        if (normalizedEmail) {
          const winningByEmail = await this.prisma.user.findUnique({
            where: { email: normalizedEmail },
          });
          if (winningByEmail && emailVerified === true) {
            await attachIdentity(winningByEmail.id);
            return toSafeUser(winningByEmail);
          }
        }
      }
      throw error;
    }
  }

  /**
   * Resolve a Firebase-authenticated principal to a local `users` row,
   * provisioning the row on first sign-in.
   *
   * The database is a projection of Firebase Auth identity, so the Firebase UID
   * is the authoritative primary key (`users.id`). A user who authenticated
   * successfully but has no local row yet is a first-time signer-in, not an
   * error — the row is created here with safe, non-privileged defaults.
   *
   * Two cases are reconciled:
   *  1. No row with this UID and no row with this email -> create one.
   *  2. No row with this UID, but a row with this email exists (e.g. created by
   *     the legacy password path, which used a random UUID rather than the
   *     Firebase UID) -> re-key that row onto the Firebase UID so subsequent
   *     lookups by UID resolve. The pre-existing role is preserved in that
   *     case, because the row was already provisioned under an explicit role.
   *
   * New rows always default to `UserRole.USER`; role escalation is an
   * explicit, out-of-band administrative action.
   */
  async findOrCreateFirebaseUser(params: {
    firebaseUid: string;
    email?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    profileImageUrl?: string | null;
    emailVerified?: boolean;
    /**
     * When true, an already-existing row has its profile fields (name, avatar,
     * email-verified flag) refreshed from the supplied claims. The role is
     * never modified. Used by the explicit profile-sync endpoints.
     */
    updateExistingProfile?: boolean;
  }): Promise<Omit<User, 'passwordHash'>> {
    const {
      firebaseUid,
      email,
      firstName,
      lastName,
      profileImageUrl,
      emailVerified,
      updateExistingProfile = false,
    } = params;

    const byUid = await this.prisma.user.findUnique({ where: { id: firebaseUid } });
    if (byUid) {
      if (!updateExistingProfile) {
        return toSafeUser(byUid);
      }

      const updated = await this.prisma.user.update({
        where: { id: firebaseUid },
        data: {
          ...(email ? { email: email.trim().toLowerCase() } : {}),
          ...(firstName ? { firstName } : {}),
          ...(lastName ? { lastName } : {}),
          ...(profileImageUrl ? { profileImageUrl } : {}),
          ...(emailVerified !== undefined ? { emailVerified } : {}),
        },
      });
      return toSafeUser(updated);
    }

    const normalizedEmail = email?.trim().toLowerCase();
    const byEmail = normalizedEmail
      ? await this.prisma.user.findUnique({ where: { email: normalizedEmail } })
      : null;

    if (byEmail) {
      // Re-key the pre-existing row onto the Firebase UID.
      const rekeyed = await this.prisma.user.update({
        where: { id: byEmail.id },
        data: {
          id: firebaseUid,
          ...(firstName ? { firstName } : {}),
          ...(lastName ? { lastName } : {}),
          ...(profileImageUrl ? { profileImageUrl } : {}),
          ...(emailVerified !== undefined ? { emailVerified } : {}),
        },
      });
      return toSafeUser(rekeyed);
    }

    let created: User;
    try {
      created = await this.prisma.user.create({
        data: {
          id: firebaseUid,
          email: normalizedEmail || `${firebaseUid}@users.noreply.firebaseid.com`,
          // Firebase Auth owns credentials; there is no local password to verify.
          passwordHash: 'FIREBASE_AUTH_MANAGED',
          firstName: firstName || 'Feex',
          lastName: lastName || 'Explorer',
          role: UserRole.USER,
          emailVerified: emailVerified ?? false,
          profileImageUrl: profileImageUrl ?? null,
        },
      });
    } catch (error: unknown) {
      // Unique-violation race: two concurrent first requests both tried to
      // create the row. The winner's row is authoritative, so re-read it.
      if (isUniqueConstraintError(error)) {
        const existing = await this.prisma.user.findUnique({
          where: { id: firebaseUid },
        });
        if (existing) {
          return toSafeUser(existing);
        }
      }
      throw error;
    }

    return toSafeUser(created);
  }

  /**
   * Update the mutable profile fields (name, avatar).
   *
   * The email is intentionally NOT part of `UpdateUserProfileInput`. Firebase
   * Auth owns identity, so the email on this row is a projection of the
   * Firebase value. Accepting a body-supplied email would let a caller
   * rewrite the email on their own row and — because legacy rows are re-keyed
   * onto the Firebase UID by email match — that could be used to capture
   * another user's row. Use `updateUserEmail` for that.
   */
  async updateUserProfile(
    userId: string,
    updateData: UpdateUserProfileInput
  ): Promise<Omit<User, 'passwordHash'>> {
    // Defence in depth: the HTTP layer already rejects `email`/`role` (and any
    // other unknown key) through `updateUserProfileSchema.strict()`. The
    // service re-whitelists the fields it is allowed to touch so that a future
    // caller cannot smuggle a privileged column through this method.
    const dataToUpdate: Record<string, unknown> = {};

    if (typeof updateData.firstName === 'string') {
      dataToUpdate.firstName = updateData.firstName;
    }
    if (typeof updateData.lastName === 'string') {
      dataToUpdate.lastName = updateData.lastName;
    }
    if (updateData.profileImageUrl !== undefined) {
      if (updateData.profileImageUrl !== null && !isSafeProfileImageUrl(updateData.profileImageUrl)) {
        throw new AuthError(
          'Image URL must be an http(s) URL or a server-hosted upload path',
          'INVALID_PROFILE_IMAGE_URL',
          400
        );
      }
      dataToUpdate.profileImageUrl = updateData.profileImageUrl;
    }

    // `email` and `role` are NEVER writable here — Firebase Auth owns the
    // email and role escalation is an explicit, out-of-band administrative
    // action (see `admin.service.ts`).

    dataToUpdate.updatedAt = new Date();

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: dataToUpdate,
    });

    const { passwordHash: _passwordHash, ...userWithoutPassword } = user;
    return userWithoutPassword;
  }

  /**
   * Mirror a Firebase-verified email change onto the local projection.
   *
   * This is only ever called AFTER Firebase Auth has accepted the new
   * address, so the email is already known to be unique and verified there.
   * The local row is updated to match — never the other way around.
   */
  async updateUserEmail(
    userId: string,
    email: string
  ): Promise<Omit<User, 'passwordHash'>> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        email: email.toLowerCase(),
        emailVerified: false,
        updatedAt: new Date(),
      },
    });

    return toSafeUser(user);
  }

  /**
   * Update user password
   */
  async updateUserPassword(userId: string, newPassword: string): Promise<void> {
    const hashedPassword = await bcrypt.hash(newPassword, 12);

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: hashedPassword,
        updatedAt: new Date(),
      },
    });
  }

  /**
   * Verify user password
   */
  async verifyPassword(user: User, password: string): Promise<boolean> {
    if (!user.passwordHash || !user.passwordHash.startsWith('$2')) {
      return false;
    }
    return bcrypt.compare(password, user.passwordHash);
  }

  /**
   * Mark email as verified
   */
  async verifyEmail(userId: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        emailVerified: true,
        updatedAt: new Date(),
      },
    });
  }

  /**
   * Update last login timestamp
   */
  async updateLastLogin(userId: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      },
    });
  }

  /**
   * Delete user account
   */
  async deleteUser(userId: string): Promise<void> {
    await this.prisma.user.delete({
      where: { id: userId },
    });
  }

  /**
   * Check if email exists
   */
  async emailExists(email: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      select: { id: true },
    });

    return !!user;
  }

  /**
   * Get user statistics
   */
  async getUserStats(userId: string) {
    const [
      aiRequestsCount,
      repositoriesCount,
      securityScansCount,
      subscriptions,
    ] = await Promise.all([
      this.prisma.aIRequest.count({ where: { userId } }),
      this.prisma.repository.count({ where: { userId } }),
      this.prisma.securityScan.count({ where: { userId } }),
      this.prisma.subscription.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 1,
      }),
    ]);

    return {
      aiRequestsCount,
      repositoriesCount,
      securityScansCount,
      currentSubscription: subscriptions[0] || null,
    };
  }

  /**
   * Get users with pagination
   */
  async getUsers(page: number = 1, limit: number = 10, search?: string) {
    const skip = (page - 1) * limit;
    
    const where = search
      ? {
          OR: [
            { email: { contains: search, mode: 'insensitive' as const } },
            { firstName: { contains: search, mode: 'insensitive' as const } },
            { lastName: { contains: search, mode: 'insensitive' as const } },
          ],
        }
      : {};

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
          emailVerified: true,
          createdAt: true,
          updatedAt: true,
          lastLoginAt: true,
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      users,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Update user role (admin only)
   */
  async updateUserRole(userId: string, role: UserRole): Promise<Omit<User, 'passwordHash'>> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        role,
        updatedAt: new Date(),
      },
    });

    return toSafeUser(user);
  }

  /**
   * Get user activity summary
   */
  async getUserActivity(userId: string, days: number = 30) {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const [aiRequests, deployments, securityScans] = await Promise.all([
      this.prisma.aIRequest.findMany({
        where: {
          userId,
          createdAt: { gte: startDate },
        },
        select: {
          id: true,
          serviceId: true,
          status: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.deployment.findMany({
        where: {
          repository: { userId },
          startedAt: { gte: startDate },
        },
        select: {
          id: true,
          status: true,
          startedAt: true,
          completedAt: true,
        },
        orderBy: { startedAt: 'desc' },
      }),
      this.prisma.securityScan.findMany({
        where: {
          userId,
          createdAt: { gte: startDate },
        },
        select: {
          id: true,
          scanType: true,
          status: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      aiRequests,
      deployments,
      securityScans,
      summary: {
        totalAiRequests: aiRequests.length,
        totalDeployments: deployments.length,
        totalSecurityScans: securityScans.length,
        successfulDeployments: deployments.filter(d => d.status === 'SUCCESS').length,
        completedScans: securityScans.filter(s => s.status === 'COMPLETED').length,
      },
    };
  }
}