import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodType } from 'zod';

type Source = 'body' | 'query' | 'params';

/**
 * Replaces the raw input with the parsed result, so handlers receive coerced,
 * stripped values rather than whatever arrived. Paired with `z.strictObject`
 * this is also the mass-assignment guard: unexpected keys are rejected rather
 * than carried through to a database write.
 */
export function validate<T>(schema: ZodType<T>, source: Source = 'body'): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req[source]);

    if (!result.success) {
      next(result.error);
      return;
    }

    if (source === 'query') {
      // Express 5 exposes req.query through a getter, so it is redefined
      // rather than assigned.
      Object.defineProperty(req, 'query', { value: result.data, writable: true });
    } else {
      req[source] = result.data as never;
    }

    next();
  };
}
