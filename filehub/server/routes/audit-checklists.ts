import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { conflict, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import { auditPerson, auditQuestions, requireAuditPlanner } from "../services/audit-plans.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { qualitySpace } from "../services/quality.js";

const path = "/api/quality/audit-checklists";
const params = z.object({ id: z.uuid() });
const publish = z.object({
  id: z.uuid(), versionId: z.uuid(), spaceId: z.uuid(), title: z.string().trim().min(1).max(200),
  previousSequence: z.number().int().min(0).max(2147483646),
  questions: z.array(z.string().trim().min(1).max(500)).min(1).max(100),
}).strict();
const changed = () => conflict("AUDIT_CHECKLIST_CONFLICT", "Soru listesi değişti. Güncel sürümü açıp tekrar deneyin.");

export async function auditChecklistRoutes(app: FastifyInstance) {
  app.get(path + "/:id", { preHandler: [requireAuth] }, async request => {
    const { id } = params.parse(request.params);
    const { sequence } = z.object({ sequence: z.coerce.number().int().positive().max(2147483647).optional() }).parse(request.query);
    const list = await prisma.auditChecklist.findUnique({ where: { id }, select: { id: true, title: true, spaceId: true } });
    if (!list) throw notFound();
    await qualitySpace(prisma, list.spaceId, request.auth!.userId);
    const version = await prisma.auditChecklistVersion.findFirst({
      where: { checklistId: id, sequence }, orderBy: { sequence: "desc" },
      select: { id: true, sequence: true, publishedAt: true, publishedBy: { select: auditPerson }, questions: auditQuestions },
    });
    if (!version) throw notFound("Soru listesi sürümü bulunamadı.");
    return { ...list, version };
  });

  app.post(path, { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const input = publish.parse(request.body);
    const actor = request.auth!.userId;
    const result = await prisma.$transaction(async tx => {
      await requireAuditPlanner(tx, input.spaceId, actor);
      if (input.previousSequence === 0) {
        await tx.auditChecklist.createMany({ data: [{ id: input.id, spaceId: input.spaceId, title: input.title }], skipDuplicates: true });
      }
      // A plan taking a shared lock and a publisher taking this lock agree on the current revision.
      const [list] = await tx.$queryRaw<{ title: string }[]>`SELECT title FROM "AuditChecklist"
        WHERE id = ${input.id}::uuid AND "spaceId" = ${input.spaceId}::uuid FOR UPDATE`;
      if (!list || list.title !== input.title) throw changed();
      const existing = await tx.auditChecklistVersion.findUnique({ where: { id: input.versionId }, include: { questions: auditQuestions } });
      const sequence = input.previousSequence + 1;
      if (existing) {
        if (existing.checklistId !== input.id || existing.publishedById !== actor || existing.sequence !== sequence ||
          existing.questions.length !== input.questions.length || existing.questions.some((q, i) => q.text !== input.questions[i])) throw changed();
        return { id: input.id, versionId: existing.id, sequence, created: false };
      }
      const latest = await tx.auditChecklistVersion.findFirst({ where: { checklistId: input.id }, orderBy: { sequence: "desc" }, select: { sequence: true } });
      if ((latest?.sequence ?? 0) !== input.previousSequence) throw changed();
      const inserted = await tx.auditChecklistVersion.createMany({ data: [{
        id: input.versionId, checklistId: input.id, spaceId: input.spaceId, sequence, publishedById: actor, questionCount: input.questions.length,
      }], skipDuplicates: true });
      if (!inserted.count) throw changed();
      await tx.auditChecklistQuestion.createMany({ data: input.questions.map((text, i) => ({ versionId: input.versionId, position: i + 1, text })) });
      await createActivityAudit(auditEntry(request, { action: "AUDIT_CHECKLIST_PUBLISHED", objectType: "audit_checklist",
        objectId: input.id, spaceId: input.spaceId, metadata: { versionId: input.versionId, sequence, questionCount: input.questions.length } }), tx);
      return { id: input.id, versionId: input.versionId, sequence, created: true };
    });
    return reply.code(result.created ? 201 : 200).send(result);
  });
}
