import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { AuthResponse, LoginRequest, PublicUser, SignupRequest } from '@support/shared';
import {
  api,
  restoreSession,
  setAccessToken,
  setSessionLostHandler,
} from '@/lib/apiClient';

interface AuthContextValue {
  user: PublicUser | null;
  /** True until the initial refresh settles, so routes do not redirect too early. */
  initialising: boolean;
  login: (input: LoginRequest) => Promise<void>;
  signup: (input: SignupRequest) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [initialising, setInitialising] = useState(true);

  const adopt = useCallback((response: AuthResponse) => {
    setAccessToken(response.accessToken);
    setUser(response.user);
  }, []);

  /**
   * The access token is deliberately not persisted anywhere, so a reload
   * starts with nothing. The httpOnly refresh cookie is what carries the
   * session across reloads, and this exchanges it for a fresh access token on
   * mount. The cost is one request at startup; the gain is that no token is
   * ever sitting in storage for injected script to read.
   */
  useEffect(() => {
    let cancelled = false;

    restoreSession()
      .then((session) => {
        if (!cancelled && session) adopt(session);
      })
      .finally(() => {
        if (!cancelled) setInitialising(false);
      });

    return () => {
      cancelled = true;
    };
  }, [adopt]);

  // Fires when a refresh fails mid-session, for example after the refresh
  // family was revoked, so the UI drops to signed-out rather than looping 401s.
  useEffect(() => {
    setSessionLostHandler(() => {
      setAccessToken(null);
      setUser(null);
    });
    return () => setSessionLostHandler(null);
  }, []);

  const login = useCallback(
    async (input: LoginRequest) => {
      const { data } = await api.post<AuthResponse>('/auth/login', input);
      adopt(data);
    },
    [adopt],
  );

  const signup = useCallback(
    async (input: SignupRequest) => {
      const { data } = await api.post<AuthResponse>('/auth/signup', input);
      adopt(data);
    },
    [adopt],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      // Cleared regardless, so a network failure cannot strand someone in a
      // signed-in UI they have already chosen to leave.
      setAccessToken(null);
      setUser(null);
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, initialising, login, signup, logout }),
    [user, initialising, login, signup, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
