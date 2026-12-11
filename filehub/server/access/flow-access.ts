import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma } from '@prisma/client';
import type { FastifyRequest } from 'fastify';
import { conflict, forbidden } from '../lib/errors.js';
import type { AppConfig } from '../config.js';
import type { PermissionKey } from './catalog.js';
import type { Grant } from './policy.js';
import { portalReadingDirectory } from '../services/reading-directory.js';

export type FlowMember = { tenant: string; keys: string[] };
export type ActiveGrant = { id: string; position: number; mode: 'VIEW' | 'EDIT'; clearance: number };
const observedEdits = new WeakMap<FastifyRequest, ActiveGrant>();
export function rememberFlowEdit(req: FastifyRequest, grant: ActiveGrant) {
  observedEdits.set(req, grant);
}
export async function checkFlowRevision(
  db: Prisma.TransactionClient,
  request: FastifyRequest,
  docId: string,
  versionId: string | null,
  uid: string,
  changedBoundary: boolean,
) {
  if (!versionId) return;
  const active = await db.readingFlowRun.findFirst({
    where: { versionId, status: 'ACTIVE', grantsAccess: true },
    select: { id: true, position: true },
  });
  const observed = observedEdits.get(request);
  if (observed && (!active || active.id !== observed.id || active.position !== observed.position))
    throw conflict('FLOW_STEP_CHANGED', 'Düzenleme adımı değişti. Belgeyi yeniden açın.');
  if (!active) return;
  const grant = await documentFlowGrant(db, await workflowMember(uid, db, true), docId);
  if (grant?.id !== active.id || grant.mode !== 'EDIT' || changedBoundary)
    throw forbidden(
      'Etkin adım yalnız yetkili departmanın içerik düzenlemesine açıktır. Alan ve gizlilik düzeyi korunur.',
    );
  return active.id;
}
const scope = new AsyncLocalStorage<{
  config: AppConfig;
  members: Map<string, Promise<FlowMember | undefined>>;
}>();
export const withFlowAccess = (config: AppConfig, done: () => void) =>
  scope.run({ config, members: new Map() }, done);

/** Fetch once per request. No directory authority survives a request, a failed lookup, or a tenant switch. */
export async function workflowMember(
  uid: string,
  db: Prisma.TransactionClient,
  fresh = false,
): Promise<FlowMember | undefined> {
  const ctx = scope.getStore();
  if (!ctx?.config.MEDITECH_PORTAL_URL || !ctx.config.ERP_AUTH_ENABLED) return;
  const existing = ctx.members.get(uid);
  if (existing && !fresh) return existing;
  const result = (async () => {
    const rows = await db.$queryRaw<
      { ok: number }[]
    >`SELECT 1 AS ok FROM "ReadingFlowRun" r JOIN "User" u ON u."erpTenantId"=r."tenantId" WHERE u.id=${uid}::uuid AND u.status='ACTIVE' AND r.status='ACTIVE' AND r."grantsAccess" LIMIT 1`;
    if (!rows.length) return;
    try {
      const { tenant, keys } = await portalReadingDirectory(ctx.config, uid, 'member', undefined, db);
      return { tenant, keys };
    } catch {
      return;
    }
  })();
  ctx.members.set(uid, result);
  return result;
}
// Aliases d and s are also used by documentAccessFrom. Never materialize every document ID in the list query.
const active = (
  member: FlowMember,
) => Prisma.sql`FROM "ReadingFlowRun" r JOIN "ReadingFlowStep" st ON st."runId"=r.id AND st.position=r.position
  WHERE r."versionId"=d."currentVersionId" AND r.status='ACTIVE' AND r."grantsAccess" AND r."tenantId"=${member.tenant}::uuid
  AND st.key IN (${Prisma.join(member.keys)}) AND st.mode IN ('VIEW','EDIT')
  AND d.status NOT IN ('ARCHIVED','CANCELLED') AND s."closedAt" IS NULL`;
export function flowPermissionSql(
  member: FlowMember | undefined,
  permission: PermissionKey,
  minimum: Prisma.Sql = Prisma.sql`1`,
) {
  if (
    !member?.keys.length ||
    !['document.view', 'document.edit', 'document.view_confidential'].includes(permission)
  )
    return Prisma.sql`FALSE`;
  return Prisma.sql`EXISTS(SELECT 1 ${active(member)} AND r.clearance >= ${minimum} ${permission === 'document.edit' ? Prisma.sql`AND st.mode='EDIT'` : permission === 'document.view_confidential' ? Prisma.sql`AND r.clearance>=4` : Prisma.empty})`;
}
export async function documentFlowGrant(
  db: Prisma.TransactionClient,
  member: FlowMember | undefined,
  doc: string,
) {
  if (!member?.keys.length) return;
  const records = await db.$queryRaw<
    ActiveGrant[]
  >(Prisma.sql`SELECT a.* FROM "Document" d JOIN "SharedSpace" s ON s.id=d."spaceId"
    CROSS JOIN LATERAL(SELECT r.id,r.position,st.mode,r.clearance ${active(member)}) a WHERE d.id=${doc}::uuid LIMIT 1`);
  return records[0];
}
export function flowGrants(g: ActiveGrant, documentId: string): Grant[] {
  const keys: PermissionKey[] = ['document.view'];
  if (g.mode === 'EDIT') keys.push('document.edit');
  if (g.clearance >= 4) keys.push('document.view_confidential');
  return keys.map((permission) => ({
    permission,
    scope: 'DOCUMENT',
    documentId,
    unitIds: null,
    clearance: g.clearance,
    source: 'flow',
    roleName: 'İş akışı adımı',
  }));
}
