import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { login, role } from '@portal/contracts';
import type { Database } from '../db';
import { activeUser, first } from '../http';
import { users } from './schema';
import { authenticate, startMobileSession, startSession, endSession } from './service';

export const demoEmail = (value: z.infer<typeof role>) => value + '@ornek.invalid';
export function authRoutes(db: Database, demo: boolean, secure: boolean) {
  const router = Router();
  router.get('/session', (_req, res) => res.json({ user: res.locals.actor ?? null, demo }));
  const limit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { message: 'Çok sayıda giriş denemesi yapıldı. Bir süre sonra tekrar deneyin.' },
  });
  router.post('/login', limit, async (req, res) => {
    const input = login.parse(req.body);
    await startSession(db, req, res, await authenticate(db, input.email, input.password), secure);
    res.status(204).end();
  });
  router.post('/mobile/login', limit, async (req, res) => {
    const input = login.parse(req.body);
    const userId = await authenticate(db, input.email, input.password);
    const token = await startMobileSession(db, req, userId);
    res.json({ token });
  });
  if (demo)
    router.post('/demo', limit, async (req, res) => {
      const input = z.object({ role }).parse(req.body);
      const user = first(
        await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, demoEmail(input.role))),
      );
      await startSession(db, req, res, user.id, false);
      res.status(204).end();
    });
  router.post('/logout', async (req, res) => {
    activeUser(res);
    await endSession(db, req);
    res
      .clearCookie('buray_fh_workspace', {path:'/api/filehub',httpOnly:true,sameSite:'strict',secure})
      .clearCookie('buray_session', { path: '/', httpOnly: true, sameSite: 'strict', secure })
      .status(204)
      .end();
  });
  return router;
}
