import type { FastifyInstance } from "fastify";
import type { InternalAuditPlan } from "@prisma/client";
import { z } from "zod";
import { AppError, conflict, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import { auditOptions, auditPerson, auditQuestions, canAddPlannedFinding, requireAuditPlanner } from "../services/audit-plans.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { qualitySpace, requireCandidate, requireQualityWriter, versionAccess } from "../services/quality.js";

const path = "/api/quality/audit-plans";
const read = { preHandler: [requireAuth] };
const params = z.object({ id: z.uuid() });
const positiveNumber = z.coerce.number().int().positive().max(2147483647);
const calendar = z.object({
  spaceId: z.uuid(), year: z.coerce.number().int().min(1).max(9999),
  afterDate: z.iso.date().optional(), afterNumber: positiveNumber.optional(),
}).refine(q => Boolean(q.afterDate) === Boolean(q.afterNumber));
const create = z.object({
  id: z.uuid(), spaceId: z.uuid(), title: z.string().trim().min(1).max(200), scope: z.string().trim().min(1).max(2000),
  scheduledOn: z.iso.date().refine(value => !value.startsWith("0000")), auditorId: z.uuid(), checklistVersionId: z.uuid(),
}).strict();
const pageSize = 25;
const checklistName = { select: { id: true, title: true } } as const;
const planSummary = { id: true, number: true, spaceId: true, title: true, scheduledOn: true, auditor: { select: auditPerson },
  checklistVersion: { select: { sequence: true, checklist: checklistName } }, _count: { select: { findings: true } } } as const;

function existingPlan(prior: InternalAuditPlan, input: z.infer<typeof create>, actor: string) {
  if (prior.spaceId !== input.spaceId || prior.createdById !== actor || prior.auditorId !== input.auditorId ||
    prior.checklistVersionId !== input.checklistVersionId || prior.title !== input.title || prior.scope !== input.scope ||
    prior.scheduledOn.toISOString().slice(0, 10) !== input.scheduledOn) {
    throw conflict("AUDIT_PLAN_CONFLICT", "Bu kimlikle başka bir denetim kaydedilmiş.");
  }
  return { id: prior.id, created: false };
}

export async function auditPlanRoutes(app: FastifyInstance) {
  app.get(path + "/options", read, async request => {
    const { spaceId } = z.object({ spaceId: z.uuid() }).parse(request.query);
    return auditOptions(prisma, spaceId, request.auth!.userId);
  });

  app.get(path, read, async request => {
    const { spaceId, year, afterDate, afterNumber } = calendar.parse(request.query);
    await qualitySpace(prisma, spaceId, request.auth!.userId);
    const y = String(year).padStart(4, "0");
    const rows = await prisma.internalAuditPlan.findMany({
      where: { spaceId, scheduledOn: { gte: new Date(y + "-01-01"), lte: new Date(y + "-12-31") },
        ...(afterDate && afterNumber ? { OR: [{ scheduledOn: { gt: new Date(afterDate) } }, { scheduledOn: new Date(afterDate), number: { gt: afterNumber } }] } : {}) },
      orderBy: [{ scheduledOn: "asc" }, { number: "asc" }], take: pageSize + 1, select: planSummary,
    });
    const items = rows.slice(0, pageSize);
    const last = items.at(-1);
    return { items, next: rows.length > pageSize && last ? { date: last.scheduledOn.toISOString().slice(0, 10), number: last.number } : null };
  });

  app.post(path, { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const input = create.parse(request.body);
    const actor = request.auth!.userId;
    const result = await prisma.$transaction(async tx => {
      await requireAuditPlanner(tx, input.spaceId, actor);
      const prior = await tx.internalAuditPlan.findUnique({ where: { id: input.id } });
      if (prior) return existingPlan(prior, input, actor);
      await requireCandidate(tx, input.spaceId, input.auditorId);
      await requireQualityWriter(tx, input.spaceId, input.auditorId);
      const [list] = await tx.$queryRaw<{ id: string }[]>`SELECT c.id FROM "AuditChecklist" c
        JOIN "AuditChecklistVersion" v ON v."checklistId" = c.id
        WHERE v.id = ${input.checklistVersionId}::uuid AND c."spaceId" = ${input.spaceId}::uuid FOR SHARE OF c`;
      if (!list) throw notFound("Bu alanda yayımlanmış soru listesi bulunamadı.");
      const latest = await tx.auditChecklistVersion.findFirstOrThrow({ where: { checklistId: list.id }, orderBy: { sequence: "desc" }, select: { id: true } });
      if (latest.id !== input.checklistVersionId) {
        // A successful retry still refers to its original revision even if publication raced it.
        const retry = await tx.internalAuditPlan.findUnique({ where: { id: input.id } });
        if (retry) return existingPlan(retry, input, actor);
        throw conflict("AUDIT_CHECKLIST_CHANGED", "Soru listesi güncellendi. Yeni denetim için son yayımlanan sürümü seçin.");
      }
      const insert = await tx.internalAuditPlan.createMany({ data: [{ ...input, scheduledOn: new Date(input.scheduledOn), createdById: actor }], skipDuplicates: true });
      if (!insert.count) return existingPlan(await tx.internalAuditPlan.findUniqueOrThrow({ where: { id: input.id } }), input, actor);
      await createActivityAudit(auditEntry(request, { action: "INTERNAL_AUDIT_PLANNED", objectType: "internal_audit_plan",
        objectId: input.id, spaceId: input.spaceId, metadata: { checklistVersionId: input.checklistVersionId, auditorId: input.auditorId, scheduledOn: input.scheduledOn } }), tx);
      return { id: input.id, created: true };
    });
    return reply.code(result.created ? 201 : 200).send(result);
  });

  app.get(path + "/:id", read, async request => {
    const { id } = params.parse(request.params);
    const { before } = z.object({ before: positiveNumber.optional() }).parse(request.query);
    const actor = request.auth!.userId;
    const plan = await prisma.internalAuditPlan.findUnique({ where: { id }, select: {
      ...planSummary, scope: true, auditorId: true, createdBy: { select: auditPerson },
      checklistVersion: { select: { id: true, sequence: true, checklist: checklistName, questions: auditQuestions } },
    } });
    if (!plan) throw notFound("İç denetim planı bulunamadı.");
    const { space, permissions } = await qualitySpace(prisma, plan.spaceId, actor);
    const rows = await prisma.internalAuditFinding.findMany({ where: { planId: id, ...(before ? { number: { lt: before } } : {}) },
      take: pageSize + 1, orderBy: { number: "desc" }, select: {
        id: true, number: true, title: true, questionPosition: true, dueAt: true, assignee: { select: auditPerson },
        qualityCase: { select: { id: true, number: true, status: true, versionId: true,
          events: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { kind: true } } } },
      } });
    const findings = await Promise.all(rows.slice(0, pageSize).map(async row => {
      const linked = row.qualityCase;
      if (!linked) return row;
      if (linked.versionId) {
        try { await versionAccess(prisma, linked.versionId, plan.spaceId, actor); }
        catch (error) {
          if (error instanceof AppError && [403, 404].includes(error.statusCode)) return { ...row, qualityCase: null };
          throw error;
        }
      }
      return { ...row, qualityCase: { id: linked.id, number: linked.number, status: linked.status, lastEvent: linked.events[0]?.kind } };
    }));
    return { ...plan, spaceName: space.name, canAddFinding: !space.closedAt && canAddPlannedFinding(permissions, actor, plan.auditorId),
      findings, nextBefore: rows.length > pageSize ? findings[pageSize - 1].number : null };
  });
}
