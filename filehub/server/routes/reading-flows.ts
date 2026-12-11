import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { prisma } from '../lib/prisma.js';
import { AppError, conflict, forbidden, notFound } from '../lib/errors.js';
import { requireAuth, requireCsrf } from '../services/auth.js';
import { loadDocumentAccess, type DocumentAccess } from '../access/guard.js';
import { assigneeCandidates } from '../access/assignees.js';
import { auditEntry, createActivityAudit } from '../services/audit.js';
import { portalReadingDirectory } from '../services/reading-directory.js';

const params = z.object({ id: z.uuid() }),
  ver = z.object({ versionId: z.uuid() }).strict(),
  positive = z.number().int().positive();
const create = ver.extend({ template: positive, version: positive }).strict();
const target = ver.extend({ runId: z.uuid(), position: positive.max(64) }).strict();
const fields = {
  steps: { orderBy: { position: 'asc' as const }, include: { reader: { select: { displayName: true } } } },
  assignedBy: { select: { displayName: true } },
  cancelledBy: { select: { displayName: true } },
};
const writable = (a: DocumentAccess) =>
  !a.space.closedAt && !['ARCHIVED', 'CANCELLED'].includes(a.document.status);
const assigns = (a: DocumentAccess) => a.permissions.includes('document.assign');
const mutate = { preHandler: [requireAuth, requireCsrf] };
function record(
  tx: Prisma.TransactionClient,
  req: FastifyRequest,
  a: DocumentAccess,
  action: string,
  metadata: Prisma.InputJsonObject,
) {
  return createActivityAudit(
    auditEntry(req, {
      action,
      objectId: a.document.id,
      spaceId: a.space.id,
      objectName: a.document.title,
      metadata,
    }),
    tx,
  );
}
async function locked<T>(
  id: string,
  versionId: string,
  request: FastifyRequest,
  operation: (tx: Prisma.TransactionClient, a: DocumentAccess) => Promise<T>,
) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`select id from "Document" where id=${id}::uuid for update`;
      const a = await loadDocumentAccess(id, request.auth!.userId, undefined, request, tx);
      if (!writable(a) || a.document.currentVersionId !== versionId)
        throw conflict('READING_VERSION_CHANGED', 'Belge veya sürüm artık işleme açık değil.');
      return operation(tx, a);
    },
    { timeout: 15000 },
  );
}
export async function readingFlowRoutes(app: FastifyInstance, config: AppConfig) {
  const path = '/api/dms/documents/:id/reading-flow';
  app.get(path, { preHandler: [requireAuth] }, async (req) => {
    const { id } = params.parse(req.params),
      { versionId } = ver.parse(req.query),
      uid = req.auth!.userId;
    const a = await loadDocumentAccess(id, uid, undefined, req);
    const current = a.document.currentVersionId === versionId;
    if (
      !current &&
      (!a.permissions.includes('document.view_history') ||
        !(await prisma.documentVersion.findFirst({
          where: { id: versionId, documentId: id },
          select: { id: true },
        })))
    )
      throw notFound('Belge sürümü bulunamadı.');
    const identity = await prisma.user.findUniqueOrThrow({
      where: { id: uid },
      select: { erpTenantId: true, erpUserId: true },
    });
    if (!identity.erpTenantId || !identity.erpUserId) throw forbidden('Bu ekran için portal hesabı gerekli.');
    const where = { versionId, tenantId: identity.erpTenantId };
    const run = await prisma.readingFlowRun.findFirst({
      where: { ...where, status: { not: 'CANCELLED' } },
      include: fields,
    });
    const past = await prisma.readingFlowRun.findMany({
      where: { ...where, status: 'CANCELLED' },
      orderBy: { assignedAt: 'desc' },
      take: 20,
      include: fields,
    });
    const editable = current && writable(a),
      manager = assigns(a) && editable;
    let data: Awaited<ReturnType<typeof portalReadingDirectory>> | undefined,
      warning = '';
    try {
      data = await portalReadingDirectory(config, uid, manager && !run ? 'list' : 'member');
    } catch (e) {
      if (!(e instanceof AppError) || e.statusCode !== 503) throw e;
      warning = e.message;
    }
    const step = run?.steps.find((s) => s.position === run.position);
    return {
      run,
      past,
      current,
      editable,
      canAssign: !!data && manager && !run,
      canCancel: !!data && manager && run?.status === 'ACTIVE',
      canAck: !!data && editable && run?.status === 'ACTIVE' && !!step && data.keys.includes(step.key),
      templates: data?.templates ?? [],
      warning,
    };
  });
  app.post(path + '/assign', mutate, async (req, reply) => {
    const { id } = params.parse(req.params),
      input = create.parse(req.body),
      uid = req.auth!.userId;
    const initial = await loadDocumentAccess(id, uid, undefined, req);
    if (!assigns(initial)) throw forbidden('Bu belge için atama yetkisi gerekiyor.');
    const ctx = await portalReadingDirectory(config, uid, 'template', {
      template: input.template,
      version: input.version,
    });
    const tpl = ctx.template;
    if (!tpl || tpl.id !== input.template || tpl.version !== input.version)
      throw conflict('READING_TEMPLATE_CHANGED', 'Şablon güncel değil.');
    const result = await locked(id, input.versionId, req, async (tx, a) => {
      if (!assigns(a)) throw forbidden('Bu belge için atama yetkisi gerekiyor.');
      if (
        await tx.readingFlowRun.findFirst({
          where: { versionId: input.versionId, status: { not: 'CANCELLED' } },
        })
      )
        throw conflict('READING_ALREADY_ASSIGNED', 'Bu sürüme zaten bir akış atanmış.');
      const recipients = [...new Set(tpl.steps.flatMap((s) => s.users))];
      const users = await tx.user.findMany({
        where: { erpTenantId: ctx.tenant, status: 'ACTIVE', erpUserId: { in: recipients } },
        select: { id: true, erpUserId: true },
      });
      const candidates = await assigneeCandidates(
        a,
        null,
        true,
        tx,
        users.map((u) => u.id),
      );
      const visible = new Set(candidates.map((c) => c.id));
      const eligible = new Set(users.filter((u) => visible.has(u.id)).map((u) => u.erpUserId));
      for (const step of tpl.steps)
        if (!step.users.some((user) => eligible.has(user)))
          throw new AppError(
            422,
            'READING_NO_RECIPIENT',
            step.label + ' adımı için bu belgeyi görebilen etkin bir kullanıcı bulunamadı.',
          );
      const run = await tx.readingFlowRun.create({
        data: {
          versionId: input.versionId,
          tenantId: ctx.tenant,
          templateId: tpl.id,
          templateVersion: tpl.version,
          name: tpl.name,
          status: 'ACTIVE',
          assignedById: uid,
          steps: { create: tpl.steps.map((s, i) => ({ position: i + 1, key: s.key, label: s.label })) },
        },
      });
      await record(tx, req, a, 'READING_FLOW_ASSIGNED', {
        runId: run.id,
        versionId: input.versionId,
        template: tpl.id,
        templateVersion: tpl.version,
      });
      return { id: run.id };
    });
    return reply.code(201).send(result);
  });
  for (const action of ['ack', 'cancel'] as const)
    app.post(path + '/' + action, mutate, async (req) => {
      const { id } = params.parse(req.params),
        uid = req.auth!.userId;
      const input =
        action === 'cancel'
          ? target
              .extend({ reason: z.string().trim().min(1).max(500) })
              .strict()
              .parse(req.body)
          : { ...target.parse(req.body), reason: '' };
      await loadDocumentAccess(id, uid, undefined, req);
      const ctx = await portalReadingDirectory(config, uid, 'member');
      return locked(id, input.versionId, req, async (tx, a) => {
        const run = await tx.readingFlowRun.findFirst({
          where: { id: input.runId, versionId: input.versionId, tenantId: ctx.tenant },
          include: { steps: { orderBy: { position: 'asc' } } },
        });
        if (!run) throw notFound('Atanmış akış bulunamadı.');
        const step = run.steps[input.position - 1];
        if (action === 'ack' && step?.readerId === uid && step.acknowledgedAt && run.status !== 'CANCELLED')
          return { ok: true };
        if (run.status !== 'ACTIVE' || run.position !== input.position || !step)
          throw conflict('READING_STEP_CHANGED', 'Akışın sırası değişmiş. Ekranı yenileyin.');
        const now = new Date();
        if (action === 'cancel') {
          if (!assigns(a)) throw forbidden('Bu belge için atama yetkisi gerekiyor.');
          const reason = input.reason;
          await tx.readingFlowRun.update({
            where: { id: run.id },
            data: { status: 'CANCELLED', endedAt: now, cancelledById: uid, reason },
          });
          await record(tx, req, a, 'READING_FLOW_CANCELLED', {
            runId: run.id,
            versionId: input.versionId,
            reason,
          });
        } else {
          if (!ctx.keys.includes(step.key)) throw forbidden('Sıradaki adım için yetkili değilsiniz.');
          await tx.readingFlowStep.update({
            where: { runId_position: { runId: run.id, position: step.position } },
            data: { readerId: uid, acknowledgedAt: now },
          });
          await tx.readingFlowRun.update({
            where: { id: run.id },
            data:
              run.position === run.steps.length
                ? { status: 'COMPLETED', endedAt: now }
                : { position: { increment: 1 } },
          });
          await record(tx, req, a, 'READING_FLOW_ACKNOWLEDGED', {
            runId: run.id,
            versionId: input.versionId,
            position: step.position,
            target: step.key,
          });
        }
        return { ok: true };
      });
    });
}
