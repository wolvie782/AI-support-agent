import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { CookieOptions, Request, Response } from 'express';
import { env, isProduction } from '../../config/env';
import { AppError } from '../../utils/AppError';

export const REFRESH_COOKIE = 'refresh_token';
export const CSRF_COOKIE = 'csrf_token';
const CSRF_HEADER = 'x-csrf-token';

/**
 * Scoped to the refresh and logout routes so the browser does not attach a
 * long-lived credential to ordinary API traffic. httpOnly keeps it out of
 * reach of script, which is the point of not storing tokens in localStorage.
 */
const REFRESH_PATH = '/api/auth';

function baseOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'strict',
    path: REFRESH_PATH,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

/**
 * The CSRF cookie has to be site-wide, unlike the refresh token.
 *
 * `document.cookie` only exposes cookies whose path matches the current page,
 * so scoping this to /api/auth would hide it from every page in the app and
 * the client could never echo it back. Session restore on reload would then
 * fail with a CSRF error and silently sign the user out.
 *
 * Widening the path costs nothing here: double submit works because another
 * origin cannot read the value at all, which is enforced by the same-origin
 * policy rather than by the path.
 */
function csrfOptions(): CookieOptions {
  return { ...baseOptions(), httpOnly: false, path: '/' };
}

export function setRefreshCookie(res: Response, raw: string, expiresAt: Date): void {
  res.cookie(REFRESH_COOKIE, raw, { ...baseOptions(), expires: expiresAt });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, baseOptions());
  res.clearCookie(CSRF_COOKIE, csrfOptions());
}

export function readRefreshCookie(req: Request): string {
  const raw = (req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE];
  if (!raw) throw AppError.unauthenticated('No active session.');
  return raw;
}

/**
 * Double-submit CSRF: the value is issued in a cookie the page can read and
 * must be echoed in a header. A cross-site form can make the browser send the
 * cookie but cannot read it to set the header, and same-origin policy stops it
 * being read from script elsewhere.
 *
 * SameSite=strict already blocks the common case; this covers the rest, since
 * SameSite is a browser behaviour rather than a server-enforced check.
 */
export function issueCsrfToken(res: Response): string {
  const token = randomBytes(32).toString('base64url');
  res.cookie(CSRF_COOKIE, token, csrfOptions());
  return token;
}

export function verifyCsrf(req: Request): void {
  const cookie = (req.cookies as Record<string, string> | undefined)?.[CSRF_COOKIE];
  const header = req.get(CSRF_HEADER);

  if (!cookie || !header) throw AppError.forbidden('Missing CSRF token.');

  const a = Buffer.from(cookie);
  const b = Buffer.from(header);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw AppError.forbidden('Invalid CSRF token.');
  }
}
