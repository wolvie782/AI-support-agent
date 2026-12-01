import express, { type Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { env, isProduction } from './config/env';
import { requestId } from './middleware/requestId';
import { globalLimiter } from './middleware/rateLimit';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { AppError } from './utils/AppError';
import { authRouter } from './modules/auth/auth.routes';
import { conversationRouter, messageRouter } from './modules/conversations/conversation.routes';
import { chatRouter } from './modules/chat/chat.routes';
import { metricsRouter } from './modules/metrics/metrics.routes';

export function createApp(): Express {
  const app = express();

  // Required for correct client IPs behind a proxy, which the rate limiters
  // key on. Left off by default: trusting a forwarded header when nothing
  // sets it lets a caller spoof its own address and evade those limits.
  if (env.TRUST_PROXY) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(requestId);

  app.use(
    helmet({
      contentSecurityPolicy: isProduction ? undefined : false,
      crossOriginEmbedderPolicy: false,
      hsts: isProduction,
    }),
  );

  app.use(
    cors({
      origin(origin, callback) {
        // Same-origin and server-to-server calls arrive without an Origin.
        if (!origin || env.CORS_ORIGINS.includes(origin)) return callback(null, true);

        // A plain Error here surfaces as a 500 reading "Something went wrong
        // on our end", which blames the server for what is actually a
        // configuration decision and sends whoever is debugging it looking in
        // entirely the wrong place. The rejected origin is named because it
        // is already known to the caller, who sent it.
        return callback(AppError.forbidden(`Origin ${origin} is not allowed to call this API.`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'Idempotency-Key'],
      exposedHeaders: ['X-Request-Id'],
      maxAge: 600,
    }),
  );

  // Chat payloads are small. A tight ceiling keeps oversized bodies from
  // being parsed at all rather than rejecting them after the work is done.
  app.use(express.json({ limit: '32kb' }));
  app.use(cookieParser());

  // Ahead of the routes but after health, so an orchestrator's liveness probe
  // is never the thing that gets throttled.
  app.get('/api/health', (_req, res) => {
    const dbUp = mongoose.connection.readyState === 1;
    res.status(dbUp ? 200 : 503).json({
      status: dbUp ? 'ok' : 'degraded',
      db: dbUp ? 'up' : 'down',
      uptime: Math.floor(process.uptime()),
    });
  });

  app.use(globalLimiter);
  app.use('/api/auth', authRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api/conversations', conversationRouter);
  app.use('/api/messages', messageRouter);
  app.use('/api/metrics', metricsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
