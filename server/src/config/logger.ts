import pino from 'pino';
import { env, isProduction, isTest } from './env';

/**
 * Redaction is not cosmetic here. Request logging otherwise writes bearer
 * tokens, refresh cookies and raw passwords into whatever aggregates the logs,
 * which turns the log store into a credential store.
 */
const redact = {
  paths: [
    'req.headers.authorization',
    'req.headers.cookie',
    'res.headers["set-cookie"]',
    'req.body.password',
    'req.body.currentPassword',
    'req.body.newPassword',
    '*.password',
    '*.passwordHash',
    '*.token',
    '*.accessToken',
    '*.refreshToken',
  ],
  censor: '[redacted]',
};

export const logger = pino({
  level: isTest ? 'silent' : env.LOG_LEVEL,
  redact,
  base: { env: env.NODE_ENV },
  ...(isProduction
    ? {}
    : {
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname,env' },
        },
      }),
});

export type Logger = typeof logger;
