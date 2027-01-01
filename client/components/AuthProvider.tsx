import type { ReactNode } from 'react';
import { AuthProvider as CanonicalAuthProvider } from '@/lib/auth-context';

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  return <CanonicalAuthProvider>{children}</CanonicalAuthProvider>;
}
