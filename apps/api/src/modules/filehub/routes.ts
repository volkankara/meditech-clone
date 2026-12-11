import { createHash, createHmac, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { login } from '@portal/contracts';
import type { RootDatabase } from '../../shared/db';
import { activeUser, ensure } from '../../shared/http';
import { authenticate } from '../../shared/auth/service';

export function filehubConfig(env: NodeJS.ProcessEnv, secure: boolean) {
  const { FILEHUB_PUBLIC_URL: url, FILEHUB_SSO_SECRET: secret, FILEHUB_ORGANIZATION_ID: org } = env;
  if (!url && !secret && !org && !env.FILEHUB_API_URL) return undefined;
  const origin = new URL(z.url().parse(url));
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash ||
      !(origin.protocol === 'https:' || (!secure && origin.protocol === 'http:' && ['localhost','127.0.0.1'].includes(origin.hostname))))
    throw new Error('FILEHUB_PUBLIC_URL geçerli bir HTTPS kök adresi olmalıdır. Yerelde loopback HTTP kullanılabilir.');
  const upstream = new URL(env.FILEHUB_API_URL || origin.origin);
  if (!['http:', 'https:'].includes(upstream.protocol) || upstream.username || upstream.password || upstream.search || upstream.hash || upstream.pathname !== '/') throw new Error('FILEHUB_API_URL bir servis kök adresi olmalıdır.');
  return { upstream: upstream.origin, origin: origin.origin, secret: z.string().min(32).max(512).regex(/^\S+$/).refine(s => !/development-only|change.?me|example|placeholder/i.test(s)).parse(secret),
    organizationId: z.coerce.number().int().positive().parse(org) };
}
export type FilehubConfig = NonNullable<ReturnType<typeof filehubConfig>>;
type Config = ReturnType<typeof filehubConfig>;

// Membership and employee status are re-read for issuance and password re-verification.
export async function identity(db: RootDatabase, user: number, org: number) {
  const { rows } = await db.execute<{ sub: string; tenantId: string; email: string; name: string }>(sql`
    select u.identity_id as sub, o.identity_id as "tenantId", u.email, u.name
    from organization_members m join organizations o on o.id=m.organization_id join users u on u.id=m.user_id
    left join employees e on e.id=m.employee_id and e.organization_id=m.organization_id
    where m.user_id=${user} and m.organization_id=${org} and (m.employee_id is null or e.status='active')`);
  return rows[0];
}
export function issueFilehubTicket(config: FilehubConfig, profile: {sub:string; tenantId:string; email:string; name:string}) {
  const iat = Math.floor(Date.now()/1000);
  const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString('base64url');
  const message = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ ...profile, iss:'buray-erp', aud:'buray-filehub', iat, exp:iat+45, jti:randomUUID() });
  return message + '.' + createHmac('sha256',config.secret).update(message).digest('base64url');
}
export function filehubRoutes(db: RootDatabase, config: Config) {
  const router = Router();
  router.get('/integrations/filehub', async (_req,res) => {
    const actor = activeUser(res);
    if (!config || config.organizationId !== actor.organizationId) return res.json({ enabled: false });
    const profile = await identity(db, actor.id, actor.organizationId);
    return res.json(profile ? { enabled: true, profile } : { enabled: false });
  });
  router.post('/integrations/filehub/launch', async (req,res) => {
    const actor = activeUser(res);
    ensure(config && actor.organizationId === config.organizationId, 403, 'Bu kurum için FileHub bağlantısı yok.');
    const { section } = z.object({ section: z.enum(['spaces','documents','quality','intake']) }).strict().parse(req.body);
    const profile = await identity(db, actor.id, actor.organizationId);
    ensure(profile, 403, 'Aktif kurum üyeliği gerekir.');
    const token = issueFilehubTicket(config, profile);
    res.json({ url: config.origin + '/?section=' + section + '#erp-sso=' + token });
  });
  // Existing FileHub password/step-up contract. No portal session or reusable token is minted here.
  const limit = (maximum:number, keyGenerator: (req:import('express').Request)=>string) =>
    rateLimit({windowMs:900000,limit:maximum,standardHeaders:'draft-7',legacyHeaders:false,keyGenerator});
  if (config) router.post('/iam/login',
    limit(300, req=>ipKeyGenerator(req.socket.remoteAddress || '127.0.0.1')),
    limit(15, req=>createHash('sha256').update(String(req.body?.email ?? '').trim().toLowerCase()).digest('hex')),
    async (req,res) => {
    const input = login.extend({tenantId:z.uuid()}).strict().parse(req.body);
    const userId = await authenticate(db,input.email,input.password);
    const profile = await identity(db,userId,config.organizationId);
    ensure(profile && profile.tenantId === input.tenantId,401,'E-posta veya parola hatalı.');
    res.json({ requiresMfa:false, user:{ id:profile.sub, tenantId:profile.tenantId, email:profile.email } });
  });
  return router;
}
