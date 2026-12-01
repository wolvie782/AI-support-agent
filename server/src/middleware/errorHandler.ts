import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import mongoose from 'mongoose';
import { ErrorCode, type ApiError } from '@support/shared';
import { AppError, type FieldIssue } from '../utils/AppError';
import { logger } from '../config/logger';
import { isProduction } from '../config/env';

function zodIssues(error: ZodError): FieldIssue[] {
  return error.issues.map((i) => ({
    path: i.path.join('.') || '(root)',
    message: i.message,
  }));
}

/**
 * body-parser rejects malformed, oversized and mis-encoded payloads by
 * throwing http-errors objects. Without this branch they fall through to the
 * generic 500 arm, which both reports the wrong status and, outside
 * production, attaches a stack trace to a plainly client-caused failure.
 */
function fromBodyParser(err: unknown): AppError | null {
  if (typeof err !== 'object' || err === null) return null;
  const e = err as { type?: string; status?: number; statusCode?: number };
  const status = e.status ?? e.statusCode;
  if (typeof status !== 'number') return null;

  switch (e.type) {
    case 'entity.too.large':
      return new AppError(413, ErrorCode.PAYLOAD_TOO_LARGE, 'That request is too large.');
    case 'entity.parse.failed':
      return new AppError(400, ErrorCode.VALIDATION_FAILED, 'The request body is not valid JSON.');
    case 'encoding.unsupported':
    case 'charset.unsupported':
      return new AppError(
        415,
        ErrorCode.UNSUPPORTED_MEDIA_TYPE,
        'That content encoding is not supported.',
      );
    case 'request.aborted':
      return new AppError(400, ErrorCode.VALIDATION_FAILED, 'The request was interrupted.');
    default:
      return null;
  }
}

/** Maps a thrown value onto a response that is safe to serialise. */
function normalise(err: unknown): AppError {
  if (err instanceof AppError) return err;

  const bodyParserError = fromBodyParser(err);
  if (bodyParserError) return bodyParserError;

  if (err instanceof ZodError) {
    return AppError.badRequest('Some fields need attention.', zodIssues(err));
  }

  if (err instanceof mongoose.Error.ValidationError) {
    return AppError.badRequest(
      'Some fields need attention.',
      Object.entries(err.errors).map(([path, e]) => ({ path, message: e.message })),
    );
  }

  if (err instanceof mongoose.Error.CastError) {
    return AppError.notFound();
  }

  // Duplicate key. The offending field is safe to name, its value is not.
  if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
    const key = Object.keys((err as { keyPattern?: Record<string, number> }).keyPattern ?? {})[0];
    return AppError.conflict(
      key ? `That ${key} is already in use.` : 'That value is already in use.',
    );
  }

  return new AppError(500, ErrorCode.INTERNAL, 'Something went wrong on our end.');
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction) {
  next(AppError.notFound(`No route for ${req.method} ${req.path}`));
}

export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    // Mid-stream failure on an SSE response. The stream handler owns the
    // error event, so hand off to Express to tear the socket down.
    next(err);
    return;
  }

  const appError = normalise(err);

  const log = logger.child({ requestId: req.id, path: req.path, method: req.method });
  if (appError.status >= 500) {
    log.error({ err }, 'request failed');
  } else {
    log.warn({ code: appError.code, status: appError.status }, 'request rejected');
  }

  const body: ApiError = {
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details ? { details: appError.details } : {}),
      requestId: req.id,
    },
  };

  // Stack traces are attached outside production only. In production the
  // requestId is the only handle a user gets, and it resolves to the log entry.
  if (!isProduction && appError.status >= 500 && err instanceof Error) {
    (body.error as Record<string, unknown>).stack = err.stack;
  }

  res.status(appError.status).json(body);
}
