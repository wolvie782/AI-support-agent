import { Navigate, Outlet, useLocation } from 'react-router';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/features/auth/AuthProvider';

/**
 * Waits for the initial refresh to settle before deciding. Redirecting while
 * it is still in flight would bounce every signed-in user to the login screen
 * on a hard reload, because the access token only exists in memory and has not
 * been restored yet.
 */
export function ProtectedRoute({ requireAdmin = false }: { requireAdmin?: boolean }) {
  const { user, initialising } = useAuth();
  const location = useLocation();

  if (initialising) {
    return (
      <div className="flex h-dvh items-center justify-center bg-canvas">
        <Loader2 aria-label="Loading" className="size-5 animate-spin text-ink-faint" />
      </div>
    );
  }

  if (!user) {
    // The attempted path is carried through so sign-in returns the user to
    // where they were headed.
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (requireAdmin && user.role !== 'admin') {
    return <Navigate to="/chat" replace />;
  }

  return <Outlet />;
}
