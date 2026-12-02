import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { env } from './config/env';
import { logger } from './config/logger';

/**
 * Serves the built client from the API process, when a build is present.
 *
 * Under compose, nginx serves the client and proxies the API, and this does
 * nothing because there is no build in the image. On a host that gives you a
 * single service it is the whole front door.
 *
 * Putting both behind one origin is not only about saving a service. Static
 * hosts commonly buffer proxied responses, which turns token-by-token
 * streaming into one delivery at the end, and a cross-origin split would also
 * break the SameSite=Strict refresh cookie. Same origin avoids both, plus
 * CORS preflights entirely.
 */
function resolveClientDir(): string | null {
  if (env.CLIENT_DIST_PATH) {
    const configured = resolve(env.CLIENT_DIST_PATH);
    return existsSync(join(configured, 'index.html')) ? configured : null;
  }

  // Alongside the bundle, which is where the single-image build puts it.
  const beside = join(dirname(fileURLToPath(import.meta.url)), 'client');
  return existsSync(join(beside, 'index.html')) ? beside : null;
}

export function serveClient(app: Express): void {
  const clientDir = resolveClientDir();

  if (!clientDir) {
    logger.info('no client build bundled, serving the API only');
    return;
  }

  logger.info({ clientDir }, 'serving the client from the api process');

  app.use(
    express.static(clientDir, {
      // Filenames are content-hashed, so they can be cached indefinitely.
      // index.html must not be, or a browser keeps loading an old build that
      // points at asset names which no longer exist.
      index: false,
      setHeaders(res, filePath) {
        res.setHeader(
          'Cache-Control',
          filePath.endsWith('index.html')
            ? 'no-cache, must-revalidate'
            : 'public, max-age=31536000, immutable',
        );
      },
    }),
  );

  // SPA fallback. Written as middleware rather than a wildcard route because
  // Express 5 rejects the old '*' pattern, and because this has to let
  // anything under /api fall through to the API's own 404 rather than
  // answering it with the HTML shell.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/')) return next();
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();

    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.sendFile(join(clientDir, 'index.html'), (err) => {
      if (err) next(err);
    });
  });
}
