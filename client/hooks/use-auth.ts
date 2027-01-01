/**
 * Canonical Auth Hook — `useAuth`
 *
 * Wraps the provider-neutral `AuthContext` (`@/lib/auth-context`) backed by
 * Express BFF `/api/auth/*` HttpOnly cookies.
 */

import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  sanitizeRedirectPath,
  useAuthContext,
  type AuthUser,
} from '@/lib/auth-context';
import { apiClient } from '@/lib/api-client';
import { toast } from '@/hooks/use-toast';

export function useAuth() {
  const navigate = useNavigate();
  const {
    user,
    providers,
    authStatus,
    isAuthenticated,
    isLoading,
    error,
    login: ctxLogin,
    register: ctxRegister,
    logout: ctxLogout,
    startOAuth,
    verifyEmail: ctxVerifyEmail,
    resendVerificationEmail: ctxResendVerification,
    forgotPassword: ctxForgotPassword,
    resetPassword: ctxResetPassword,
    clearError,
    refreshProfile,
    getWsToken,
  } = useAuthContext();

  const login = useCallback(
    async (email: string, password: string, redirectTo?: string) => {
      try {
        await ctxLogin(email, password);
        toast({
          title: 'Welcome back!',
          description: 'You have been successfully logged in.',
        });
        navigate(sanitizeRedirectPath(redirectTo, '/dashboard'));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'An error occurred';
        toast({
          title: 'Login Failed',
          description: message,
          variant: 'destructive',
        });
        throw err;
      }
    },
    [ctxLogin, navigate],
  );

  const loginWithGoogle = useCallback(
    async (redirectTo?: string) => {
      try {
        await startOAuth('google', sanitizeRedirectPath(redirectTo, '/dashboard'));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Google login failed';
        toast({
          title: 'Login Failed',
          description: message,
          variant: 'destructive',
        });
        throw err;
      }
    },
    [startOAuth],
  );

  const loginWithGitHub = useCallback(
    async (redirectTo?: string) => {
      try {
        await startOAuth('github', sanitizeRedirectPath(redirectTo, '/dashboard'));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'GitHub login failed';
        toast({
          title: 'Login Failed',
          description: message,
          variant: 'destructive',
        });
        throw err;
      }
    },
    [startOAuth],
  );

  const register = useCallback(
    async (userData: {
      email: string;
      password: string;
      firstName: string;
      lastName: string;
      redirectTo?: string;
    }) => {
      try {
        const result = await ctxRegister(userData);
        toast({
          title: 'Account Created!',
          description: result.emailVerificationRequired
            ? 'Welcome to FeexSystems. Please check your email to verify your account.'
            : 'Welcome to FeexSystems. Your account is ready.',
        });
        navigate(result.emailVerificationRequired ? '/verify-email' : sanitizeRedirectPath(userData.redirectTo, '/dashboard'));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'An error occurred';
        toast({
          title: 'Registration Failed',
          description: message,
          variant: 'destructive',
        });
        throw err;
      }
    },
    [ctxRegister, navigate],
  );

  const logout = useCallback(async () => {
    try {
      await ctxLogout();
      toast({
        title: 'Logged Out',
        description: 'You have been successfully logged out.',
      });
      navigate('/login');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Logout failed';
      toast({
        title: 'Error',
        description: message,
        variant: 'destructive',
      });
    }
  }, [ctxLogout, navigate]);

  const forgotPassword = useCallback(
    async (email: string) => {
      try {
        await ctxForgotPassword(email);
        toast({
          title: 'Reset Link Sent',
          description: 'Check your email for password reset instructions.',
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to send reset email';
        toast({
          title: 'Error',
          description: message,
          variant: 'destructive',
        });
        throw err;
      }
    },
    [ctxForgotPassword],
  );

  const resendVerificationEmail = useCallback(
    async (email?: string) => {
      try {
        const target = email || user?.email || '';
        if (!target) {
          throw new Error('Email address is required');
        }
        await ctxResendVerification(target);
        toast({
          title: 'Verification Email Sent',
          description: 'Please check your email for the new verification link.',
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Unable to send verification email';
        toast({
          title: 'Failed to Resend',
          description: message,
          variant: 'destructive',
        });
        throw err;
      }
    },
    [ctxResendVerification, user?.email],
  );

  const hasRole = useCallback(
    (role: 'USER' | 'ADMIN' | 'SUPER_ADMIN') => {
      if (!user) return false;
      const roleHierarchy = { USER: 0, ADMIN: 1, SUPER_ADMIN: 2 };
      return roleHierarchy[user.role] >= roleHierarchy[role];
    },
    [user],
  );

  const verifyEmail = useCallback(
    async (tokenHash: string, type: 'signup' | 'email' | 'recovery' = 'signup') => {
      try {
        return await ctxVerifyEmail(tokenHash, type);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Verification failed';
        toast({
          title: 'Verification Failed',
          description: message,
          variant: 'destructive',
        });
        throw err;
      }
    },
    [ctxVerifyEmail],
  );

  const resetPassword = useCallback(
    async (_token: string, password: string) => {
      try {
        await ctxResetPassword(password);
        toast({
          title: 'Password Updated',
          description: 'Your password has been reset. You can now sign in.',
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Unable to reset password';
        toast({
          title: 'Reset Failed',
          description: message,
          variant: 'destructive',
        });
        throw err;
      }
    },
    [ctxResetPassword],
  );

  const validateResetToken = useCallback(async (token: string): Promise<boolean> => {
    return Boolean(token && token.trim().length > 0);
  }, []);

  const updateProfile = useCallback(
    async (userData: Partial<AuthUser>): Promise<void> => {
      const payload: Record<string, unknown> = {};
      if (typeof userData.firstName === 'string') payload.firstName = userData.firstName;
      if (typeof userData.lastName === 'string') payload.lastName = userData.lastName;
      if (typeof userData.profileImageUrl === 'string') {
        payload.profileImageUrl = userData.profileImageUrl;
      } else if (userData.profileImageUrl === null) {
        payload.profileImageUrl = null;
      }

      if (Object.keys(payload).length === 0) return;

      const response = await apiClient.put<{ data?: { user?: AuthUser }; user?: AuthUser }>(
        '/users/profile',
        payload,
      );
      const updated = response?.data?.user ?? response?.user ?? (await refreshProfile());
      if (updated) {
        toast({
          title: 'Profile Updated',
          description: 'Your profile has been saved.',
        });
      }
    },
    [refreshProfile],
  );

  const changeEmail = useCallback(
    async (email: string): Promise<void> => {
      await apiClient.put('/users/profile/email', { email });
      await refreshProfile();
      toast({
        title: 'Email Updated',
        description: 'Please check your inbox to verify the new address.',
      });
    },
    [refreshProfile],
  );

  const uploadProfileImage = useCallback(async (file: File): Promise<string> => {
    const response = await apiClient.upload<{
      data?: { avatarUrl?: string; user?: AuthUser };
      avatarUrl?: string;
    }>('/users/profile/avatar', file, 'avatar');
    const url = response?.data?.avatarUrl ?? response?.avatarUrl;
    if (!url) {
      throw new Error('The server did not return an image URL.');
    }
    toast({
      title: 'Image Uploaded',
      description: 'Your profile photo has been updated.',
    });
    return url;
  }, []);

  return {
    user,
    providers,
    authStatus,
    isAuthenticated,
    isAdmin: user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN',
    isSuperAdmin: user?.role === 'SUPER_ADMIN',
    isLoading,
    error,
    login,
    loginWithGoogle,
    loginWithGitHub,
    startOAuth,
    register,
    logout,
    forgotPassword,
    resendVerificationEmail,
    verifyEmail,
    resetPassword,
    validateResetToken,
    hasRole,
    updateProfile,
    changeEmail,
    uploadProfileImage,
    clearError,
    refreshProfile,
    getWsToken,
  };
}
