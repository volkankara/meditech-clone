import { Router, type Request, type Response } from 'express';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema';
import type { Database, RootDatabase } from './db';
import { activeUser } from './http';

export type ScopedHandler = (db: Database, req: Request, res: Response) => Promise<unknown>;

// Keep one connection until the handler (including its own transactions) has finished.
// Its handlers run database reads sequentially on this single pg client.
// Never return a connection with a tenant or role still selected to the shared pool.
export function scopedRouter(root: RootDatabase) {
  const router = Router();
  function register(method: 'get' | 'post' | 'put') {
    return (path: string, handler: ScopedHandler) =>
      router[method](path, async (req, res) => {
        const actor = activeUser(res);
        const client = await root.$client.connect();
        try {
          await client.query('SET ROLE buray_portal_scoped');
          await client.query("select set_config('portal.organization', $1, false)", [
            String(actor.organizationId),
          ]);
          await handler(drizzle(client, { schema }), req, res);
        } finally {
          try {
            await client.query('RESET ROLE; RESET portal.organization');
            client.release();
          } catch {
            client.release(true);
          }
        }
      });
  }
  return { router, get: register('get'), post: register('post'), put: register('put') };
}
