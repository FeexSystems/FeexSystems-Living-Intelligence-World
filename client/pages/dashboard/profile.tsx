import { Navigate } from 'react-router-dom';

/**
 * Legacy `/dashboard/profile` route redirected onto the canonical `/profile`
 * page backed by `useAuth()` and real `/api/users/profile` mutations.
 */
export default function DashboardProfileRedirect() {
  return <Navigate to="/profile" replace />;
}
