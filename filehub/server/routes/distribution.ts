import { Prisma } from "@prisma/client";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { loadDocumentAccess, type DocumentAccess } from "../access/guard.js";
import { documentAccessFrom, documentPermissionSql, documentVisibilitySql } from "../access/sql.js";
import { loadSubject } from "../access/subject.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { taskCandidates } from "../services/document-tasks.js";
import { audience, issueReadReceipts, nextReview, releaseActive } from "../services/distribution.js";

const params = z.object({ id: z.uuid() });
const version = z.object({ versionId: z.uuid() }).strict();
const config = z.object({
  revision: z.number().int().positive(), userIds: z.array(z.uuid()).max(500), unitIds: z.array(z.uuid()).max(100),
  reviewDays: z.number().int().min(1).max(3650).nullable(),
  readDays: z.number().int().min(1).max(3650).nullable().optional(),
}).strict();
const mutate = { preHandler: [requireAuth, requireCsrf] };
const read = { preHandler: [requireAuth] };
const who = { id: true, displayName: true, username: true };
const seq = { id: true, sequence: true };

function manager(access: DocumentAccess) {
  if (!access.permissions.includes("document.assign")) throw forbidden("Dağıtım için belge atama yetkisi gerekiyor.");
}
function currentRelease(access: DocumentAccess, id: string) {
  if (access.document.releasedVersionId !== id) throw new AppError(409, "RELEASE_CHANGED", "Yayımlanan sürüm değişti. Güncel dağıtımı açın.");
}
async function change<T>(request: FastifyRequest, fn: (tx: Prisma.TransactionClient, access: DocumentAccess, actor: string) => Promise<T>, allowRetired = false) {
  const { id } = params.parse(request.params);
  const actor = request.auth!.userId;
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Document" WHERE id = ${id}::uuid FOR UPDATE`;
    const access = await loadDocumentAccess(id, actor, undefined, request, tx);
    if (access.space.closedAt || (!allowRetired && !releaseActive(access))) throw new AppError(409, "RELEASE_INACTIVE", "Bu belge dağıtıma kapalı.");
    return fn(tx, access, actor);
  });
}

export async function distributionRoutes(app: FastifyInstance) {
  const path = "/api/dms/documents/:id/distribution";
  app.get(path, read, async request => {
    const { id } = params.parse(request.params);
    const actor = request.auth!.userId;
    const access = await loadDocumentAccess(id, actor, undefined, request);
    const manages = access.permissions.includes("document.assign");
    const where = { version: { documentId: id } };
    const [plan, receipts, copies, reviews, candidates] = await Promise.all([
      manages ? prisma.documentDistribution.findUnique({ where: { documentId: id } }) : null,
      prisma.releaseReadReceipt.findMany({ where: { ...where, ...(manages ? {} : { userId: actor }) },
        include: { user: { select: who }, version: { select: seq } }, orderBy: [{ version: { sequence: "desc" } }, { user: { displayName: "asc" } }] }),
      manages ? prisma.releasePaperCopy.findMany({ where, include: { version: { select: seq } }, orderBy: { issuedAt: "desc" } }) : [],
      manages ? prisma.releaseReview.findMany({ where, include: { version: { select: seq }, reviewer: { select: who } }, orderBy: { createdAt: "desc" } }) : [],
      manages && releaseActive(access) ? taskCandidates(access, null) : { users: [], groups: [] },
    ]);
    return { actor, manages, active: releaseActive(access), canReturnCopy: manages && !access.space.closedAt, plan, receipts, copies, reviews, candidates };
  });

  app.post(path, mutate, async request => {
    const input = config.parse(request.body);
    return change(request, async (tx, access) => {
      manager(access);
      const { id, revision, releasedVersionId } = access.document;
      if (input.revision !== revision) throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyin.");
      const candidates = await taskCandidates(access, null, tx);
      if (input.userIds.some(key => !candidates.users.some(u => u.id === key)) ||
          input.unitIds.some(key => !candidates.groups.some(g => g.id === key))) throw forbidden("Seçilen alıcıların güncel belge erişimi gerekiyor.");
      const prior = await tx.documentDistribution.findUnique({ where: { documentId: id } });
      const readDays = input.readDays === undefined ? prior?.readDays ?? null : input.readDays;
      const values = { userIds: [...new Set(input.userIds)], unitIds: [...new Set(input.unitIds)], reviewDays: input.reviewDays, readDays };
      const nextReviewAt = prior?.reviewDays === input.reviewDays ? prior.nextReviewAt : releasedVersionId ? nextReview(input.reviewDays) : null;
      await tx.documentDistribution.upsert({ where: { documentId: id }, create: { documentId: id, ...values, nextReviewAt }, update: { ...values, nextReviewAt } });
      if (releasedVersionId) {
        const recipients = audience(values, candidates);
        const pending = { versionId: releasedVersionId, acknowledgedAt: null };
        await tx.releaseReadReceipt.updateMany({ where: { ...pending, withdrawnAt: null, userId: { notIn: recipients } }, data: { withdrawnAt: new Date() } });
        await issueReadReceipts(tx, id, releasedVersionId, recipients, readDays);
      }
      await tx.document.update({ where: { id }, data: { revision: { increment: 1 } } });
      await createActivityAudit(auditEntry(request, { action: "DISTRIBUTION_CONFIGURED", objectId: id, spaceId: access.space.id, metadata: values }), tx);
      return { ok: true };
    });
  });

  app.post(path + "/deadline", mutate, async request => {
    const input = version.extend({ userId: z.uuid(), dueOn: z.iso.date().nullable(), previousDueOn: z.iso.date().nullable() }).parse(request.body);
    return change(request, async (tx, access) => {
      manager(access);
      currentRelease(access, input.versionId);
      const updated = await tx.releaseReadReceipt.updateMany({
        where: { versionId: input.versionId, userId: input.userId, withdrawnAt: null, acknowledgedAt: null, dueOn: input.previousDueOn ? new Date(input.previousDueOn) : null },
        data: { dueOn: input.dueOn ? new Date(input.dueOn) : null },
      });
      if (!updated.count) throw new AppError(409, "RECEIPT_CHANGED", "Atama veya son tarih değişti. Kaydı yenileyin.");
      await createActivityAudit(auditEntry(request, { action: "READ_DEADLINE_UPDATED", objectId: access.document.id, spaceId: access.space.id, metadata: input }), tx);
      return { ok: true };
    });
  });

  app.post(path + "/acknowledge", mutate, async request => {
    const { versionId } = version.parse(request.body);
    return change(request, async (tx, access, userId) => {
      currentRelease(access, versionId);
      const where = { versionId_userId: { versionId, userId } };
      const receipt = await tx.releaseReadReceipt.findUnique({ where });
      if (!receipt || receipt.withdrawnAt) throw forbidden("Bu sürüm size dağıtılmadı.");
      if (receipt.acknowledgedAt) return { acknowledgedAt: receipt.acknowledgedAt };
      const acknowledgedAt = new Date();
      await tx.releaseReadReceipt.update({ where, data: { acknowledgedAt } });
      await createActivityAudit(auditEntry(request, { action: "RELEASE_ACKNOWLEDGED", objectId: access.document.id, spaceId: access.space.id, metadata: { versionId } }), tx);
      return { acknowledgedAt };
    });
  });
  app.post(path + "/review", mutate, async request => {
    const input = version.extend({ note: z.string().trim().min(1).max(1000) }).parse(request.body);
    return change(request, async (tx, access, reviewerId) => {
      manager(access);
      currentRelease(access, input.versionId);
      const plan = await tx.documentDistribution.findUnique({ where: { documentId: access.document.id } });
      if (!plan?.reviewDays) throw new AppError(409, "NO_REVIEW_PLAN", "Önce gözden geçirme periyodunu tanımlayın.");
      await tx.releaseReview.create({ data: { ...input, reviewerId } });
      await tx.documentDistribution.update({ where: { documentId: plan.documentId }, data: { nextReviewAt: nextReview(plan.reviewDays) } });
      return { ok: true };
    });
  });
  app.post(path + "/copies", mutate, async request => {
    const input = version.extend({ label: z.string().trim().min(1).max(100), location: z.string().trim().min(1).max(180) }).parse(request.body);
    return change(request, async (tx, access, issuedById) => {
      manager(access);
      currentRelease(access, input.versionId);
      const result = await tx.releasePaperCopy.createMany({ data: [{ ...input, issuedById }], skipDuplicates: true });
      if (!result.count) throw new AppError(409, "COPY_EXISTS", "Bu sürümde aynı kopya numarası kayıtlı.");
      return { ok: true };
    });
  });
  app.post(path + "/return-copy", mutate, async request => {
    const { copyId } = z.object({ copyId: z.uuid() }).strict().parse(request.body);
    return change(request, async (tx, access, returnedById) => {
      manager(access);
      const result = await tx.releasePaperCopy.updateMany({ where: { id: copyId, returnedAt: null, version: { documentId: access.document.id } }, data: { returnedById, returnedAt: new Date() } });
      if (!result.count) throw notFound("Açık kontrollü kopya bulunamadı.");
      return { ok: true };
    }, true);
  });

  app.get("/api/quality/readings", read, async request => {
    const actor = request.auth!.userId;
    const subject = await loadSubject(actor);
    const manages = documentPermissionSql(subject, "document.assign", new Date());
    return prisma.$queryRaw(Prisma.sql`SELECT d.id, COALESCE(NULLIF(v.metadata->>'title',''),d.title) AS title, v.sequence,
      COUNT(r."userId")::int AS pending, COALESCE(bool_or(r."userId" = ${actor}::uuid), false) AS mine,
      CASE WHEN ${manages} THEN p."nextReviewAt" END AS "nextReviewAt"
      FROM ${documentAccessFrom(actor)} JOIN "DocumentVersion" v ON v.id = d."releasedVersionId"
      JOIN "DocumentDistribution" p ON p."documentId" = d.id
      LEFT JOIN "ReleaseReadReceipt" r ON r."versionId" = v.id AND r."acknowledgedAt" IS NULL AND r."withdrawnAt" IS NULL AND (${manages} OR r."userId" = ${actor}::uuid)
      WHERE ${documentVisibilitySql(subject)} AND s."closedAt" IS NULL AND d.status NOT IN ('ARCHIVED','CANCELLED')
      GROUP BY d.id, s.id, m.id, v.id, p."nextReviewAt"
      HAVING COUNT(r."userId") > 0 OR (${manages} AND p."nextReviewAt" IS NOT NULL)
      ORDER BY mine DESC, "nextReviewAt", title, d.id`);
  });
}

