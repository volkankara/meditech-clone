import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { prisma } from '../lib/prisma.js';
import { AppError, conflict, forbidden, notFound } from '../lib/errors.js';
import { requireAuth, requireCsrf } from '../services/auth.js';
import { loadDocumentAccess, type DocumentAccess } from '../access/guard.js';
import { assigneeCandidates } from '../access/assignees.js';
import { confidentialityRank } from '../access/catalog.js';
import { auditEntry, createActivityAudit } from '../services/audit.js';
import { portalReadingDirectory } from '../services/reading-directory.js';
import { flowDependencies, readyFlowSteps } from '../services/flow-steps.js';

const params = z.object({ id: z.uuid() }),
  ver = z.object({ versionId: z.uuid() }).strict(),
  positive = z.number().int().positive();
const mode = z.enum(['ACK', 'VIEW', 'EDIT']);
const recipientsInput = z.array(z.object({ id: z.uuid(), mode }).strict()).min(1).max(64)
  .refine((people) => new Set(people.map((p) => p.id)).size === people.length, 'Aynı kişi iki kez seçilemez.');
const create = z.union([
  ver.extend({ template: positive, version: positive }).strict(),
  ver.extend({ recipients: recipientsInput }).strict(),
]);
type Assignment = { id: number | null; version: number | null; name: string;
  steps: { key: string; label: string; users: string[]; mode: z.infer<typeof mode>; predecessors?: number[] }[] };
const target = ver.extend({ runId: z.uuid(), position: positive.max(64) }).strict();
const fields = {
  steps: { orderBy: { position: 'asc' as const }, include: {
    reader: { select: { displayName: true } }, incoming: { select: { fromPosition: true } },
  } },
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
    const where = {
      tenantId: identity.erpTenantId,
      ...(current ? { versionId } : { OR: [{ versionId }, { revisions: { some: { versionId } } }] }),
    };
    const run = await prisma.readingFlowRun.findFirst({
      where: { ...where, status: { in: ['ACTIVE', 'COMPLETED'] } },
      orderBy: { assignedAt: 'desc' },
      include: fields,
    });
    const past = await prisma.readingFlowRun.findMany({
      where: { ...where, status: { in: ['CANCELLED', 'REJECTED'] } },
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
    const ready = run?.status === 'ACTIVE' ? readyFlowSteps(run.steps) : [];
    const mine = data && editable ? ready.filter((s) => data.keys.includes(s.key)) : [];
    return {
      run,
      past,
      current,
      editable,
      canAssign: !!data && manager && !run,
      directModes: a.permissions.includes('document.manage_access')
        ? (a.actions.includes('edit') ? ['ACK','VIEW','EDIT'] : ['ACK','VIEW']) : ['ACK'],
      canCancel: !!data && manager && run?.status === 'ACTIVE',
      readyPositions: ready.map((s) => s.position),
      myPositions: mine.map((s) => s.position),
      canAck: mine.some((s) => s.mode === 'ACK'),
      canDecide: mine.some((s) => s.mode !== 'ACK'),
      templates: (data?.templates ?? []).filter(
        (t) => !t.grantsAccess || a.permissions.includes('document.manage_access'),
      ),
      warning,
    };
  });
  app.get(path + '/people', { preHandler: [requireAuth] }, async (req) => {
    const { id } = params.parse(req.params);
    const { q } = z.object({ q: z.string().trim().max(120).default('') }).strict().parse(req.query);
    const uid = req.auth!.userId;
    const access = await loadDocumentAccess(id, uid, undefined, req);
    if (!writable(access) || !assigns(access)) throw forbidden('Bu belge için atama yetkisi gerekiyor.');
    const people = await portalReadingDirectory(config, uid, 'people', { search: q });
    const matches = people.people ?? [];
    const disabled = new Set((await prisma.user.findMany({
      where: { erpTenantId: people.tenant, erpUserId: { in: matches.map((p) => p.id) }, status: 'DISABLED' },
      select: { erpUserId: true },
    })).map((u) => u.erpUserId));
    return { people: matches.filter((p) => !disabled.has(p.id)), more: people.more ?? false };
  });
  app.post(path + '/assign', mutate, async (req, reply) => {
    const { id } = params.parse(req.params),
      input = create.parse(req.body),
      uid = req.auth!.userId;
    const initial = await loadDocumentAccess(id, uid, undefined, req);
    if (!assigns(initial)) throw forbidden('Bu belge için atama yetkisi gerekiyor.');
    let tpl: Assignment;
    let tenant: string;
    if ('recipients' in input) {
      const ctx = await portalReadingDirectory(config, uid, 'people', { ids: input.recipients.map((p) => p.id) });
      tenant = ctx.tenant;
      const people = new Map(ctx.people?.map((p) => [p.id, p]));
      tpl = { id: null, version: null, name: 'Kişilere doğrudan atama', steps: input.recipients.map((p) => {
        const person = people.get(p.id);
        if (!person) throw new AppError(422, 'READING_NO_RECIPIENT', 'Seçilen kişilerden biri bu kurumun etkin üyesi değil.');
        return { key: 'person:' + p.id, label: person.name, mode: p.mode, users: [p.id], predecessors: [] };
      }) };
    } else {
      const ctx = await portalReadingDirectory(config, uid, 'template', { template: input.template, version: input.version });
      tenant = ctx.tenant;
      if (!ctx.template || ctx.template.id !== input.template || ctx.template.version !== input.version)
        throw conflict('READING_TEMPLATE_CHANGED', 'Şablon güncel değil.');
      tpl = ctx.template;
    }
    const edges = flowDependencies(tpl.steps);
    const grantsAccess = tpl.steps.some((s) => s.mode !== 'ACK');
    const result = await locked(id, input.versionId, req, async (tx, a) => {
      if (!assigns(a)) throw forbidden('Bu belge için atama yetkisi gerekiyor.');
      if (grantsAccess && !a.permissions.includes('document.manage_access'))
        throw forbidden('Geçici belge erişimi veren şablonlar için erişim yönetimi yetkisi gerekiyor.');
      if (tpl.steps.some((s) => s.mode === 'EDIT') && !a.actions.includes('edit'))
        throw conflict(
          'FLOW_EDIT_UNAVAILABLE',
          'Belge düzenlemeye açık olmalıdır. Yayımlanmış kontrollü belgede önce revizyon başlatın.',
        );
      if (
        await tx.readingFlowRun.findFirst({
          where: { versionId: input.versionId, status: { in: ['ACTIVE', 'COMPLETED'] } },
        })
      )
        throw conflict('READING_ALREADY_ASSIGNED', 'Bu sürüme zaten bir akış atanmış.');
      const recipients = [...new Set(tpl.steps.flatMap((s) => s.users))];
      const users = await tx.user.findMany({
        where: { erpTenantId: tenant, erpUserId: { in: recipients } },
        select: { id: true, erpUserId: true, status: true },
      });
      const inactive = new Set(users.filter((u) => u.status !== 'ACTIVE').map((u) => u.erpUserId));
      const candidates = tpl.steps.some((s) => s.mode === 'ACK') ? await assigneeCandidates(
        a,
        null,
        true,
        tx,
        users.filter((u) => u.status === 'ACTIVE').map((u) => u.id),
      ) : [];
      const visible = new Set(candidates.map((c) => c.id));
      const eligible = new Set(users.filter((u) => visible.has(u.id)).map((u) => u.erpUserId));
      for (const step of tpl.steps)
        if (!step.users.some((user) => step.mode === 'ACK' ? eligible.has(user) : !inactive.has(user)))
          throw new AppError(
            422,
            'READING_NO_RECIPIENT',
            step.label + ' adımı için bu belgeyi görebilen etkin bir kullanıcı bulunamadı.',
          );
      const run = await tx.readingFlowRun.create({
        data: {
          versionId: input.versionId,
          tenantId: tenant,
          templateId: tpl.id,
          templateVersion: tpl.version,
          name: tpl.name,
          status: 'ACTIVE',
          assignedById: uid,
          grantsAccess,
          clearance: confidentialityRank[a.document.confidentiality],
          ...(grantsAccess ? { revisions: { create: { versionId: input.versionId } } } : {}),
          steps: {
            create: tpl.steps.map((s, i) => ({ position: i + 1, key: s.key, label: s.label, mode: s.mode })),
          },
        },
      });
      if (edges.length) await tx.readingFlowEdge.createMany({ data: edges.map((edge) => ({ runId: run.id, ...edge })) });
      await record(tx, req, a, 'READING_FLOW_ASSIGNED', {
        runId: run.id,
        versionId: input.versionId,
        template: tpl.id,
        templateVersion: tpl.version,
        source: tpl.id === null ? 'DIRECT' : 'TEMPLATE',
        recipients: tpl.steps.length,
      });
      return { id: run.id };
    });
    return reply.code(201).send(result);
  });
  for (const action of ['ack', 'approve', 'reject', 'cancel'] as const)
    app.post(path + '/' + action, mutate, async (req) => {
      const { id } = params.parse(req.params),
        uid = req.auth!.userId;
      const input =
        action === 'cancel' || action === 'reject'
          ? target
              .extend({ reason: z.string().trim().min(1).max(500) })
              .strict()
              .parse(req.body)
          : { ...target.parse(req.body), reason: '' };
      await loadDocumentAccess(id, uid, undefined, req);
      return locked(id, input.versionId, req, async (tx, a) => {
        const ctx = await portalReadingDirectory(config, uid, 'member', undefined, tx);
        const run = await tx.readingFlowRun.findFirst({
          where: { id: input.runId, versionId: input.versionId, tenantId: ctx.tenant },
          include: { steps: { orderBy: { position: 'asc' }, include: { incoming: { select: { fromPosition: true } } } } },
        });
        if (!run) throw notFound('Atanmış akış bulunamadı.');
        const step = run.steps[input.position - 1];
        const decision =
          action === 'ack'
            ? 'ACK'
            : action === 'approve'
              ? 'APPROVED'
              : action === 'reject'
                ? 'REJECTED'
                : null;
        if (
          decision &&
          step?.readerId === uid &&
          step.acknowledgedAt &&
          step.decision === decision &&
          run.status !== 'CANCELLED'
        )
          return { ok: true };
        if (run.status !== 'ACTIVE' || !step || !readyFlowSteps(run.steps).some((s) => s.position === input.position))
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
          if ((step.mode === 'ACK') !== (action === 'ack'))
            throw conflict('FLOW_DECISION_REQUIRED', 'Bu adım için doğru kararı seçin.');
          const next = readyFlowSteps(run.steps.map((s) => s.position === step.position ? { ...s, decision } : s));
          const finished = action !== 'reject' && next.length === 0;
          await tx.readingFlowStep.update({
            where: { runId_position: { runId: run.id, position: step.position } },
            data: {
              readerId: uid,
              acknowledgedAt: now,
              decision,
              decidedSequence: a.document.currentVersion!.sequence,
            },
          });
          await tx.readingFlowRun.update({
            where: { id: run.id },
            data:
              action === 'reject'
                ? { status: 'REJECTED', endedAt: now, reason: input.reason }
                : finished
                  ? { status: 'COMPLETED', endedAt: now }
                  : { position: next[0]!.position },
          });
          await record(
            tx,
            req,
            a,
            action === 'approve'
              ? 'DOCUMENT_FLOW_APPROVED'
              : action === 'reject'
                ? 'DOCUMENT_FLOW_REJECTED'
                : 'READING_FLOW_ACKNOWLEDGED',
            {
              runId: run.id,
              versionId: input.versionId,
              position: step.position,
              target: step.key,
              ...(action === 'reject' ? { reason: input.reason } : {}),
            },
          );
          return { ok: true, completed: finished, readyPositions: action === 'reject' ? [] : next.map((s) => s.position) };
        }
        return { ok: true };
      });
    });
}
