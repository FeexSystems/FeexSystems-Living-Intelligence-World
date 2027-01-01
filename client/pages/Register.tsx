import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/hooks/use-auth';
import { sanitizeRedirectPath } from '@/lib/auth-context';
import { announcePolite, announceAssertive } from '@/lib/announcements';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import '@/components/LoadingSkeletons';
import '@/components/LoadingIndicators';
import { Loader2, Chrome, Eye, EyeOff, Github } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NoirAuthShell } from '@/components/noir';

const registerSchema = z.object({
  firstName: z.string()
    .min(1, 'First name is required')
    .max(50, 'First name is too long')
    .regex(/^[a-zA-Z\s'-]+$/, "First name can only contain letters, spaces, hyphens, and apostrophes"),
  lastName: z.string()
    .min(1, 'Last name is required')
    .max(50, 'Last name is too long')
    .regex(/^[a-zA-Z\s'-]+$/, "Last name can only contain letters, spaces, hyphens, and apostrophes"),
  email: z.string().email('Please enter a valid email address'),
  password: z.string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/\d/, 'Password must contain at least one number')
    .regex(/[@$!%*?&]/, 'Password must contain at least one special character (@$!%*?&)'),
  confirmPassword: z.string(),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Passwords don't match",
  path: ["confirmPassword"],
});

type RegisterFormData = z.infer<typeof registerSchema>;

export default function Register() {
  const { register: registerUser, loginWithGoogle, loginWithGitHub, authStatus, isLoading, error, clearError } = useAuth();
  const [searchParams] = useSearchParams();
  const [showPassword, setShowPassword] = useState(false);
  const redirectTo = sanitizeRedirectPath(searchParams?.get('redirect'), '/dashboard');

  const {
    register,
    handleSubmit,
    formState: { errors },
    setFocus,
  } = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema),
  });

  useEffect(() => {
    clearError();
  }, [clearError]);

  useEffect(() => {
    setFocus('firstName');
  }, [setFocus]);

  const onSubmit = async (data: RegisterFormData) => {
    try {
      await registerUser({
        email: data.email,
        password: data.password,
        firstName: data.firstName,
        lastName: data.lastName,
        redirectTo,
      });
      announcePolite('Account created. Check your email to verify it.');
    } catch {
      announceAssertive('Could not create your account. Please review the form and try again.');
    }
  };

  return (
    <NoirAuthShell surface="REGISTER">
      <div className="p-6 sm:p-7">
        <div className="mb-6">
          <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/60 mb-2">
            FeexSystems · Onboarding
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-white">
            Create Account
          </h1>
          <p className="mt-1 text-xs text-white/60">
            Join FeexSystems and start building amazing things
          </p>
        </div>

        <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="firstName" className="text-xs text-white/85">First Name</Label>
              <Input
                id="firstName"
                type="text"
                autoComplete="given-name"
                enterKeyHint="next"
                required
                placeholder="John"
                {...register('firstName')}
                data-testid="first-name-input"
                aria-invalid={errors.firstName ? 'true' : 'false'}
                aria-describedby={errors.firstName ? 'firstName-error' : undefined}
                className="h-9 rounded-[5px] border-white/[0.14] bg-[#111111] font-mono text-xs text-white placeholder:text-white/55"
              />
              {errors.firstName && (
                <div id="firstName-error" className="text-xs text-red-300" role="alert">
                  {errors.firstName.message}
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lastName" className="text-xs text-white/85">Last Name</Label>
              <Input
                id="lastName"
                type="text"
                autoComplete="family-name"
                enterKeyHint="next"
                required
                placeholder="Doe"
                {...register('lastName')}
                data-testid="last-name-input"
                aria-invalid={errors.lastName ? 'true' : 'false'}
                aria-describedby={errors.lastName ? 'lastName-error' : undefined}
                className="h-9 rounded-[5px] border-white/[0.14] bg-[#111111] font-mono text-xs text-white placeholder:text-white/55"
              />
              {errors.lastName && (
                <div id="lastName-error" className="text-xs text-red-300" role="alert">
                  {errors.lastName.message}
                </div>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="email" className="text-xs text-white/85">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              enterKeyHint="next"
              required
              placeholder="john@example.com"
              {...register('email')}
              data-testid="email-input"
              aria-invalid={errors.email ? 'true' : 'false'}
              aria-describedby={errors.email ? 'email-error' : undefined}
              className="h-9 rounded-[5px] border-white/[0.14] bg-[#111111] font-mono text-xs text-white placeholder:text-white/55"
            />
            {errors.email && (
              <div id="email-error" className="text-xs text-red-300" role="alert">
                {errors.email.message}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="password" className="text-xs text-white/85">Password</Label>
            <div id="password-requirements" className="text-[11px] text-white/60 leading-relaxed">
              Must contain at least 8 characters with uppercase, lowercase, number, and special character (@$!%*?&)
            </div>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                enterKeyHint="next"
                required
                placeholder="Enter your password"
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
            <Label htmlFor="confirmPassword" className="text-xs text-white/85">Confirm Password</Label>
            <Input
              id="confirmPassword"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              enterKeyHint="done"
              required
              placeholder="Confirm your password"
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
            data-testid="register-button"
          >
            {isLoading ? 'Creating Account...' : 'Create Account'}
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
                await loginWithGoogle(redirectTo);
              } catch {
                // Handled in useAuth toast
              }
            }}
            disabled={isLoading}
          >
            {isLoading ? (
              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Chrome className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
            )}
            Sign up with Google
          </Button>
          {authStatus?.providers.github !== false && (
            <Button
              type="button"
              variant="outline"
              className="w-full h-9 rounded-[5px] border-white/[0.16] bg-[#111111] text-white text-xs hover:bg-[#171717] hover:text-white"
              onClick={async () => {
                try {
                  await loginWithGitHub(redirectTo);
                } catch {
                  // Handled in useAuth toast
                }
              }}
              disabled={isLoading}
            >
              <Github className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
              Sign up with GitHub
            </Button>
          )}
        </div>

        <div className="text-center text-xs text-white/60">
          Already have an account?{' '}
          <Link to="/login" className="text-white underline underline-offset-4 hover:text-white/85">
            Sign in
          </Link>
        </div>
      </div>
    </NoirAuthShell>
  );
}
