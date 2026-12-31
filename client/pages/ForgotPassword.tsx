import { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/use-auth';
import { announcePolite, announceAssertive } from '@/lib/announcements';
import { Mail } from 'lucide-react';
import { NoirAuthShell } from '@/components/noir';

const forgotPasswordSchema = z.object({
  email: z.string().email('Please enter a valid email address'),
});

type ForgotPasswordFormData = z.infer<typeof forgotPasswordSchema>;

export default function ForgotPassword() {
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState('');
  const { forgotPassword, isLoading, error, clearError } = useAuth();

  const {
    register,
    handleSubmit,
    formState: { errors },
    reset,
    setFocus,
  } = useForm<ForgotPasswordFormData>({
    resolver: zodResolver(forgotPasswordSchema),
    mode: 'onBlur',
  });

  useEffect(() => {
    clearError();
  }, [clearError]);

  useEffect(() => {
    setFocus('email');
  }, [setFocus]);

  const onSubmit = async (data: ForgotPasswordFormData) => {
    try {
      await forgotPassword(data.email);
      setSubmittedEmail(data.email);
      setIsSubmitted(true);
      announcePolite('Password reset instructions sent. Check your email.');
    } catch {
      announceAssertive('Could not send reset instructions. Please try again.');
    }
  };

  const handleTryAgain = () => {
    setIsSubmitted(false);
    setSubmittedEmail('');
    reset();
  };

  if (isSubmitted) {
    return (
      <NoirAuthShell surface="RECOVERY">
        <div className="p-6 sm:p-7 text-center space-y-5">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[6px] border border-white/[0.12] bg-[#111111]">
            <Mail className="h-5 w-5 text-white" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">Check Your Email</h1>
            <p className="mt-1.5 text-xs text-white/60 leading-relaxed">
              We've sent password reset instructions to {submittedEmail}
            </p>
          </div>
          <p className="text-xs text-white/60">
            Didn't receive the email? Check your spam folder or try again.
          </p>
          <Button
            variant="outline"
            className="w-full h-9 rounded-[5px] border-white/[0.16] bg-[#111111] text-white text-xs hover:bg-[#171717] hover:text-white"
            onClick={handleTryAgain}
          >
            Try Different Email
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

  return (
    <NoirAuthShell surface="RECOVERY">
      <div className="p-6 sm:p-7">
        <div className="mb-6">
          <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/60 mb-2">
            FeexSystems · Recovery
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Reset Password</h1>
          <p className="mt-1 text-xs text-white/60 leading-relaxed">
            Enter your email address and we'll send you a link to reset your password
          </p>
        </div>

        <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="email" className="text-xs text-white/85">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              enterKeyHint="done"
              required
              placeholder="Enter your email address"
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

          {error && (
            <div className="rounded-[5px] border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs text-red-200" role="alert" aria-live="polite">
              {error}
            </div>
          )}

          <Button
            type="submit"
            className="w-full h-9 rounded-[5px] bg-white text-black font-semibold text-xs hover:bg-white/90"
            disabled={isLoading}
            data-testid="send-reset-button"
          >
            {isLoading ? 'Sending...' : 'Send Reset Link'}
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
