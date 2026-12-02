import { createServer } from 'node:http';
import { z } from 'zod';
import { createApp, serveWeb } from '../apps/api/src/app';
import { connect, migrateDb } from '../apps/api/src/shared/db';
import { startPostgres } from './postgres';
import { seedDemo } from './seed';
import { activePort, dataDir, registerRun, stopLocal } from './local-control';

async function startLocal() {
  const running = await activePort();
  if (running) {
    console.log('Portal zaten açık: http://127.0.0.1:' + running);
    return;
  }
  const port = z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .parse(process.env.PORT ?? 4310);
  const dbPort = z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .parse(process.env.PORTAL_PG_PORT ?? 55438);
  const cluster = await startPostgres(dataDir, dbPort);
  const { db, pool } = connect(cluster.url);
  try {
    await migrateDb(pool);
    await seedDemo(db);
    const origin = 'http://127.0.0.1:' + port;
    const dev = process.argv.includes('--dev');
    const app = createApp(db, { origin, demo: true, dev });
    const server = createServer(app);
    const vite = dev
      ? await (await import('vite')).createServer({ server: { middlewareMode: true, hmr: { server } } })
      : undefined;
    if (vite) app.use(vite.middlewares);
    else serveWeb(app);
    await new Promise<void>((ready, fail) => {
      server.once('error', fail);
      server.listen(port, '127.0.0.1', ready);
    });
    await registerRun(port, async () => {
      await vite?.close();
      await new Promise<void>((done, fail) => server.close((error) => (error ? fail(error) : done())));
      try {
        await pool.end();
      } finally {
        await cluster.stop();
      }
    });
    console.log('Buray Portal hazır: ' + origin);
  } catch (error) {
    await pool.end();
    await cluster.stop();
    throw error;
  }
}
if (process.argv.includes('--stop')) await stopLocal();
else await startLocal();
