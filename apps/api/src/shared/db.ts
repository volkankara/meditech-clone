import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { resolve } from 'node:path';
import * as schema from './schema';

export function connect(url: string) {
  const pool = new pg.Pool({
    connectionString: url,
    max: 12,
    connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 30000,
  });
  pool.on('error', (error: Error) =>
    console.error(JSON.stringify({ event: 'db.connection', message: error.message })),
  );
  return { pool, db: drizzle(pool, { schema }) };
}
export type Database = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export async function migrateDb(pool: pg.Pool) {
  const client = await pool.connect();
  try {
    await client.query('select pg_advisory_lock(4310001)');
    await migrate(drizzle(client), { migrationsFolder: resolve('apps/api/migrations') });
  } finally {
    try {
      await client.query('select pg_advisory_unlock(4310001)');
    } finally {
      client.release();
    }
  }
}

export type RootDatabase = ReturnType<typeof connect>['db'];
