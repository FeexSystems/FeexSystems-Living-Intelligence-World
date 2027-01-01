import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NoirAuthShell } from '@/components/noir';
import { sanitizeRedirectPath, useAuthContext } from '@/lib/auth-context';

export default function AuthCallback() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { refreshProfile } = useAuthContext();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const errorParam = searchParams.get('error_description') || searchParams.get('error');
    if (errorParam) {
      setErrorMessage(errorParam);
      return;
    }

    const code = searchParams.get('code');
    const tokenHash = searchParams.get('token_hash');
    const type = searchParams.get('type');
    if (code || (tokenHash && type)) {
      window.location.replace(`/api/auth/callback${location.search}`);
      return;
    }

    let active = true;
    const finish = async () => {
      const nextPath = sanitizeRedirectPath(
        searchParams.get('next') ?? searchParams.get('redirect'),
        '/dashboard',
      );
      await refreshProfile();
      if (active) {
        navigate(nextPath, { replace: true });
      }
    };
    void finish();
    return () => {
      active = false;
    };
  }, [location.search, navigate, refreshProfile, searchParams]);

  return (
    <NoirAuthShell surface="CALLBACK">
      <div className="p-8 text-center space-y-4">
        {errorMessage ? (
          <>
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[6px] border border-red-400/25 bg-red-500/10">
              <AlertCircle className="h-5 w-5 text-red-400" aria-hidden="true" />
            </div>
            <h1 className="text-lg font-semibold tracking-tight text-white">Sign-In Failed</h1>
            <p className="text-xs text-white/60 leading-relaxed">{errorMessage}</p>
            <Button asChild className="w-full h-9 rounded-[5px] bg-white text-black font-semibold text-xs hover:bg-white/90">
              <Link to="/login">Back to Sign In</Link>
            </Button>
          </>
        ) : (
          <>
            <Loader2 className="h-8 w-8 animate-spin text-white mx-auto" aria-hidden="true" />
            <h1 className="text-lg font-semibold tracking-tight text-white">Completing Sign-In</h1>
            <p className="text-xs text-white/60">Finalizing your secure session...</p>
          </>
        )}
      </div>
    </NoirAuthShell>
  );
}
