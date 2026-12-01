import axios, { type AxiosError, type AxiosRequestConfig } from 'axios';
import type { ApiError, AuthResponse } from '@support/shared';

/**
 * The access token lives in a module variable, never in localStorage or
 * sessionStorage. Anything stored there is readable by any script that gets
 * injected into the page, so a single XSS turns into a stolen session. Held
 * here it dies with the tab, and the httpOnly refresh cookie restores it on
 * the next load without ever being visible to script.
 */
let accessToken: string | null = null;
let onSessionLost: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function setSessionLostHandler(handler: (() => void) | null): void {
  onSessionLost = handler;
}

export const api = axios.create({
  baseURL: '/api',
  // Sends the refresh and csrf cookies on the auth routes they are scoped to.
  withCredentials: true,
  timeout: 30_000,
});

function readCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]!) : null;
}

api.interceptors.request.use((config) => {
  if (accessToken) {
    config.headers.set('Authorization', `Bearer ${accessToken}`);
  }

  // The server checks that this header matches the cookie it issued. A
  // cross-site request can make the browser send the cookie but cannot read it
  // to populate the header.
  const csrf = readCookie('csrf_token');
  if (csrf) config.headers.set('X-CSRF-Token', csrf);

  return config;
});

/**
 * Shared across every request that hits a 401 at the same time. Without it, a
 * page that fires several queries on mount would start a refresh per request,
 * and because refresh tokens rotate, the later ones would present a token the
 * earlier one already consumed and trip the server's reuse detection, logging
 * the user out for doing nothing wrong.
 */
let refreshInFlight: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  refreshInFlight ??= (async () => {
    try {
      const { data } = await axios.post<AuthResponse>(
        '/api/auth/refresh',
        {},
        {
          withCredentials: true,
          headers: { 'X-CSRF-Token': readCookie('csrf_token') ?? '' },
        },
      );
      accessToken = data.accessToken;
      return data.accessToken;
    } catch {
      accessToken = null;
      return null;
    } finally {
      // Cleared on the next tick so callers awaiting this promise all resolve
      // from the same attempt.
      queueMicrotask(() => {
        refreshInFlight = null;
      });
    }
  })();

  return refreshInFlight;
}

interface RetriableConfig extends AxiosRequestConfig {
  _retried?: boolean;
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<ApiError>) => {
    const config = error.config as RetriableConfig | undefined;
    const status = error.response?.status;
    const url = config?.url ?? '';

    // A failed refresh means the session is genuinely gone. Retrying it would
    // loop forever.
    const isAuthEndpoint = url.includes('/auth/refresh') || url.includes('/auth/login');

    if (status === 401 && config && !config._retried && !isAuthEndpoint) {
      config._retried = true;
      const token = await refreshAccessToken();

      if (token) return api(config);

      onSessionLost?.();
    }

    return Promise.reject(error);
  },
);

export async function restoreSession(): Promise<AuthResponse | null> {
  try {
    const { data } = await axios.post<AuthResponse>(
      '/api/auth/refresh',
      {},
      {
        withCredentials: true,
        headers: { 'X-CSRF-Token': readCookie('csrf_token') ?? '' },
      },
    );
    accessToken = data.accessToken;
    return data;
  } catch {
    accessToken = null;
    return null;
  }
}

/** Turns an axios failure into the message the API actually sent, where there is one. */
export function errorMessage(error: unknown, fallback = 'Something went wrong.'): string {
  if (axios.isAxiosError<ApiError>(error)) {
    if (error.code === 'ECONNABORTED') return 'That took too long. Check your connection.';
    return error.response?.data?.error?.message ?? fallback;
  }
  return fallback;
}

/** Field-level issues from a validation failure, keyed by field name. */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!axios.isAxiosError<ApiError>(error)) return {};

  const details = error.response?.data?.error?.details ?? [];

  // First issue wins. A field can break several rules at once, and the last
  // one is usually the least important.
  const errors: Record<string, string> = {};
  for (const detail of details) errors[detail.path] ??= detail.message;
  return errors;
}
