import { createApp } from './app';
import { connectDatabase, disconnectDatabase } from './db/connect';
import { env } from './config/env';
import { logger } from './config/logger';
import { seedKnowledgeBase } from './modules/knowledge/seed';

async function main() {
  await connectDatabase();

  // Idempotent and keyed by content checksum, so a restart re-embeds nothing.
  // Running it here rather than as a separate step means a fresh database is
  // never serving an assistant with no documentation behind it.
  //
  // Deliberately not fatal: the app still answers, it just falls back to
  // saying it cannot find anything, which beats refusing to start.
  try {
    await seedKnowledgeBase();
  } catch (err) {
    logger.error({ err }, 'knowledge base seed failed, continuing without it');
  }

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'server listening');
  });

  // Finish in-flight requests before exiting so a rolling deploy does not cut
  // a response in half. The timer is a backstop for a connection that hangs.
  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'shutting down');
    const force = setTimeout(() => {
      logger.error('forced exit after timeout');
      process.exit(1);
    }, 10_000);
    force.unref();

    server.close(async () => {
      await disconnectDatabase();
      clearTimeout(force);
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.error({ reason }, 'unhandled rejection');
  });
}

main().catch((err) => {
  logger.fatal({ err }, 'failed to start');
  process.exit(1);
});
