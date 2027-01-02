import { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/use-auth';
import { CheckCircle, AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react';
import { NoirAuthShell } from '@/components/noir';

const resetPasswordSchema = z.object({
  password: z.string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, 'Password must contain at least one uppercase letter, one lowercase letter, and one number'),
  confirmPassword: z.string(),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Passwords don't match",
  path: ["confirmPassword"],
});

type ResetPasswordFormData = z.infer<typeof resetPasswordSchema>;

export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [isTokenValid, setIsTokenValid] = useState<boolean | null>(null);
  const [isResetComplete, setIsResetComplete] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const {
    resetPassword,
    validateResetToken,
    verifyEmail,
    isAuthenticated,
    isLoading,
    error,
    clearError,
  } = useAuth();

  const tokenHash = searchParams.get('token_hash');
  const token = tokenHash || searchParams.get('token');

  const {
    register,
    handleSubmit,
    formState: { errors },
    setFocus,
  } = useForm<ResetPasswordFormData>({
    resolver: zodResolver(resetPasswordSchema),
  });

  useEffect(() => {
    clearError();
  }, [clearError]);

  useEffect(() => {
    let active = true;
    const validateToken = async () => {
      if (!token) {
        if (active) setIsTokenValid(isAuthenticated);
        return;
      }
      try {
        // Exchange hash-based recovery links for a real HttpOnly recovery session
        // cookie before showing the password form.
        if (tokenHash && !isAuthenticated && typeof verifyEmail === 'function') {
          await verifyEmail(tokenHash, 'recovery');
          if (!active) return;
          setIsTokenValid(true);
          setTimeout(() => setFocus('password'), 100);
          return;
        }
        const isValid = await validateResetToken(token);
        if (!active) return;
        setIsTokenValid(isValid);
        if (isValid) {
          setTimeout(() => setFocus('password'), 100);
        }
      } catch {
        if (active) setIsTokenValid(false);
      }
    };

    void validateToken();
    return () => {
      active = false;
    };
  }, [token, tokenHash, isAuthenticated, validateResetToken, verifyEmail, setFocus]);

  const onSubmit = async (data: ResetPasswordFormData) => {
    if (!token && !isAuthenticated) return;

    try {
      await resetPassword(token || '', data.password);
      setIsResetComplete(true);
      setTimeout(() => {
        navigate('/login');
      }, 3000);
    } catch {
      // Error is handled by the useAuth hook with toast
    }
  };

  if (isTokenValid === null) {
    return (
      <NoirAuthShell surface="RESET PASSWORD">
        <div className="p-8 text-center space-y-4">
          <Loader2 className="h-8 w-8 animate-spin text-white mx-auto" aria-hidden="true" />
          <h1 className="text-lg font-semibold tracking-tight text-white">Validating Reset Link</h1>
          <p className="text-xs text-white/60">Validating reset link...</p>
        </div>
      </NoirAuthShell>
    );
  }

  if (isTokenValid === false) {
    return (
      <NoirAuthShell surface="RESET PASSWORD">
        <div className="p-6 sm:p-7 text-center space-y-5">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[6px] border border-red-400/25 bg-red-500/10">
            <AlertCircle className="h-5 w-5 text-red-400" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">Invalid Reset Link</h1>
            <p className="mt-1.5 text-xs text-white/60">
              This password reset link is invalid or has expired.
            </p>
          </div>
          <p className="text-xs text-white/60">
            Password reset links expire after 24 hours for security reasons.
          </p>
          <Button asChild className="w-full h-9 rounded-[5px] bg-white text-black font-semibold text-xs hover:bg-white/90">
            <Link to="/forgot-password">
              Request New Reset Link
            </Link>
          </Button>
          <div className="text-xs text-white/60">
            Remember your password?{' '}
            <Link to="/login" className="text-white underline underline-offset-4 hover:text-white/85">
              Sign in
            </Link>
          </div>
        </div>
      </NoirAuthShell>
    );
  }

  if (isResetComplete) {
    return (
      <NoirAuthShell surface="RESET PASSWORD">
        <div className="p-6 sm:p-7 text-center space-y-5">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[6px] border border-emerald-400/25 bg-emerald-500/10">
            <CheckCircle className="h-5 w-5 text-emerald-400" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">Password Reset Complete</h1>
            <p className="mt-1.5 text-xs text-white/60">
              Your password has been successfully updated.
            </p>
          </div>
          <p className="text-xs text-white/60">
            You will be redirected to the login page in a few seconds.
          </p>
          <Button asChild className="w-full h-9 rounded-[5px] bg-white text-black font-semibold text-xs hover:bg-white/90">
            <Link to="/login">
              Continue to Login
            </Link>
          </Button>
        </div>
      </NoirAuthShell>
    );
  }

  return (
    <NoirAuthShell surface="RESET PASSWORD">
      <div className="p-6 sm:p-7">
        <div className="mb-6">
          <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/60 mb-2">
            FeexSystems · Recovery
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Set New Password</h1>
          <p className="mt-1 text-xs text-white/60">
            Enter your new password below
          </p>
        </div>

        <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="password" className="text-xs text-white/85">New Password</Label>
            <div id="password-requirements" className="text-[11px] text-white/60 leading-relaxed">
              Must contain at least 8 characters with uppercase, lowercase, and number
            </div>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                enterKeyHint="next"
                required
                placeholder="Enter your new password"
                {...register('password')}
                data-testid="password-input"
                aria-invalid={errors.password ? 'true' : 'false'}
                aria-describedby={errors.password ? 'password-requirements password-error' : 'password-requirements'}
                className="h-9 rounded-[5px] border-white/[0.14] bg-[#111111] pr-10 font-mono text-xs text-white placeholder:text-white/55"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-pressed={showPassword}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-[4px] p-1 text-white/60 hover:text-white transition-colors"
              >
                {showPassword ? <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
            </div>
            {errors.password && (
              <div id="password-error" className="text-xs text-red-300" role="alert">
                {errors.password.message}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="confirmPassword" className="text-xs text-white/85">Confirm New Password</Label>
            <Input
              id="confirmPassword"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              enterKeyHint="done"
              required
              placeholder="Confirm your new password"
              {...register('confirmPassword')}
              data-testid="confirm-password-input"
              aria-invalid={errors.confirmPassword ? 'true' : 'false'}
              aria-describedby={errors.confirmPassword ? 'confirmPassword-error' : undefined}
              className="h-9 rounded-[5px] border-white/[0.14] bg-[#111111] font-mono text-xs text-white placeholder:text-white/55"
            />
            {errors.confirmPassword && (
              <div id="confirmPassword-error" className="text-xs text-red-300" role="alert">
                {errors.confirmPassword.message}
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-[5px] border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs text-red-200" role="alert" aria-live="polite">
              {error}
            </div>
          )}

          <Button
            type="submit"
            className="w-full h-9 rounded-[5px] bg-white text-black font-semibold text-xs hover:bg-white/90"
            disabled={isLoading}
            data-testid="reset-password-button"
          >
            {isLoading ? 'Updating Password...' : 'Update Password'}
          </Button>

          <div className="pt-1 text-center text-xs text-white/60">
            Remember your password?{' '}
            <Link to="/login" className="text-white underline underline-offset-4 hover:text-white/85">
              Sign in
            </Link>
          </div>
        </form>
      </div>
    </NoirAuthShell>
  );
}
