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
import { serveClient } from './serveClient';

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

  // Scoped to the API rather than the whole app. Vite emits its module script
  // and stylesheet with `crossorigin`, so the browser attaches an Origin
  // header even when fetching them from the very origin that served the page.
  // A global allowlist then rejects the app's own JavaScript with a 403: the
  // HTML loads, nothing boots, and the logs blame CORS for a request that was
  // never cross-origin. Static files need no CORS when they are same-origin.
  app.use(
    '/api',
    cors((req, callback) => {
      const origin = req.headers.origin;
      // Browsers send Origin on same-origin POSTs too, so the app's own
      // requests arrive carrying one and would be judged against the
      // allowlist. Comparing it to the host that served the request accepts
      // those without configuration, which is what lets a deployment where
      // one process serves both the API and the page work out of the box. A
      // request whose Origin is its own host is same-origin by definition and
      // cannot be a cross-site attack.
      const forwarded = req.headers['x-forwarded-proto'];
      const proto =
        (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim() ?? 'http';
      const self = `${proto}://${req.headers.host ?? ''}`;
      const allowed = !origin || origin === self || env.CORS_ORIGINS.includes(origin);

      if (allowed) {
        return callback(null, {
          origin: true,
          credentials: true,
          methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
          allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'Idempotency-Key'],
          exposedHeaders: ['X-Request-Id'],
          maxAge: 600,
        });
      }

      // A plain Error here surfaces as a 500 reading "Something went wrong on
      // our end", which blames the server for what is actually a
      // configuration decision and sends whoever is debugging it looking in
      // entirely the wrong place. The rejected origin is named because it is
      // already known to the caller, who sent it.
      return callback(AppError.forbidden(`Origin ${origin} is not allowed to call this API.`));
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

  serveClient(app);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
