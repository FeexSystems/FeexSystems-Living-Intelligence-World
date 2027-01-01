import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/hooks/use-auth';
import { sanitizeRedirectPath } from '@/lib/auth-context';
import { announcePolite, announceAssertive } from '@/lib/announcements';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { AuthFormSkeleton } from '@/components/LoadingSkeletons';
import { Chrome, Eye, EyeOff, Github } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NoirAuthShell } from '@/components/noir';

const loginSchema = z.object({
  email: z.string().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormData = z.infer<typeof loginSchema>;

export default function Login() {
  const { login, loginWithGoogle, loginWithGitHub, authStatus, isLoading, error, clearError } = useAuth();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [showPassword, setShowPassword] = useState(false);

  const stateFrom = location.state?.from
    ? `${location.state.from.pathname || ''}${location.state.from.search || ''}${location.state.from.hash || ''}`
    : null;
  const from = sanitizeRedirectPath(searchParams.get('redirect') || stateFrom, '/dashboard');
  const callbackError = searchParams.get('error') === 'auth_callback_failed'
    ? 'Sign-in could not be completed. Please try again.'
    : null;
  const visibleError = error || callbackError;

  const {
    register,
    handleSubmit,
    formState: { errors },
    setFocus,
  } = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
  });

  // Clear any existing errors when component mounts
  useEffect(() => {
    clearError();
  }, [clearError]);

  // Focus on email field when component mounts
  useEffect(() => {
    setFocus('email');
  }, [setFocus]);

  const [hasSubmitted, setHasSubmitted] = useState(false);

  // Show loading skeleton while auth is initializing (first load only so the
  // form stays mounted during submit and displays its busy button state).
  if (isLoading && !error && !hasSubmitted) {
    return <AuthFormSkeleton />;
  }

  const onSubmit = async (data: LoginFormData) => {
    setHasSubmitted(true);
    try {
      await login(data.email, data.password, from);
      announcePolite('Signed in successfully. Loading your dashboard.');
    } catch {
      announceAssertive('Sign in failed. Please check your details and try again.');
    }
  };

  return (
    <NoirAuthShell surface="SIGN IN">
      <div className="p-6 sm:p-7">
        <div className="mb-6">
          <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/60 mb-2">
            FeexSystems · Access
          </div>
          <h1 id="login-title" className="text-xl font-semibold tracking-tight text-white">
            Welcome Back
          </h1>
          <p id="login-description" className="mt-1 text-xs text-white/60">
            Sign in to your account to continue
          </p>
        </div>

        {visibleError && (
          <Alert variant="destructive" className="mb-4 border-red-400/30 bg-red-500/10 text-red-200" role="alert" aria-live="polite">
            <AlertDescription>{visibleError}</AlertDescription>
          </Alert>
        )}

        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="space-y-4"
          aria-labelledby="login-title"
          aria-describedby="login-description"
        >
          <div className="space-y-1.5">
            <Label htmlFor="email" className="text-xs text-white/85">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              enterKeyHint="next"
              required
              placeholder="you@example.com"
              data-testid="email-input"
              {...register('email')}
              disabled={isLoading}
              aria-required="true"
              aria-invalid={!!errors.email}
              aria-describedby={errors.email ? 'email-error' : undefined}
              className="h-9 rounded-[5px] border-white/[0.14] bg-[#111111] font-mono text-xs text-white placeholder:text-white/55"
            />
            {errors.email && (
              <p id="email-error" className="text-xs text-red-300" role="alert">
                {errors.email.message}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="password" className="text-xs text-white/85">Password</Label>
              <Link
                to="/forgot-password"
                className="text-xs text-white/60 hover:text-white hover:underline transition-colors"
                aria-label="Reset your password"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                enterKeyHint="done"
                required
                placeholder="••••••••"
                data-testid="password-input"
                {...register('password')}
                disabled={isLoading}
                aria-required="true"
                aria-invalid={!!errors.password}
                aria-describedby={errors.password ? 'password-error' : undefined}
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
              <p id="password-error" className="text-xs text-red-300" role="alert">
                {errors.password.message}
              </p>
            )}
          </div>

          <Button
            type="submit"
            className="w-full h-9 rounded-[5px] bg-white text-black font-semibold text-xs hover:bg-white/90"
            data-testid="login-button"
            isLoading={isLoading}
            aria-label={isLoading ? 'Signing in, please wait' : 'Sign in to your account'}
          >
            {isLoading ? 'Signing in...' : 'Sign In'}
          </Button>
        </form>

        <div className="relative my-5">
          <div className="absolute inset-0 flex items-center">
            <span className="w-full border-t border-white/[0.08]" />
          </div>
          <div className="relative flex justify-center font-mono text-[10px] uppercase tracking-wider">
            <span className="bg-[#0a0a0a] px-2 text-white/60">
              Or continue with
            </span>
          </div>
        </div>

        <div className="space-y-2.5 mb-5">
          <Button
            type="button"
            variant="outline"
            className="w-full h-9 rounded-[5px] border-white/[0.16] bg-[#111111] text-white text-xs hover:bg-[#171717] hover:text-white"
            onClick={async () => {
              try {
                await loginWithGoogle(from);
              } catch {
                // Handled in useAuth toast
              }
            }}
            isLoading={isLoading}
            leftIcon={<Chrome className="h-3.5 w-3.5" aria-hidden="true" />}
          >
            Sign in with Google
          </Button>
          {authStatus?.providers.github !== false && (
            <Button
              type="button"
              variant="outline"
              className="w-full h-9 rounded-[5px] border-white/[0.16] bg-[#111111] text-white text-xs hover:bg-[#171717] hover:text-white"
              onClick={async () => {
                try {
                  await loginWithGitHub(from);
                } catch {
                  // Handled in useAuth toast
                }
              }}
              isLoading={isLoading}
              leftIcon={<Github className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              Sign in with GitHub
            </Button>
          )}
        </div>

        <div className="text-center text-xs text-white/60">
          Don't have an account?{' '}
          <Link to="/register" className="text-white underline underline-offset-4 hover:text-white/85">
            Create account
          </Link>
        </div>
      </div>
    </NoirAuthShell>
  );
}
