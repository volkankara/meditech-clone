import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { Permission, hasPermission } from "../lib/permissions.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import { caseAccess, caseCandidates, caseDetail, caseList, qualitySpace, recordCaseOpening, releasedChoices, requireCandidate, requireQualityWriter, versionAccess } from "../services/quality.js";

import type { AppConfig } from "../config.js";
import { enqueueQualityDeadlines, qualityDeadlines } from "../services/quality-deadlines.js";
import { qualityIndicators } from "../services/quality-indicators.js";

const read = { preHandler: [requireAuth] };
const write = { preHandler: [requireAuth, requireCsrf] };
const params = z.object({ id: z.uuid() });
const memo = (max: number) => z.string().trim().min(1).max(max);
const create = z.object({ id: z.uuid(), spaceId: z.uuid(), versionId: z.uuid().nullable(), title: memo(200), description: memo(4000),
  source: z.enum(["Saha", "İç denetim", "Müşteri şikâyeti", "Tedarikçi", "Diğer"]), ownerId: z.uuid(), dueAt: z.iso.date() }).strict();
const rev = z.number().int().positive();
const transition = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("plan"), revision: rev, rootCause: memo(4000), description: memo(2000),
    actionType: z.enum(["CORRECTIVE", "PREVENTIVE"]).default("CORRECTIVE"), assigneeId: z.uuid(), dueAt: z.iso.date() }).strict(),
  z.object({ kind: z.literal("complete"), revision: rev, actionId: z.uuid(), result: memo(3000), evidence: z.string().trim().max(2000), evidenceVersionId: z.uuid().nullable() }).strict(),
  z.object({ kind: z.literal("submit"), revision: rev }).strict(),
  z.object({ kind: z.literal("close"), revision: rev, note: memo(2000) }).strict(),
  z.object({ kind: z.literal("return"), revision: rev, note: memo(2000), actionId: z.uuid() }).strict(),
]);
const conflict = (message: string) => new AppError(409, "QUALITY_STATE", message);

export async function qualityRoutes(app: FastifyInstance, config: AppConfig) {
  app.get("/api/quality/reminders", read, async request => {
    const actor = request.auth!.userId;
    if (!config.DMS_SERVER_PROCESSING_ENABLED) await enqueueQualityDeadlines(new Date(), actor);
    return qualityDeadlines(actor);
  });
  app.get("/api/quality/indicators", read, request => {
    const { spaceId } = z.object({ spaceId: z.uuid() }).parse(request.query);
    return qualityIndicators(request.auth!.userId, spaceId);
  });
  app.get("/api/quality/options", read, async request => {
    const { spaceId, versionId } = z.object({ spaceId: z.uuid(), versionId: z.uuid().optional() }).parse(request.query);
    const actor = request.auth!.userId;
    const { permissions, space } = await qualitySpace(prisma, spaceId, actor);
    const [users, versions] = await Promise.all([caseCandidates(prisma, spaceId, actor, versionId), releasedChoices(spaceId, actor)]);
    return { users, versions, canCreate: !space.closedAt && hasPermission(permissions, Permission.UPLOAD) };
  });
  app.get("/api/quality/cases", read, async request => {
    const { spaceId } = z.object({ spaceId: z.uuid().optional() }).parse(request.query);
    return caseList(request.auth!.userId, spaceId);
  });
  app.get("/api/quality/cases/:id", read, async request => caseDetail(params.parse(request.params).id, request.auth!.userId));
  app.post("/api/quality/cases", write, async (request, reply) => {
    const input = create.parse(request.body);
    const actor = request.auth!.userId;
    const result = await prisma.$transaction(async tx => {
      await requireQualityWriter(tx, input.spaceId, actor);
      if (input.versionId) await versionAccess(tx, input.versionId, input.spaceId, actor, true);
      await requireCandidate(tx, input.spaceId, input.ownerId, input.versionId);
      const inserted = await tx.qualityCase.createMany({ data: [{ ...input, dueAt: new Date(input.dueAt), reporterId: actor }], skipDuplicates: true });
      if (!inserted.count) {
        const prior = await tx.qualityCase.findUniqueOrThrow({ where: { id: input.id } });
        if (prior.findingId || prior.reporterId !== actor || prior.spaceId !== input.spaceId || prior.versionId !== input.versionId || prior.title !== input.title ||
            prior.description !== input.description || prior.source !== input.source || prior.ownerId !== input.ownerId || prior.dueAt.toISOString().slice(0,10) !== input.dueAt) throw conflict("Kayıt kimliği başka bir işlem için kullanıldı.");
        return { id: input.id, created: false };
      }
      await recordCaseOpening(tx, request, { ...input, reporterId: actor });
      return { id: input.id, created: true };
    });
    reply.code(result.created ? 201 : 200);
    return result;
  });

  app.post("/api/quality/cases/:id/transitions", write, async request => {
    const { id } = params.parse(request.params);
    const input = transition.parse(request.body);
    const actor = request.auth!.userId;
    return prisma.$transaction(async tx => {
      const { record, canPlan, canVerify } = await caseAccess(tx, id, actor, true);
      if (record.revision !== input.revision) throw conflict("Kayıt değişti. Güncel kaydı açıp işlemi tekrarlayın.");
      let status = record.status, note: string, kind: string;
      let actionId: string | null = null;
      switch (input.kind) {
        case "plan": {
          if (!canPlan) throw forbidden("DÖF planlama yetkiniz yok.");
          if (status !== "OPEN" && status !== "IN_PROGRESS") throw conflict("Bu aşamada aksiyon planlanamaz.");
          await requireCandidate(tx, record.spaceId, input.assigneeId, record.versionId);
          const action = await tx.qualityAction.create({ data: { caseId: id, actionType: input.actionType,
            assigneeId: input.assigneeId, description: input.description, dueAt: new Date(input.dueAt) } });
          actionId = action.id;
          kind = "Aksiyon planlandı"; note = input.rootCause; status = "IN_PROGRESS";
          break;
        }
        case "complete": {
          const action = record.actions.find(item => item.id === input.actionId);
          if (!action) throw notFound();
          if (action.assigneeId !== actor) throw forbidden("Aksiyonu yalnız sorumlusu tamamlayabilir.");
          if (status !== "IN_PROGRESS" || action.completedAt) throw conflict("Aksiyon tamamlamaya açık değil.");
          if (!input.evidence && !input.evidenceVersionId) throw new AppError(400, "EVIDENCE_REQUIRED", "Kanıt açıklaması girin veya yayımlanmış bir kanıt belgesi seçin.");
          if (input.evidenceVersionId) await versionAccess(tx, input.evidenceVersionId, record.spaceId, actor, true);
          await tx.qualityAction.update({ where: { id: action.id }, data: { result: input.result, evidence: input.evidence, evidenceVersionId: input.evidenceVersionId, completedAt: new Date() } });
          actionId = action.id;
          kind = "Aksiyon tamamlandı"; note = input.result;
          break;
        }
        case "submit":
          if (!canPlan) throw forbidden();
          if (status !== "IN_PROGRESS" || !record.actions.length || record.actions.some(a => !a.completedAt)) throw conflict("Etkinlik kontrolü için tüm aksiyonlar tamamlanmalı.");
          kind = "Etkinlik kontrolüne gönderildi"; note = ""; status = "VERIFY";
          break;
        case "close":
        case "return": {
          if (!canVerify) throw forbidden("Kapanış için uygulamaya katılmamış, onay yetkili bir kullanıcı gerekiyor.");
          if (status !== "VERIFY") throw conflict("Kayıt etkinlik kontrolünde olmalı.");
          if (input.kind === "return") {
            const action = record.actions.find(a => a.id === input.actionId);
            if (!action) throw notFound("İade edilecek aksiyon bulunamadı.");
            await tx.qualityAction.update({ where: { id: action.id }, data: { completedAt: null } });
            actionId = action.id;
          }
          kind = input.kind === "close" ? "Etkinliği doğrulandı ve kapatıldı" : "Aksiyon iadeye alındı";
          note = input.note; status = input.kind === "close" ? "CLOSED" : "IN_PROGRESS";
          break;
        }
      }
      await tx.qualityCase.update({ where: { id }, data: { status, revision: { increment: 1 },
        ...(input.kind === "plan" ? { rootCause: input.rootCause } : {}), ...(status === "CLOSED" ? { closedAt: new Date() } : {}) } });
      await tx.qualityEvent.create({ data: { caseId: id, actionId, actorId: actor, kind, note,
        ...(input.kind === "complete" ? { evidence: input.evidence, evidenceVersionId: input.evidenceVersionId } : {}) } });
      await createActivityAudit(auditEntry(request, { objectType: "quality_case", objectId: id, spaceId: record.spaceId, action: "QUALITY_CASE_UPDATED",
        previousStatus: record.status, nextStatus: status, metadata: { operation: input.kind } }), tx);
      return { id, status };
    });
  });
}

