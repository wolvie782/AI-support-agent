import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '@support/shared';
import { verifyAccessToken } from '../modules/auth/token.service';
import { AppError } from '../utils/AppError';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: { id: string; role: UserRole };
    }
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.get('authorization');

  if (!header?.startsWith('Bearer ')) {
    next(AppError.unauthenticated());
    return;
  }

  try {
    const claims = verifyAccessToken(header.slice('Bearer '.length).trim());
    req.user = { id: claims.sub, role: claims.role };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      next(AppError.unauthenticated());
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(AppError.forbidden());
      return;
    }
    next();
  };
}

/**
 * The authenticated user id, for handlers that run behind requireAuth.
 * Throwing rather than returning undefined keeps the ownership filter on every
 * query non-optional: a route that forgets requireAuth fails loudly instead of
 * quietly querying with `userId: undefined` and matching another user's rows.
 */
export function currentUserId(req: Request): string {
  if (!req.user) throw AppError.unauthenticated();
  return req.user.id;
}
