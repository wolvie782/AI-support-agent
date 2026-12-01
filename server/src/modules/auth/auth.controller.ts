import type { Request, Response } from 'express';
import type { AuthResponse, LoginRequest, SignupRequest } from '@support/shared';
import { env } from '../../config/env';
import { User } from '../../db/models/User';
import { AppError } from '../../utils/AppError';
import { authenticate, createUser, toPublicUser } from './auth.service';
import {
  clearRefreshCookie,
  issueCsrfToken,
  readRefreshCookie,
  setRefreshCookie,
  verifyCsrf,
} from './cookies';
import {
  issueRefreshToken,
  revokeRefreshToken,
  rotateRefreshToken,
  signAccessToken,
} from './token.service';

function requestContext(req: Request) {
  return { userAgent: req.get('user-agent'), ip: req.ip };
}

async function establishSession(
  req: Request,
  res: Response,
  user: Parameters<typeof toPublicUser>[0],
): Promise<AuthResponse> {
  const refresh = await issueRefreshToken({ userId: user._id, ...requestContext(req) });
  setRefreshCookie(res, refresh.raw, refresh.expiresAt);
  issueCsrfToken(res);

  return {
    accessToken: signAccessToken(String(user._id), user.role as AuthResponse['user']['role']),
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    user: toPublicUser(user),
  };
}

export async function signup(req: Request, res: Response) {
  const input = req.body as SignupRequest;
  const user = await createUser(input);
  res.status(201).json(await establishSession(req, res, user));
}

export async function login(req: Request, res: Response) {
  const { email, password } = req.body as LoginRequest;
  const user = await authenticate(email, password);
  res.json(await establishSession(req, res, user));
}

/**
 * Rotation happens before the user lookup so a replayed token is detected and
 * its family revoked even if the account has since been removed.
 */
export async function refresh(req: Request, res: Response) {
  // Session first, then CSRF. A visitor with no cookies at all has no session
  // to forge a request against, so that case is 401 "not signed in" rather
  // than 403 "CSRF failure", which is both the accurate answer and what the
  // client needs in order to render a signed-out state on a cold load.
  const presented = readRefreshCookie(req);
  verifyCsrf(req);

  const { userId, token } = await rotateRefreshToken(presented, requestContext(req));
  const user = await User.findById(userId);

  if (!user) {
    clearRefreshCookie(res);
    throw AppError.unauthenticated('Your session is no longer valid.');
  }

  setRefreshCookie(res, token.raw, token.expiresAt);
  issueCsrfToken(res);

  res.json({
    accessToken: signAccessToken(String(user._id), user.role as AuthResponse['user']['role']),
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    user: toPublicUser(user),
  } satisfies AuthResponse);
}

/**
 * Succeeds even without a valid cookie. Sign-out failing because the session
 * was already gone would leave the client stuck holding state it cannot clear.
 */
export async function logout(req: Request, res: Response) {
  const raw = (req.cookies as Record<string, string> | undefined)?.refresh_token;
  if (raw) await revokeRefreshToken(raw);

  clearRefreshCookie(res);
  res.status(204).end();
}

export async function me(req: Request, res: Response) {
  const user = await User.findById(req.user?.id);
  if (!user) throw AppError.unauthenticated();
  res.json(toPublicUser(user));
}
