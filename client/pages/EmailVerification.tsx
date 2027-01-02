import { useState, useEffect, useCallback } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { toast } from '@/hooks/use-toast';
import { CheckCircle, Mail, XCircle, Loader2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { NoirAuthShell } from '@/components/noir';

export default function EmailVerification() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<'loading' | 'pending' | 'success' | 'error' | 'expired'>('loading');
  const [resendEmail, setResendEmail] = useState('');
  const { verifyEmail, resendVerificationEmail, isLoading, clearError } = useAuth();

  const tokenHash = searchParams.get('token_hash');
  const token = tokenHash || searchParams.get('token');
  const otpType = searchParams.get('type') === 'email' ? 'email' : 'signup';
  const email = searchParams.get('email') || resendEmail;

  useEffect(() => {
    clearError();
  }, [clearError]);

  const handleVerifyEmail = useCallback(async (verificationToken: string) => {
    try {
      await verifyEmail(verificationToken, otpType);
      setStatus('success');
      setTimeout(() => {
        navigate('/login');
      }, 3000);
    } catch (error) {
      if (error instanceof Error && error.message.includes('expired')) {
        setStatus('expired');
      } else {
        setStatus('error');
      }
    }
  }, [navigate, otpType, verifyEmail]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!token) {
        if (active) setStatus('pending');
        return;
      }
      await handleVerifyEmail(token);
    };
    void run();
    return () => {
      active = false;
    };
  }, [token, handleVerifyEmail]);

  const handleResendVerification = async () => {
    if (!email) {
      toast({
        title: 'Email Required',
        description: 'Unable to resend verification email.',
        variant: 'destructive',
      });
      return;
    }

    try {
      await resendVerificationEmail(email);
    } catch {
      // Error is handled by the useAuth hook
    }
  };

  const renderContent = () => {
    switch (status) {
      case 'loading':
        return (
          <div className="p-8 text-center space-y-4">
            <Loader2 className="h-8 w-8 animate-spin text-white mx-auto" aria-hidden="true" />
            <h1 className="text-xl font-semibold tracking-tight text-white">Verifying Your Email</h1>
            <p className="text-xs text-white/60">
              Please wait while we verify your email address...
            </p>
          </div>
        );

      case 'pending':
        return (
          <div className="p-6 sm:p-7 text-center space-y-5">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[6px] border border-white/[0.12] bg-[#111111]">
              <Mail className="h-5 w-5 text-white" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-white">Check Your Inbox</h1>
              <p className="mt-1.5 text-xs text-white/60 leading-relaxed">
                We sent a verification link to your email address. Open it to activate your account.
              </p>
            </div>
            {!searchParams.get('email') && (
              <Input
                type="email"
                placeholder="you@example.com"
                value={resendEmail}
                onChange={(e) => setResendEmail(e.target.value)}
                aria-label="Email address for verification resend"
                className="h-9 rounded-[5px] border-white/[0.14] bg-[#111111] font-mono text-xs text-white placeholder:text-white/55"
              />
            )}
            <Button
              onClick={handleResendVerification}
              disabled={isLoading || !email}
              className="w-full h-9 rounded-[5px] bg-white text-black font-semibold text-xs hover:bg-white/90"
            >
              {isLoading ? 'Sending...' : 'Resend Verification Email'}
            </Button>
            <div className="text-xs text-white/60">
              <Link to="/login" className="text-white underline underline-offset-4 hover:text-white/85">
                Back to Sign In
              </Link>
            </div>
          </div>
        );

      case 'success':
        return (
          <div className="p-6 sm:p-7 text-center space-y-5">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[6px] border border-emerald-400/25 bg-emerald-500/10">
              <CheckCircle className="h-5 w-5 text-emerald-400" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-white">Email Verified!</h1>
              <p className="mt-1.5 text-xs text-white/60 leading-relaxed">
                Your email has been successfully verified. You'll be redirected to login shortly.
              </p>
            </div>
            <Button asChild className="w-full h-9 rounded-[5px] bg-white text-black font-semibold text-xs hover:bg-white/90">
              <Link to="/login">Continue to Login</Link>
            </Button>
          </div>
        );

      case 'expired':
        return (
          <div className="p-6 sm:p-7 text-center space-y-5">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[6px] border border-amber-400/25 bg-amber-500/10">
              <XCircle className="h-5 w-5 text-amber-400" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-white">Verification Link Expired</h1>
              <p className="mt-1.5 text-xs text-white/60 leading-relaxed">
                This verification link has expired or is invalid. Please request a new one.
              </p>
            </div>
            <Button
              onClick={handleResendVerification}
              disabled={isLoading}
              className="w-full h-9 rounded-[5px] bg-white text-black font-semibold text-xs hover:bg-white/90"
            >
              {isLoading ? 'Sending...' : 'Resend Verification Email'}
            </Button>
            <div className="text-xs text-white/60">
              <Link to="/login" className="text-white underline underline-offset-4 hover:text-white/85">
                Back to Login
              </Link>
            </div>
          </div>
        );

      case 'error':
      default:
        return (
          <div className="p-6 sm:p-7 text-center space-y-5">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[6px] border border-red-400/25 bg-red-500/10">
              <XCircle className="h-5 w-5 text-red-400" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-white">Verification Failed</h1>
              <p className="mt-1.5 text-xs text-white/60 leading-relaxed">
                We couldn't verify your email address. The link may be invalid or expired.
              </p>
            </div>
            <Button
              onClick={handleResendVerification}
              disabled={isLoading || !email}
              className="w-full h-9 rounded-[5px] bg-white text-black font-semibold text-xs hover:bg-white/90"
            >
              {isLoading ? 'Sending...' : 'Resend Verification Email'}
            </Button>
            <div className="text-xs text-white/60">
              <Link to="/register" className="text-white underline underline-offset-4 hover:text-white/85">
                Create New Account
              </Link>
              <span className="mx-2 text-white/50" aria-hidden="true">·</span>
              <Link to="/login" className="text-white underline underline-offset-4 hover:text-white/85">
                Back to Login
              </Link>
            </div>
          </div>
        );
    }
  };

  return (
    <NoirAuthShell surface="VERIFY EMAIL">
      {renderContent()}
    </NoirAuthShell>
  );
}
