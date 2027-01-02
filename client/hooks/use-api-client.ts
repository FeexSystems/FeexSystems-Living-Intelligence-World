import { useEffect } from 'react';
import { useAuthContext } from '@/lib/auth-context';
import { apiClient, type ApiError } from '@/lib/api-client';

export function useApiClient() {
  const { logout } = useAuthContext();

  useEffect(() => {
    // Add a 401 interceptor
    const originalInterceptor = apiClient.onError;
    apiClient.onError = (err: ApiError) => {
      if (err.status === 401) {
        logout();
      }
      if (originalInterceptor) {
        originalInterceptor(err);
      }
    };
    return () => {
      apiClient.onError = originalInterceptor;
    };
  }, [logout]);

  return apiClient;
}