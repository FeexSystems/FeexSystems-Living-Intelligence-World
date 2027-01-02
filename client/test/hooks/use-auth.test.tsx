import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

const navigateSpy = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigateSpy };
});

const toastSpy = vi.fn();
vi.mock('@/hooks/use-toast', () => ({
  toast: (payload: unknown) => toastSpy(payload),
}));

type Role = 'USER' | 'ADMIN' | 'SUPER_ADMIN';

interface MockAuthUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  emailVerified: boolean;
}

const mockCtx = {
  user: null as MockAuthUser | null,
  providers: [] as string[],
  authStatus: {
    authMode: 'supabase-bff' as const,
    configured: true,
    providers: { email: true, google: true, github: true },
    legacyFirebaseFallback: false,
  },
  isAuthenticated: false,
  isLoading: false,
  error: null as string | null,
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  startOAuth: vi.fn(),
  verifyEmail: vi.fn(),
  resendVerificationEmail: vi.fn(),
  forgotPassword: vi.fn(),
  resetPassword: vi.fn(),
  refreshProfile: vi.fn(),
  getWsToken: vi.fn(),
  clearError: vi.fn(),
};

vi.mock('@/lib/auth-context', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth-context')>();
  return {
    ...actual,
    useAuthContext: () => mockCtx,
  };
});

const { apiClientMocks } = vi.hoisted(() => ({
  apiClientMocks: {
    put: vi.fn(),
    upload: vi.fn(),
  },
}));

vi.mock('@/lib/api-client', () => ({
  apiClient: apiClientMocks,
}));

import { useAuth } from '@/hooks/use-auth';

function wrapper({ children }: { children: ReactNode }) {
  return <MemoryRouter>{children}</MemoryRouter>;
}

function renderUseAuth() {
  return renderHook(() => useAuth(), { wrapper });
}

describe('useAuth (Phase 3 BFF contract)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCtx.user = null;
    mockCtx.isAuthenticated = false;
    mockCtx.isLoading = false;
    mockCtx.error = null;
    mockCtx.login.mockReset();
    mockCtx.register.mockReset();
    mockCtx.logout.mockReset();
    mockCtx.startOAuth.mockReset();
    mockCtx.verifyEmail.mockReset();
    mockCtx.resendVerificationEmail.mockReset();
    mockCtx.forgotPassword.mockReset();
    mockCtx.resetPassword.mockReset();
    mockCtx.refreshProfile.mockReset();
    mockCtx.getWsToken.mockReset();
    mockCtx.clearError.mockReset();
    apiClientMocks.put.mockReset();
    apiClientMocks.upload.mockReset();
  });

  it('login delegates to AuthContext, toasts, and navigates to sanitized redirectTo', async () => {
    mockCtx.login.mockResolvedValueOnce({ id: 'u1', email: 'a@b.com' });
    const { result } = renderUseAuth();

    await act(async () => {
      await result.current.login('a@b.com', 'Password123!', '/projects');
    });

    expect(mockCtx.login).toHaveBeenCalledWith('a@b.com', 'Password123!');
    expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ title: 'Welcome back!' }));
    expect(navigateSpy).toHaveBeenCalledWith('/projects');

    mockCtx.login.mockResolvedValueOnce({ id: 'u1', email: 'a@b.com' });
    await act(async () => {
      await result.current.login('a@b.com', 'Password123!', 'https://evil.com');
    });
    expect(navigateSpy).toHaveBeenLastCalledWith('/dashboard');
  });

  it('loginWithGoogle and loginWithGitHub invoke startOAuth with sanitized redirectTo', async () => {
    mockCtx.startOAuth.mockResolvedValue(undefined);
    const { result } = renderUseAuth();

    await act(async () => {
      await result.current.loginWithGoogle('/omni');
      await result.current.loginWithGitHub('//evil.com');
    });

    expect(mockCtx.startOAuth).toHaveBeenNthCalledWith(1, 'google', '/omni');
    expect(mockCtx.startOAuth).toHaveBeenNthCalledWith(2, 'github', '/dashboard');
  });

  it('register routes to /verify-email when email verification is required and /dashboard otherwise', async () => {
    mockCtx.register.mockResolvedValueOnce({ user: null, emailVerificationRequired: true });
    const { result } = renderUseAuth();

    await act(async () => {
      await result.current.register({
        email: 'new@example.com',
        password: 'Password123!',
        firstName: 'Ada',
        lastName: 'Lovelace',
      });
    });
    expect(navigateSpy).toHaveBeenLastCalledWith('/verify-email');

    mockCtx.register.mockResolvedValueOnce({
      user: { id: 'u2', email: 'new2@example.com' },
      emailVerificationRequired: false,
    });
    await act(async () => {
      await result.current.register({
        email: 'new2@example.com',
        password: 'Password123!',
        firstName: 'Grace',
        lastName: 'Hopper',
        redirectTo: '/projects',
      });
    });
    expect(navigateSpy).toHaveBeenLastCalledWith('/projects');
  });

  it('verifyEmail, resetPassword, validateResetToken, and resendVerificationEmail call real BFF context actions', async () => {
    mockCtx.verifyEmail.mockResolvedValueOnce({ id: 'u1', emailVerified: true });
    mockCtx.resetPassword.mockResolvedValueOnce(undefined);
    mockCtx.resendVerificationEmail.mockResolvedValueOnce(undefined);

    const { result } = renderUseAuth();

    await act(async () => {
      const verified = await result.current.verifyEmail('hash-123', 'signup');
      expect(verified).toEqual({ id: 'u1', emailVerified: true });
      await result.current.resetPassword('hash-123', 'NewPassword123!');
      await result.current.resendVerificationEmail('ada@example.com');
      expect(await result.current.validateResetToken('hash-123')).toBe(true);
      expect(await result.current.validateResetToken('')).toBe(false);
    });

    expect(mockCtx.verifyEmail).toHaveBeenCalledWith('hash-123', 'signup');
    expect(mockCtx.resetPassword).toHaveBeenCalledWith('NewPassword123!');
    expect(mockCtx.resendVerificationEmail).toHaveBeenCalledWith('ada@example.com');
  });

  it('exposes role helpers (isAdmin, isSuperAdmin, hasRole) and full API surface', () => {
    mockCtx.user = {
      id: 'u-admin',
      email: 'admin@example.com',
      firstName: 'Ad',
      lastName: 'Min',
      role: 'ADMIN',
      emailVerified: true,
    };
    mockCtx.isAuthenticated = true;

    const { result } = renderUseAuth();
    expect(result.current.isAdmin).toBe(true);
    expect(result.current.isSuperAdmin).toBe(false);
    expect(result.current.hasRole('USER')).toBe(true);
    expect(result.current.hasRole('ADMIN')).toBe(true);
    expect(result.current.hasRole('SUPER_ADMIN')).toBe(false);
    expect(typeof result.current.getWsToken).toBe('function');
    expect(typeof result.current.loginWithGitHub).toBe('function');
  });
});
