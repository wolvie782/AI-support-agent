import rateLimit, { ipKeyGenerator, type Options } from 'express-rate-limit';
import type { Request, Response } from 'express';
import { ErrorCode } from '@support/shared';
import { isTest } from '../config/env';

function handler(req: Request, res: Response) {
  res.status(429).json({
    error: {
      code: ErrorCode.RATE_LIMITED,
      message: 'Too many requests. Try again shortly.',
      requestId: req.id,
    },
  });
}

function make(options: Partial<Options> & { windowMs: number; limit: number }) {
  return rateLimit({
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler,
    // Limits would otherwise bleed between test cases and make them order
    // dependent. Every limiter is covered by a test that enables it directly.
    skip: () => isTest,
    ...options,
  });
}

/** Blunt ceiling so a single address cannot saturate the process. */
export const globalLimiter = make({ windowMs: 60_000, limit: 300 });

/**
 * Credential endpoints are the brute force surface, so they are far tighter
 * than the rest of the API. Counting successes as well as failures stops an
 * attacker from resetting the window with a known-good login.
 */
export const authLimiter = make({ windowMs: 15 * 60_000, limit: 10 });

/**
 * Keyed by user rather than address: the upstream model quota is shared across
 * the whole account, so one signed-in client behind a shifting address should
 * not be able to drain it.
 */
export const chatLimiter = make({
  windowMs: 60_000,
  limit: 20,
  keyGenerator: (req: Request) => req.user?.id ?? ipKeyGenerator(req.ip ?? ''),
});
