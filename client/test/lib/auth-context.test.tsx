import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  AuthProvider,
  getAuthSnapshot,
  sanitizeRedirectPath,
  useAuthContext,
} from '@/lib/auth-context';

const wrapper = ({ children }: { children: ReactNode }) => (
  <AuthProvider>{children}</AuthProvider>
);

describe('auth-context (Phase 3 / A3.1)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('sanitizeRedirectPath allows only safe same-origin relative paths', () => {
    expect(sanitizeRedirectPath('/projects?filter=ai#top')).toBe('/projects?filter=ai#top');
    expect(sanitizeRedirectPath('//evil.com')).toBe('/dashboard');
    expect(sanitizeRedirectPath('https://evil.com')).toBe('/dashboard');
    expect(sanitizeRedirectPath('\\evil')).toBe('/dashboard');
    expect(sanitizeRedirectPath('/ok\r\nHeader: bad')).toBe('/dashboard');
    expect(sanitizeRedirectPath(null, '/login')).toBe('/login');
  });

  it('hydrates /api/auth/me with credentials: include and never writes localStorage access tokens', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/status')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              authMode: 'supabase-bff',
              configured: true,
              providers: { email: true, google: true, github: true },
              legacyFirebaseFallback: false,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/auth/me')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              user: {
                id: 'u-canon-1',
                email: 'ada@feexsystems.codes',
                firstName: 'Ada',
                lastName: 'Lovelace',
                role: 'ADMIN',
                emailVerified: true,
              },
              providers: ['SUPABASE'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ success: false }), { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const { result } = renderHook(() => useAuthContext(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user?.id).toBe('u-canon-1');
    expect(result.current.providers).toEqual(['SUPABASE']);
    expect(getAuthSnapshot().isAuthenticated).toBe(true);
    expect(localStorage.getItem('feex_access_token')).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/me',
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('login() rejects when canonical profile cannot be hydrated (prevents false Welcome Back toast)', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/status')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              authMode: 'supabase-bff',
              configured: true,
              providers: { email: true, google: true, github: true },
              legacyFirebaseFallback: false,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/auth/login')) {
        return new Response(JSON.stringify({ success: true, data: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ success: false, error: { message: 'Unauthorized' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const { result } = renderHook(() => useAuthContext(), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await expect(result.current.login('ada@feexsystems.codes', 'Password123!')).rejects.toThrow(
        /could not be loaded/i,
      );
    });
    expect(result.current.isAuthenticated).toBe(false);
  });

  it('logout() rejects and retains authenticated state on HTTP 500, then clears on 200', async () => {
    let failLogout = true;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/status')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              authMode: 'supabase-bff',
              configured: true,
              providers: { email: true, google: true, github: true },
              legacyFirebaseFallback: false,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/auth/me')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              user: {
                id: 'u-logout-1',
                email: 'ada@feexsystems.codes',
                firstName: 'Ada',
                lastName: 'Lovelace',
                role: 'USER',
                emailVerified: true,
              },
              providers: ['SUPABASE'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/auth/logout')) {
        if (failLogout) {
          return new Response(
            JSON.stringify({ success: false, error: { message: 'Logout upstream failed' } }),
            { status: 500, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ success: true, data: { loggedOut: true } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ success: false }), { status: 404 });
    }) as typeof fetch;

    const { result } = renderHook(() => useAuthContext(), { wrapper });
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    await act(async () => {
      await expect(result.current.logout()).rejects.toThrow(/Logout upstream failed/i);
    });
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user?.id).toBe('u-logout-1');

    failLogout = false;
    await act(async () => {
      await result.current.logout();
    });
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
  });

  it('skips /api/auth/me when /api/auth/status reports authenticated: false (avoids guest 401 console error)', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/status')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              authMode: 'supabase-bff',
              configured: true,
              providers: { email: true, google: true, github: true },
              legacyFirebaseFallback: false,
              authenticated: false,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch to ${url}`);
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const { result } = renderHook(() => useAuthContext(), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/status', expect.any(Object));
  });
});
