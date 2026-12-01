import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import axios from 'axios';
import { AppShell } from './app/AppShell';
import { ErrorBoundary } from './app/ErrorBoundary';
import { ProtectedRoute } from './app/ProtectedRoute';
import { ToastProvider } from './components/ui/Toast';
import { AuthPage } from './features/auth/AuthPage';
import { AuthProvider } from './features/auth/AuthProvider';
import { ChatPage } from './features/chat/ChatPage';
import './styles/index.css';

// Only admins ever open this, and it pulls in the charting library. Loading it
// on demand keeps that weight off the first paint for everyone else.
const AdminPage = lazy(() =>
  import('./features/admin/AdminPage').then((m) => ({ default: m.AdminPage })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        // Retrying a 4xx just repeats a request the server has already
        // rejected on its merits, and on a 429 it makes things worse.
        const status = axios.isAxiosError(error) ? error.response?.status : undefined;
        if (status && status >= 400 && status < 500) return false;
        return failureCount < 2;
      },
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <BrowserRouter>
            <AuthProvider>
              <Routes>
                <Route path="/login" element={<AuthPage mode="login" />} />
                <Route path="/signup" element={<AuthPage mode="signup" />} />

                <Route element={<ProtectedRoute />}>
                  <Route element={<AppShell />}>
                    <Route path="/chat" element={<ChatPage />} />
                    <Route path="/chat/:conversationId" element={<ChatPage />} />
                  </Route>
                </Route>

                <Route element={<ProtectedRoute requireAdmin />}>
                  <Route element={<AppShell />}>
                    <Route
                      path="/admin"
                      element={
                        <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
                          <AdminPage />
                        </Suspense>
                      }
                    />
                  </Route>
                </Route>

                <Route path="*" element={<Navigate to="/chat" replace />} />
              </Routes>
            </AuthProvider>
          </BrowserRouter>
        </ToastProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
