import { createHmac } from 'node:crypto';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { AppError, forbidden } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import type { Prisma } from '@prisma/client';

const brief = z.object({
  id: z.number().int().positive(),
  name: z.string().max(120),
  version: z.number().int().positive(),
  grantsAccess: z.boolean().optional(),
});
const response = z.object({
  keys: z.array(z.string()),
  people: z.array(z.object({ id: z.uuid(), name: z.string(), department: z.string().nullable() })).optional(),
  more: z.boolean().optional(),
  templates: z.array(brief).optional(),
  template: brief
    .extend({
      steps: z
        .array(
          z.object({
            key: z.string().max(170),
            label: z.string().max(200),
            mode: z.enum(['ACK', 'VIEW', 'EDIT']).default('ACK'),
            users: z.array(z.uuid()),
            predecessors: z.array(z.number().int().min(1).max(64)).max(63).optional(),
          }),
        )
        .min(1)
        .max(64),
    })
    .optional(),
});
export async function portalReadingDirectory(
  config: AppConfig,
  userId: string,
  op: 'member' | 'list' | 'template' | 'people',
  selection?: { template?: number; version?: number; search?: string; ids?: string[] },
  db: Prisma.TransactionClient = prisma,
) {
  if (
    !config.MEDITECH_PORTAL_URL ||
    !config.ERP_AUTH_ENABLED ||
    !config.ERP_SSO_SECRET ||
    !config.ERP_API_URL
  )
    throw new AppError(503, 'READING_DIRECTORY_OFF', 'Portal akış dizini yapılandırılmamış.');
  const who = await db.user.findFirst({
    where: { id: userId, status: 'ACTIVE' },
    select: { erpTenantId: true, erpUserId: true },
  });
  if (!who?.erpUserId || !who.erpTenantId) throw forbidden('Etkin bir portal hesabı gerekli.');
  const q = { sub: who.erpUserId, tenant: who.erpTenantId, op, ...selection, time: Date.now() };
  const proof = createHmac('sha256', config.ERP_SSO_SECRET)
    .update(
      JSON.stringify(['portal.reading.v1', q.sub, q.tenant, q.op, q.template ?? 0, q.version ?? 0, q.time,
        ...(q.op === 'people' ? [q.search ?? '', q.ids ?? []] : [])]),
    )
    .digest('hex');
  const offline = () =>
    new AppError(503, 'READING_DIRECTORY_UNAVAILABLE', 'Akış dizinine ulaşılamadı. Kayıt değiştirilmedi.');
  let res: Response;
  try {
    res = await fetch(config.ERP_API_URL.replace(/\/$/, '') + '/integrations/filehub/reading-context', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-reading-proof': proof },
      body: JSON.stringify(q),
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    throw offline();
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    if (res.status === 403) throw forbidden('Kurum üyeliği doğrulanamadı.');
    if (res.status === 409)
      throw new AppError(
        409,
        'READING_TEMPLATE_CHANGED',
        'Şablon değişmiş veya arşivlenmiş. Listeyi yenileyin.',
      );
    throw offline();
  }
  try {
    const data = response.parse(await res.json());
    return { ...data, tenant: q.tenant };
  } catch {
    throw offline();
  }
}
