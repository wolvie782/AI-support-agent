import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import { BarChart3, LogOut, Menu, Moon, Sparkles, Sun } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { useTheme } from '@/lib/useTheme';
import { DESKTOP_QUERY, useMediaQuery } from '@/lib/useMediaQuery';
import { useAuth } from '@/features/auth/AuthProvider';
import { useQuota } from '@/features/chat/useConversations';
import { Sidebar, SidebarCloseButton } from '@/features/conversations/Sidebar';

export function AppShell() {
  const { user, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const { data: quota } = useQuota();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();

  const [menuOpen, setMenuOpen] = useState(false);
  const isDesktop = useMediaQuery(DESKTOP_QUERY);

  // A left-open drawer after navigating on mobile hides the thing the user
  // just asked to see.
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  async function handleLogout() {
    await logout();
    toast.info('Signed out.');
    await navigate('/login', { replace: true });
  }

  const lowQuota = quota ? quota.remaining <= 5 : false;

  return (
    <div className="flex h-dvh overflow-hidden bg-canvas">
      {/* Mounted for one layout or the other, never both. Hiding a second
          copy with CSS leaves it in the DOM, and each copy brings its own
          dialogs and its own duplicated field ids. */}
      {isDesktop && (
        <aside className="w-72 shrink-0 border-r border-border-subtle">
          <Sidebar />
        </aside>
      )}

      {!isDesktop && menuOpen && (
        <div className="fixed inset-0 z-40">
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setMenuOpen(false)}
            className="absolute inset-0 bg-black/40 backdrop-blur-sm"
          />
          <aside className="animate-rise absolute inset-y-0 left-0 w-[17rem] border-r border-border-subtle shadow-lifted">
            <div className="flex items-center justify-end p-2">
              <SidebarCloseButton onClose={() => setMenuOpen(false)} />
            </div>
            <div className="h-[calc(100%-2.75rem)]">
              <Sidebar onNavigate={() => setMenuOpen(false)} />
            </div>
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border-subtle bg-surface px-3 sm:px-4">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open menu"
            aria-expanded={menuOpen}
            className="rounded p-1.5 text-ink-muted transition-colors hover:bg-surface-raised hover:text-ink lg:hidden"
          >
            <Menu aria-hidden className="size-5" />
          </button>

          <Link to="/chat" className="flex items-center gap-2 font-semibold text-ink">
            <span className="flex size-7 items-center justify-center rounded-lg bg-accent text-accent-ink">
              <Sparkles aria-hidden className="size-4" />
            </span>
            <span className="hidden text-sm sm:inline">Northwind Support</span>
          </Link>

          <div className="flex-1" />

          {quota && (
            <span
              className={`hidden text-xs sm:inline ${lowQuota ? 'font-medium text-warning' : 'text-ink-faint'}`}
              title={`Resets at ${new Date(quota.resetsAt).toLocaleTimeString()}`}
            >
              {quota.remaining} of {quota.limit} left today
            </span>
          )}

          {user?.role === 'admin' && (
            <Link
              to="/admin"
              className="rounded p-1.5 text-ink-muted transition-colors hover:bg-surface-raised hover:text-ink"
              aria-label="Open the metrics dashboard"
              title="Metrics"
            >
              <BarChart3 aria-hidden className="size-4" />
            </Link>
          )}

          <button
            type="button"
            onClick={toggle}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            className="rounded p-1.5 text-ink-muted transition-colors hover:bg-surface-raised hover:text-ink"
          >
            {theme === 'dark' ? (
              <Sun aria-hidden className="size-4" />
            ) : (
              <Moon aria-hidden className="size-4" />
            )}
          </button>

          <span className="hidden max-w-[10rem] truncate text-sm text-ink-muted md:inline">
            {user?.name}
          </span>

          <Button
            variant="ghost"
            size="icon"
            onClick={() => void handleLogout()}
            aria-label="Sign out"
          >
            <LogOut aria-hidden className="size-4" />
          </Button>
        </header>

        <main className="flex min-h-0 flex-1 flex-col">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
