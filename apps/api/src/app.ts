import { qualityRoutes } from './modules/quality/routes';
import { workspaceRouter } from './modules/filehub/workspace';
import { filehubConfig, filehubRoutes } from './modules/filehub/routes';
import { safetyRoutes } from './modules/safety/routes';
import { organizationRoutes } from './modules/organization/routes';
import { flowRoutes } from './modules/flows/routes';
import { erpSource } from './modules/flows/erp';
import { flowBridge } from './modules/flows/bridge';
import express from 'express';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { Actor } from '@portal/contracts';
import type { RootDatabase } from './shared/db';
import { activeUser, ensure, errorHandler } from './shared/http';
import { resolveActor } from './shared/auth/service';
import { authRoutes } from './shared/auth/routes';
import { hrRoutes } from './modules/hr/routes';
import { documentRoutes } from './modules/documents/routes';
import { workspaceRoutes } from './modules/workspace/routes';

declare global {
  namespace Express {
    interface Locals {
      actor?: Actor;
      requestId: string;
    }
  }
}
export function createApp(
  db: RootDatabase,
  options: { origin: string; demo?: boolean; secure?: boolean; dev?: boolean; integrationsEnv?: NodeJS.ProcessEnv },
) {
  const app = express();
  const origin = new URL(options.origin);
  if (options.demo)
    ensure(
      ['localhost', '127.0.0.1'].includes(origin.hostname) && !options.secure,
      500,
      'Örnek alan yalnızca yerel erişime açıktır.',
    );
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: options.dev
        ? false
        : {
            directives: {
              'script-src': ["'self'"],
              'font-src': ["'self'"],
              'style-src': ["'self'", "'unsafe-inline'"],
              'img-src': ["'self'", 'data:'],
              'upgrade-insecure-requests': options.secure ? [] : null,
            },
          },
      strictTransportSecurity: options.secure ? undefined : false,
    }),
  );
  if (options.demo) app.use('/calisan', express.static(resolve('dist/mobile'), { index: 'index.html' }));
  app.use('/api', (req, res, next) => {
    res.locals.requestId = randomUUID();
    res.setHeader('X-Request-Id', res.locals.requestId);
    res.setHeader('Cache-Control', 'no-store');
    if (options.demo)
      ensure(
        req.hostname === '127.0.0.1' || req.hostname === 'localhost',
        403,
        'Yerel erişim gereklidir.',
      );
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const allowed =
        req.headers.origin === origin.origin ||
        (options.demo && req.headers.origin === origin.origin.replace('127.0.0.1', 'localhost'));
      ensure(!req.headers.origin || allowed, 403, 'İsteğin kaynağı doğrulanamadı.');
      if (!req.path.startsWith('/filehub/') || req.path === '/filehub/connect') ensure(req.is('application/json'), 415, 'İstek JSON biçiminde olmalıdır.');
    }
    next();
  });
  app.get('/api/health', async (_req, res) => {
    const { sql } = await import('drizzle-orm');
    await db.execute(sql`select 1`);
    res.json({ status: 'ok' });
  });
  app.use('/api', async (req, res, next) => {
    res.locals.actor = await resolveActor(db, req);
    next();
  });
  app.use(
    '/api/auth',
    express.json({ limit: '16kb' }),
    authRoutes(db, options.demo === true, options.secure === true),
  );
  const filehub = filehubConfig(options.integrationsEnv ?? process.env, options.secure === true);
  app.use('/api/filehub', workspaceRouter(db,filehub,options.secure === true));
  const bridge = filehubRoutes(db,filehub);
  app.use(['/api/iam', '/api/integrations/filehub'], express.json({ limit: '4kb' }));
  app.use('/api', bridge);
  app.use('/api', flowBridge(db,filehub));
  app.use('/api', (_req, res, next) => {
    activeUser(res);
    next();
  });
  app.use('/api/documents', express.json({ limit: '7mb' }), documentRoutes(db));
  app.use('/api/hr', express.json({ limit: '32kb' }), hrRoutes(db));
  app.use('/api/organization', express.json({ limit: '32kb' }), organizationRoutes(db));
  app.use('/api/system/flows', express.json({limit:'64kb'}), flowRoutes(db,erpSource(options.integrationsEnv??process.env)));
  app.use('/api/safety', express.json({ limit: '32kb' }), safetyRoutes(db));
  app.use('/api/quality', express.json({ limit: '32kb' }), qualityRoutes(db));
  app.use('/api', workspaceRoutes(db));
  app.use('/api', (_req, res) => res.status(404).json({ message: 'Uç nokta bulunamadı.' }));
  app.use(errorHandler);
  return app;
}
export function serveWeb(app: express.Express, dir = resolve('dist/web')) {
  app.use(
    express.static(dir, {
      index: false,
      setHeaders(res, file) {
        // OCR compiles WebAssembly inside its local, separately served worker.
        if (file.endsWith('worker.min.js'))
          res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' data: blob:");
        if (file.includes('assets'))
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }),
  );
  app.get('/{*route}', (req, res) => {
    if (!req.accepts('html') || req.path.startsWith('/assets/') || req.path.startsWith('/processors/')) {
      res.sendStatus(404);
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile('index.html', { root: dir });
  });
}
