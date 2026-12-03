import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { findGrant } from "../access/policy.js";
import { subjectForSpace } from "../access/subject.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { Permission, hasPermission } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import { auditPerson, canAddPlannedFinding } from "../services/audit-plans.js";
import { visibleFindingPhotos } from "../services/audit-photos.js";
import { spaceCreateContext } from "../services/documents.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { person, qualitySpace, recordCaseOpening, requireCandidate, requireQualityWriter, versionAccess } from "../services/quality.js";

const path = "/api/quality/findings";
const read = { preHandler: [requireAuth] };
const write = { preHandler: [requireAuth, requireCsrf] };
const params = z.object({ id: z.uuid() });
const findingFields = {
  id: z.uuid(), spaceId: z.uuid(),
  title: z.string().trim().min(1).max(200), description: z.string().trim().min(1).max(4000),
};
const findingInput = z.union([
  z.object({ ...findingFields, auditReference: z.string().trim().min(1).max(120) }).strict(),
  z.object({ ...findingFields, planId: z.uuid(), questionPosition: z.number().int().min(1).max(100),
    assigneeId: z.uuid(), dueAt: z.iso.date() }).strict(),
]);
const caseInput = z.object({ ownerId: z.uuid(), dueAt: z.iso.date() }).strict();
const caseSummary = { id: true, number: true, status: true, versionId: true } as const;
const notFoundMessage = "İç denetim bulgusu bulunamadı.";

export async function auditFindingRoutes(app: FastifyInstance) {
  app.get(path, read, async request => {
    const { spaceId, before } = z.object({
      spaceId: z.uuid(), before: z.coerce.number().int().positive().max(2147483647).optional(),
    }).parse(request.query);
    await qualitySpace(prisma, spaceId, request.auth!.userId);
    const limit = 25;
    const rows = await prisma.internalAuditFinding.findMany({
      where: { spaceId, ...(before ? { number: { lt: before } } : {}) }, orderBy: { number: "desc" }, take: limit + 1,
      select: { id: true, number: true, title: true, auditReference: true },
    });
    const items = rows.slice(0, limit);
    return { items, nextBefore: rows.length > limit ? items[limit - 1].number : null };
  });

  app.post(path, write, async (request, reply) => {
    const input = findingInput.parse(request.body);
    const actor = request.auth!.userId;
    const created = await prisma.$transaction(async tx => {
      const permissions = await requireQualityWriter(tx, input.spaceId, actor);
      let auditReference: string;
      let context: { planId: string; checklistVersionId: string; questionPosition: number; assigneeId: string; dueAt: Date } | undefined;
      if ("planId" in input) {
        const plan = await tx.internalAuditPlan.findFirst({ where: { id: input.planId, spaceId: input.spaceId },
          select: { id: true, number: true, auditorId: true, checklistVersionId: true } });
        if (!plan) throw notFound("Bu alanda denetim planı bulunamadı.");
        if (!canAddPlannedFinding(permissions, actor, plan.auditorId)) throw forbidden("Bu denetimde bulgu kaydetme yetkiniz yok.");
        const question = await tx.auditChecklistQuestion.findUnique({ where: { versionId_position: {
          versionId: plan.checklistVersionId, position: input.questionPosition,
        } }, select: { position: true } });
        if (!question) throw notFound("Bu denetimin soru listesinde böyle bir soru yok.");
        await requireCandidate(tx, input.spaceId, input.assigneeId);
        context = { planId: plan.id, checklistVersionId: plan.checklistVersionId, questionPosition: question.position,
          assigneeId: input.assigneeId, dueAt: new Date(input.dueAt) };
        auditReference = "Denetim-" + plan.number;
      } else {
        auditReference = input.auditReference;
      }
      const result = await tx.internalAuditFinding.createMany({ data: [{ id: input.id, spaceId: input.spaceId, title: input.title,
        description: input.description, reporterId: actor, auditReference, ...context }], skipDuplicates: true });
      if (!result.count) {
        const prior = await tx.internalAuditFinding.findUniqueOrThrow({ where: { id: input.id } });
        if (prior.spaceId !== input.spaceId || prior.reporterId !== actor || prior.auditReference !== auditReference ||
            prior.title !== input.title || prior.description !== input.description || prior.planId !== (context?.planId ?? null) ||
            prior.questionPosition !== (context?.questionPosition ?? null) || prior.assigneeId !== (context?.assigneeId ?? null) ||
            prior.dueAt?.getTime() !== context?.dueAt.getTime()) {
          throw new AppError(409, "FINDING_CONFLICT", "Bu kimlikle başka bir bulgu kaydedilmiş.");
        }
        return false;
      }
      await createActivityAudit(auditEntry(request, {
        objectType: "audit_finding", objectId: input.id, spaceId: input.spaceId, action: "AUDIT_FINDING_CREATED",
        ...(context && { metadata: { planId: context.planId, checklistVersionId: context.checklistVersionId,
          questionPosition: context.questionPosition, assigneeId: context.assigneeId } }),
      }), tx);
      return true;
    });
    return reply.code(created ? 201 : 200).send({ id: input.id, created });
  });

  app.get(path + "/:id", read, async request => {
    const { id } = params.parse(request.params);
    const actor = request.auth!.userId;
    const record = await prisma.internalAuditFinding.findUnique({ where: { id }, include: {
      reporter: { select: person }, qualityCase: { select: caseSummary },
      plan: { select: { id: true, number: true, title: true, auditorId: true, checklistVersion: { select: { sequence: true, checklist: { select: { title: true } } } } } },
      question: { select: { position: true, text: true } }, assignee: { select: auditPerson },
    } });
    if (!record) throw notFound(notFoundMessage);
    const { space, permissions } = await qualitySpace(prisma, record.spaceId, actor);
    const { qualityCase, ...finding } = record;
    // Linked cases inherit the finding's area. Apply document visibility too if a version is present.
    if (qualityCase?.versionId) await versionAccess(prisma, qualityCase.versionId, record.spaceId, actor);
    const photos = finding.plan ? await visibleFindingPhotos(id, space.id, actor) : [];
    let canAddPhoto = false;
    if (finding.plan && !space.closedAt && canAddPlannedFinding(permissions, actor, finding.plan.auditorId)) {
      const subject = await subjectForSpace(actor, space);
      const context = spaceCreateContext(space, subject, actor);
      canAddPhoto = Boolean(findGrant(subject, context, "document.create") && findGrant(subject, context, "document.download"));
    }
    return { ...finding, spaceName: space.name, qualityCase, photos, canAddPhoto,
      canOpenCase: !qualityCase && !space.closedAt && hasPermission(permissions, Permission.UPLOAD) };
  });

  app.post(path + "/:id/case", write, async (request, reply) => {
    const { id } = params.parse(request.params);
    const { ownerId, dueAt } = caseInput.parse(request.body);
    const actor = request.auth!.userId;
    const result = await prisma.$transaction(async tx => {
      // Serialize requests from different tabs or users before checking the one-to-one link.
      await tx.$queryRaw`SELECT id FROM "InternalAuditFinding" WHERE id = ${id}::uuid FOR UPDATE`;
      const finding = await tx.internalAuditFinding.findUnique({ where: { id }, include: { qualityCase: { select: caseSummary } } });
      if (!finding) throw notFound(notFoundMessage);
      await requireQualityWriter(tx, finding.spaceId, actor);
      if (finding.qualityCase) {
        if (finding.qualityCase.versionId) await versionAccess(tx, finding.qualityCase.versionId, finding.spaceId, actor);
        return { id: finding.qualityCase.id, created: false };
      }
      await requireCandidate(tx, finding.spaceId, ownerId);
      const record = await tx.qualityCase.create({ data: {
        findingId: id, spaceId: finding.spaceId, source: "İç denetim", title: finding.title,
        description: finding.description, reporterId: actor, ownerId, dueAt: new Date(dueAt),
      } });
      await recordCaseOpening(tx, request, record, { findingId: id });
      return { id: record.id, created: true };
    });
    return reply.code(result.created ? 201 : 200).send(result);
  });
}
