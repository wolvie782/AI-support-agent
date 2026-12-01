import { ErrorCode } from '@support/shared';

export interface FieldIssue {
  path: string;
  message: string;
}

/**
 * An error whose message is safe to show a user. Anything thrown that is not
 * an AppError is treated as a leak risk and reported as a generic 500.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: FieldIssue[];
  readonly expose = true;

  constructor(status: number, code: ErrorCode, message: string, details?: FieldIssue[]) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    if (details) this.details = details;
    Error.captureStackTrace?.(this, AppError);
  }

  static badRequest(message: string, details?: FieldIssue[]) {
    return new AppError(400, ErrorCode.VALIDATION_FAILED, message, details);
  }

  static unauthenticated(message = 'Sign in to continue.') {
    return new AppError(401, ErrorCode.UNAUTHENTICATED, message);
  }

  static invalidCredentials(message = 'That email or password is incorrect.') {
    return new AppError(401, ErrorCode.INVALID_CREDENTIALS, message);
  }

  static forbidden(message = 'You do not have access to this resource.') {
    return new AppError(403, ErrorCode.FORBIDDEN, message);
  }

  /**
   * Used for resources owned by another user as well as genuinely missing
   * ones, so the response cannot be used to probe which ids exist.
   */
  static notFound(message = 'Not found.') {
    return new AppError(404, ErrorCode.NOT_FOUND, message);
  }

  static conflict(message: string) {
    return new AppError(409, ErrorCode.CONFLICT, message);
  }

  static rateLimited(message = 'Too many requests. Try again shortly.') {
    return new AppError(429, ErrorCode.RATE_LIMITED, message);
  }

  static quotaExceeded(message: string) {
    return new AppError(429, ErrorCode.DAILY_QUOTA_EXCEEDED, message);
  }

  static upstreamUnavailable(message = 'The assistant is unavailable right now.') {
    return new AppError(503, ErrorCode.UPSTREAM_UNAVAILABLE, message);
  }
}
