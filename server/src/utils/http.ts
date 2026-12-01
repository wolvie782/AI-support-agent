import type { Request } from 'express';
import { AppError } from './AppError';

/**
 * Express types a path parameter as `string | string[]`, since a repeated
 * segment can produce an array. Routes here validate params with zod before
 * reaching a handler, so the array case is already excluded; this narrows the
 * type at one place instead of casting at every call site.
 */
export function pathParam(req: Request, name: string): string {
  const value = (req.params as Record<string, string | string[] | undefined>)[name];
  if (typeof value !== 'string') throw AppError.notFound();
  return value;
}
