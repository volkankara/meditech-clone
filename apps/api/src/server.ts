import { z } from 'zod';
import { connect } from './shared/db';
import { createApp, serveWeb } from './app';

const config = z
  .object({
    DATABASE_URL: z.url(),
    PORT: z.coerce.number().int().min(1).max(65535).default(4310),
    HOST: z.string().default('127.0.0.1'),
    PUBLIC_ORIGIN: z.url(),
    NODE_ENV: z.enum(['production', 'development']).default('production'),
  })
  .parse(process.env);
const secure = config.NODE_ENV === 'production';
if (secure && new URL(config.PUBLIC_ORIGIN).protocol !== 'https:')
  throw new Error('Üretim erişimi için PUBLIC_ORIGIN bir HTTPS adresi olmalıdır.');
const { db, pool } = connect(config.DATABASE_URL);
const app = createApp(db, { origin: config.PUBLIC_ORIGIN, secure });
serveWeb(app);
const server = app.listen(config.PORT, config.HOST, () =>
  console.log('Portal hazır: ' + config.PUBLIC_ORIGIN),
);
function stop() {
  server.close(() => {
    void pool.end();
  });
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
