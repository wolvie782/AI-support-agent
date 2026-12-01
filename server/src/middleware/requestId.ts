import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      id: string;
    }
  }
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Correlates a client-visible error with its server log entry. An inbound
 * header is honoured so traces survive a proxy hop, but only after validation,
 * since the value is echoed back and would otherwise be a header injection and
 * log forging vector.
 */
export function requestId(req: Request, res: Response, next: NextFunction) {
  const inbound = req.get('x-request-id');
  req.id = inbound && SAFE_ID.test(inbound) ? inbound : randomUUID();
  res.setHeader('x-request-id', req.id);
  next();
}
