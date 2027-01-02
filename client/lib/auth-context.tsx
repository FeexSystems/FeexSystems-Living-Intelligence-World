/**
 * Canonical Provider-Neutral Client AuthContext (`useAuthContext()`).
 *
 * Talks exclusively to Express BFF `/api/auth/*` with `credentials: 'include'`
 * (HttpOnly session cookies). Zero access tokens are persisted in `localStorage`.
 *
 * Eliminates the `useAuthStore` split-brain and guarantees `login()` only
 * resolves after the canonical `user` row is hydrated from the server.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: 'USER' | 'ADMIN' | 'SUPER_ADMIN';
  emailVerified: boolean;
  profileImageUrl?: string | null;
  createdAt?: string;
  updatedAt?: string;
  lastLoginAt?: string | null;
}

export interface AuthStatusInfo {
  authMode: 'supabase-bff' | 'local-session' | 'guest-only';
  configured: boolean;
  providers: {
    email: boolean;
    google: boolean;
    github: boolean;
  };
  legacyFirebaseFallback: boolean;
  readonly authenticated?: boolean;
}

export interface AuthSnapshot {
  user: AuthUser | null;
  isAuthenticated: boolean;
}

type SnapshotListener = (snapshot: AuthSnapshot) => void;

let currentSnapshot: AuthSnapshot = {
  user: null,
  isAuthenticated: false,
};
const snapshotListeners = new Set<SnapshotListener>();

function updateAuthSnapshot(user: AuthUser | null): void {
  currentSnapshot = {
    user,
    isAuthenticated: Boolean(user),
  };
  for (const listener of snapshotListeners) {
    listener(currentSnapshot);
  }
}

export function getAuthSnapshot(): AuthSnapshot {
  return currentSnapshot;
}

export function subscribeAuthSnapshot(listener: SnapshotListener): () => void {
  snapshotListeners.add(listener);
  return () => {
    snapshotListeners.delete(listener);
  };
}

/**
 * Validate redirect targets strictly to single-leading-slash relative paths
 * to prevent open redirects (`//evil.com`, `https://evil.com`, `\evil`, CRLF).
 */
export function sanitizeRedirectPath(
  raw: string | null | undefined,
  fallback = '/dashboard',
): string {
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

interface BffEnvelope<T> {
  success?: boolean;
  data?: T;
  error?: { code?: string; message?: string } | string;
}

async function bffRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: T | null; errorMessage: string | null }> {
  const headers: Record<string, string> = {
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };

  const response = await fetch(`/api/auth${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  let payload: BffEnvelope<T> | null = null;
  try {
    payload = (await response.json()) as BffEnvelope<T>;
  } catch {
    payload = null;
  }

  if (!response.ok || payload?.success === false) {
    const errObj = payload?.error;
    const message =
      typeof errObj === 'object' && errObj?.message
        ? errObj.message
        : typeof errObj === 'string'
          ? errObj
          : `Request failed (${response.status})`;
    return {
      ok: false,
      status: response.status,
      data: null,
      errorMessage: message,
    };
  }

  return {
    ok: true,
    status: response.status,
    data: (payload?.data ?? null) as T | null,
    errorMessage: null,
  };
}

/**
 * Request a short-lived (60 s) HMAC Socket.IO ticket bound to immutable
 * `public.users.id` using the HttpOnly session cookie.
 */
export async function fetchWsToken(): Promise<string | null> {
  try {
    const res = await bffRequest<{ token?: string }>('/ws-token', { method: 'POST' });
    return res.ok && res.data?.token ? res.data.token : null;
  } catch {
    return null;
  }
}

export interface AuthContextValue {
  user: AuthUser | null;
  providers: string[];
  authStatus: AuthStatusInfo | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (input: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    redirectTo?: string;
  }) => Promise<{ user: AuthUser | null; emailVerificationRequired: boolean }>;
  logout: () => Promise<void>;
  startOAuth: (provider: 'google' | 'github', redirectTo?: string) => Promise<void>;
  verifyEmail: (tokenHash: string, type?: 'signup' | 'email' | 'recovery') => Promise<AuthUser | null>;
  resendVerificationEmail: (email: string) => Promise<void>;
  forgotPassword: (email: string) => Promise<void>;
  resetPassword: (password: string) => Promise<void>;
  refreshProfile: () => Promise<AuthUser | null>;
  getWsToken: () => Promise<string | null>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [providers, setProviders] = useState<string[]>([]);
  const [authStatus, setAuthStatus] = useState<AuthStatusInfo | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const applyUser = useCallback((nextUser: AuthUser | null, nextProviders?: string[]) => {
    setUser(nextUser);
    if (nextProviders) {
      setProviders(nextProviders);
    } else if (!nextUser) {
      setProviders([]);
    }
    updateAuthSnapshot(nextUser);
  }, []);

  const refreshProfile = useCallback(async (): Promise<AuthUser | null> => {
    const res = await bffRequest<{ user?: AuthUser; providers?: string[] }>('/me', {
      method: 'GET',
    });
    if (!res.ok || !res.data?.user) {
      applyUser(null, []);
      return null;
    }
    applyUser(res.data.user, res.data.providers ?? []);
    return res.data.user;
  }, [applyUser]);

  useEffect(() => {
    let active = true;
    const hydrate = async () => {
      try {
        const statusRes = await bffRequest<AuthStatusInfo>('/status', { method: 'GET' }).catch(
          () => null,
        );
        if (!active) return;
        if (statusRes?.ok && statusRes.data) {
          setAuthStatus(statusRes.data);
          // Skip `/me` for confirmed guests so public pages (e.g. `/`) never
          // emit a spurious HTTP 401 browser console error.
          if (statusRes.data.authenticated === false) {
            applyUser(null, []);
            return;
          }
        }
        const meRes = await bffRequest<{ user?: AuthUser; providers?: string[] }>('/me', {
          method: 'GET',
        }).catch(() => null);
        if (!active) return;
        if (meRes?.ok && meRes.data?.user) {
          applyUser(meRes.data.user, meRes.data.providers ?? []);
        } else {
          applyUser(null, []);
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void hydrate();
    return () => {
      active = false;
    };
  }, [applyUser]);

  const login = useCallback(
    async (email: string, password: string): Promise<AuthUser> => {
      setError(null);
      setIsLoading(true);
      try {
        const res = await bffRequest<{ user?: AuthUser }>('/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        if (!res.ok) {
          const message = res.errorMessage || 'Invalid email or password';
          setError(message);
          throw new Error(message);
        }
        const hydrated = res.data?.user ?? (await refreshProfile());
        if (!hydrated) {
          const message = 'Authentication succeeded, but your profile could not be loaded.';
          setError(message);
          throw new Error(message);
        }
        applyUser(hydrated);
        return hydrated;
      } finally {
        setIsLoading(false);
      }
    },
    [applyUser, refreshProfile],
  );

  const register = useCallback(
    async (input: {
      email: string;
      password: string;
      firstName: string;
      lastName: string;
      redirectTo?: string;
    }): Promise<{ user: AuthUser | null; emailVerificationRequired: boolean }> => {
      setError(null);
      setIsLoading(true);
      try {
        const res = await bffRequest<{
          user?: AuthUser | null;
          emailVerificationRequired?: boolean;
        }>('/register', {
          method: 'POST',
          body: JSON.stringify({
            email: input.email,
            password: input.password,
            firstName: input.firstName,
            lastName: input.lastName,
            ...(input.redirectTo ? { redirectTo: sanitizeRedirectPath(input.redirectTo) } : {}),
          }),
        });
        if (!res.ok) {
          const message = res.errorMessage || 'Registration failed';
          setError(message);
          throw new Error(message);
        }
        const createdUser = res.data?.user ?? null;
        if (createdUser && !res.data?.emailVerificationRequired) {
          applyUser(createdUser);
        }
        return {
          user: createdUser,
          emailVerificationRequired: Boolean(res.data?.emailVerificationRequired),
        };
      } finally {
        setIsLoading(false);
      }
    },
    [applyUser],
  );

  const logout = useCallback(async (): Promise<void> => {
    setError(null);
    setIsLoading(true);
    try {
      const res = await bffRequest('/logout', { method: 'POST' });
      if (!res.ok && res.status !== 401) {
        const message = res.errorMessage || 'Failed to sign out';
        setError(message);
        throw new Error(message);
      }
      applyUser(null, []);
    } finally {
      setIsLoading(false);
    }
  }, [applyUser]);

  const startOAuth = useCallback(
    async (provider: 'google' | 'github', redirectTo?: string): Promise<void> => {
      setError(null);
      const res = await bffRequest<{ url?: string }>(`/oauth/${provider}`, {
        method: 'POST',
        body: JSON.stringify({ redirectTo: sanitizeRedirectPath(redirectTo) }),
      });
      if (!res.ok || !res.data?.url) {
        const message = res.errorMessage || `Failed to start ${provider} sign-in`;
        setError(message);
        throw new Error(message);
      }
      window.location.assign(res.data.url);
    },
    [],
  );

  const verifyEmail = useCallback(
    async (
      tokenHash: string,
      type: 'signup' | 'email' | 'recovery' = 'signup',
    ): Promise<AuthUser | null> => {
      setError(null);
      const res = await bffRequest<{ verified?: boolean; user?: AuthUser }>('/verify-email', {
        method: 'POST',
        body: JSON.stringify({ tokenHash, type }),
      });
      if (!res.ok) {
        const message = res.errorMessage || 'Email verification failed';
        setError(message);
        throw new Error(message);
      }
      const nextUser = res.data?.user ?? null;
      if (nextUser) applyUser(nextUser);
      return nextUser;
    },
    [applyUser],
  );

  const resendVerificationEmail = useCallback(async (email: string): Promise<void> => {
    setError(null);
    const res = await bffRequest('/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    if (!res.ok) {
      const message = res.errorMessage || 'Unable to resend verification email';
      setError(message);
      throw new Error(message);
    }
  }, []);

  const forgotPassword = useCallback(async (email: string): Promise<void> => {
    setError(null);
    const res = await bffRequest('/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    if (!res.ok) {
      const message = res.errorMessage || 'Unable to send reset link';
      setError(message);
      throw new Error(message);
    }
  }, []);

  const resetPassword = useCallback(async (password: string): Promise<void> => {
    setError(null);
    const res = await bffRequest('/reset-password', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
    if (!res.ok) {
      const message = res.errorMessage || 'Unable to reset password';
      setError(message);
      throw new Error(message);
    }
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      providers,
      authStatus,
      isAuthenticated: Boolean(user),
      isLoading,
      error,
      login,
      register,
      logout,
      startOAuth,
      verifyEmail,
      resendVerificationEmail,
      forgotPassword,
      resetPassword,
      refreshProfile,
      getWsToken: fetchWsToken,
      clearError,
    }),
    [
      user,
      providers,
      authStatus,
      isLoading,
      error,
      login,
      register,
      logout,
      startOAuth,
      verifyEmail,
      resendVerificationEmail,
      forgotPassword,
      resetPassword,
      refreshProfile,
      clearError,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

const GUEST_AUTH_FALLBACK: AuthContextValue = {
  user: null,
  providers: [],
  authStatus: null,
  isAuthenticated: false,
  isLoading: false,
  error: null,
  login: async () => {
    throw new Error('AuthProvider is not mounted');
  },
  register: async () => {
    throw new Error('AuthProvider is not mounted');
  },
  logout: async () => {},
  startOAuth: async () => {
    throw new Error('AuthProvider is not mounted');
  },
  verifyEmail: async () => null,
  resendVerificationEmail: async () => {},
  forgotPassword: async () => {},
  resetPassword: async () => {
    throw new Error('AuthProvider is not mounted');
  },
  refreshProfile: async () => null,
  getWsToken: async () => null,
  clearError: () => {},
};

export function useAuthContext(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuthContext must be used within an AuthProvider');
  }
  return ctx;
}

/**
 * Optional auth context reader for public navigation/gating surfaces that may
 * render standalone in isolated component tests or Storybook without an
 * enclosing `<AuthProvider>`. Returns a safe read-only guest snapshot.
 */
export function useOptionalAuthContext(): AuthContextValue {
  return useContext(AuthContext) ?? GUEST_AUTH_FALLBACK;
}
