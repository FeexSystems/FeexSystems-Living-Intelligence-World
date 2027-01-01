/** @vitest-environment node */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AuthProviderKind, UserRole } from '@prisma/client';
import {
  UserService,
  UnverifiedIdentityLinkError,
  toSafeUser,
} from '../user.service';
import { prismaMock } from '../../../test/prisma-mock';

describe('UserService security remediation & identity mapping (Phase 1 / A1.2)', () => {
  let service: UserService;

  beforeEach(() => {
    service = new UserService(prismaMock);
  });

  it('never leaks passwordHash across createUser, createUserByAdmin, findUserById, updateUserEmail, updateUserRole, or toSafeUser', async () => {
    const created = await service.createUser({
      email: 'safe-create@example.com',
      password: 'Password123!',
      firstName: 'Safe',
      lastName: 'Create',
    });
    expect('passwordHash' in created).toBe(false);

    const adminCreated = await service.createUserByAdmin({
      email: 'safe-admin@example.com',
      password: 'Password123!',
      firstName: 'Safe',
      lastName: 'Admin',
      role: UserRole.ADMIN,
      emailVerified: true,
    });
    expect('passwordHash' in adminCreated).toBe(false);

    const found = await service.findUserById(created.id);
    expect(found).not.toBeNull();
    expect('passwordHash' in found!).toBe(false);

    const emailUpdated = await service.updateUserEmail(created.id, 'safe-updated@example.com');
    expect('passwordHash' in emailUpdated).toBe(false);

    const roleUpdated = await service.updateUserRole(created.id, UserRole.ADMIN);
    expect('passwordHash' in roleUpdated).toBe(false);

    const raw = await prismaMock.user.findUnique({ where: { id: created.id } });
    expect(raw?.passwordHash).toMatch(/^\$2/);
    expect('passwordHash' in toSafeUser(raw!)).toBe(false);
  });

  it('verifyPassword rejects provider-managed password markers without throwing', async () => {
    const supaRow = await prismaMock.user.create({
      data: {
        id: 'u-supa-marker',
        email: 'supa-marker@example.com',
        passwordHash: 'SUPABASE_AUTH_MANAGED',
        firstName: 'Supa',
        lastName: 'User',
      },
    });
    const fbRow = await prismaMock.user.create({
      data: {
        id: 'u-fb-marker',
        email: 'fb-marker@example.com',
        passwordHash: 'FIREBASE_AUTH_MANAGED',
        firstName: 'Fb',
        lastName: 'User',
      },
    });

    expect(await service.verifyPassword(supaRow, 'SUPABASE_AUTH_MANAGED')).toBe(false);
    expect(await service.verifyPassword(fbRow, 'FIREBASE_AUTH_MANAGED')).toBe(false);
  });

  it('findOrCreateByIdentity provisions an immutable UUID user + UserIdentity and reuses it on repeat sign-in', async () => {
    const first = await service.findOrCreateByIdentity({
      provider: AuthProviderKind.SUPABASE,
      providerSubject: 'supa-sub-001',
      email: 'New.Supa@Example.com',
      emailVerified: true,
      firstName: 'Ada',
      lastName: 'Lovelace',
    });

    expect(first.id).not.toBe('supa-sub-001');
    expect(first.email).toBe('new.supa@example.com');
    expect(first.role).toBe(UserRole.USER);
    expect('passwordHash' in first).toBe(false);

    const identity = await prismaMock.userIdentity.findUnique({
      where: {
        provider_providerSubject: {
          provider: AuthProviderKind.SUPABASE,
          providerSubject: 'supa-sub-001',
        },
      },
    });
    expect(identity?.userId).toBe(first.id);

    const second = await service.findOrCreateByIdentity({
      provider: AuthProviderKind.SUPABASE,
      providerSubject: 'supa-sub-001',
      email: 'new.supa@example.com',
      emailVerified: true,
    });
    expect(second.id).toBe(first.id);
  });

  it('links verified Supabase identity onto existing ADMIN row without mutating users.id or role', async () => {
    const existing = await prismaMock.user.create({
      data: {
        id: 'immutable-admin-id',
        email: 'admin-link@example.com',
        passwordHash: 'FIREBASE_AUTH_MANAGED',
        firstName: 'Legacy',
        lastName: 'Admin',
        role: UserRole.ADMIN,
        emailVerified: true,
      },
    });

    const linked = await service.findOrCreateByIdentity({
      provider: AuthProviderKind.SUPABASE,
      providerSubject: 'supa-sub-admin',
      email: 'admin-link@example.com',
      emailVerified: true,
    });

    expect(linked.id).toBe(existing.id);
    expect(linked.role).toBe(UserRole.ADMIN);

    const stillOldId = await prismaMock.user.findUnique({ where: { id: existing.id } });
    expect(stillOldId).not.toBeNull();

    const mapping = await prismaMock.userIdentity.findUnique({
      where: {
        provider_providerSubject: {
          provider: AuthProviderKind.SUPABASE,
          providerSubject: 'supa-sub-admin',
        },
      },
    });
    expect(mapping?.userId).toBe(existing.id);
  });

  it('rejects linking an unverified email identity onto an existing account', async () => {
    await prismaMock.user.create({
      data: {
        id: 'existing-protected-id',
        email: 'protected@example.com',
        passwordHash: 'FIREBASE_AUTH_MANAGED',
        firstName: 'Protected',
        lastName: 'User',
        role: UserRole.ADMIN,
      },
    });

    await expect(
      service.findOrCreateByIdentity({
        provider: AuthProviderKind.SUPABASE,
        providerSubject: 'supa-unverified-attacker',
        email: 'protected@example.com',
        emailVerified: false,
      }),
    ).rejects.toBeInstanceOf(UnverifiedIdentityLinkError);

    await expect(
      service.findOrCreateByIdentity({
        provider: AuthProviderKind.SUPABASE,
        providerSubject: 'supa-unverified-attacker',
        email: 'protected@example.com',
        emailVerified: false,
      }),
    ).rejects.toMatchObject({ code: 'UNVERIFIED_EMAIL_CONFLICT' });
  });

  it('links legacy Firebase UID row via UserIdentity without re-keying users.id', async () => {
    await prismaMock.user.create({
      data: {
        id: 'legacy-fb-uid-77',
        email: 'fb77@example.com',
        passwordHash: 'FIREBASE_AUTH_MANAGED',
        firstName: 'Legacy',
        lastName: 'FB',
        role: UserRole.SUPER_ADMIN,
      },
    });

    const resolved = await service.findOrCreateByIdentity({
      provider: AuthProviderKind.FIREBASE,
      providerSubject: 'legacy-fb-uid-77',
      email: 'fb77@example.com',
      emailVerified: true,
    });

    expect(resolved.id).toBe('legacy-fb-uid-77');
    expect(resolved.role).toBe(UserRole.SUPER_ADMIN);
    const mapping = await prismaMock.userIdentity.findUnique({
      where: {
        provider_providerSubject: {
          provider: AuthProviderKind.FIREBASE,
          providerSubject: 'legacy-fb-uid-77',
        },
      },
    });
    expect(mapping?.userId).toBe('legacy-fb-uid-77');
  });

  it('resolves P2002 race cleanly by re-reading the winning identity row', async () => {
    const winner = await prismaMock.user.create({
      data: {
        id: 'race-winner-id',
        email: 'race-id@example.com',
        passwordHash: 'SUPABASE_AUTH_MANAGED',
        firstName: 'Winner',
        lastName: 'User',
      },
    });
    await prismaMock.userIdentity.create({
      data: {
        userId: winner.id,
        provider: AuthProviderKind.SUPABASE,
        providerSubject: 'supa-race-sub',
        email: 'race-id@example.com',
      },
    });

    const findUniqueIdentitySpy = vi
      .spyOn(prismaMock.userIdentity, 'findUnique')
      .mockResolvedValueOnce(null);
    const createUserSpy = vi
      .spyOn(prismaMock.user, 'create')
      .mockRejectedValueOnce(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));

    const resolved = await service.findOrCreateByIdentity({
      provider: AuthProviderKind.SUPABASE,
      providerSubject: 'supa-race-sub',
      email: 'race-id@example.com',
      emailVerified: true,
    });

    expect(resolved.id).toBe(winner.id);
    expect('passwordHash' in resolved).toBe(false);

    findUniqueIdentitySpy.mockRestore();
    createUserSpy.mockRestore();
  });
});
