import { Prisma } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { documentAccessFrom, documentPermissionSql, documentVisibilitySql } from "../access/sql.js";
import { loadSubject } from "../access/subject.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { auditEntry, createActivityAudit } from "./audit.js";
import { canAddPlannedFinding } from "./audit-plans.js";
import { requireQualityWriter, versionAccess } from "./quality.js";
import { prisma } from "../lib/prisma.js";

export function requirePhotoMime(mime: string) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) {
    throw new AppError(400, "AUDIT_PHOTO_FORMAT", "Kanıt fotoğrafı için JPEG, PNG veya WebP dosyası seçin.");
  }
}

export async function requireFindingPhotoWriter(db: Prisma.TransactionClient, findingId: string, spaceId: string, actor: string) {
  const permissions = await requireQualityWriter(db, spaceId, actor);
  const finding = await db.internalAuditFinding.findFirst({ where: { id: findingId, spaceId },
    select: { plan: { select: { auditorId: true } } } });
  if (!finding?.plan) throw notFound("Bu alanda plana bağlı bulgu bulunamadı.");
  if (!canAddPlannedFinding(permissions, actor, finding.plan.auditorId)) throw forbidden("Bu bulguya kanıt ekleme yetkiniz yok.");
}

export async function attachFindingPhoto(db: Prisma.TransactionClient, request: FastifyRequest, findingId: string, spaceId: string, versionId: string) {
  const actor = request.auth!.userId;
  await requireFindingPhotoWriter(db, findingId, spaceId, actor);
  const access = await versionAccess(db, versionId, spaceId, actor);
  if (!access.permissions.includes("document.download")) throw forbidden("Kanıt dosyasını görüntüleme yetkiniz gerekiyor.");
  if (versionId !== access.document.currentVersionId && versionId !== access.document.releasedVersionId && !access.permissions.includes("document.view_history")) {
    throw notFound("Kanıt sürümü bulunamadı.");
  }
  const version = await db.documentVersion.findUniqueOrThrow({ where: { id: versionId }, select: { mime: true, malwareScan: true } });
  requirePhotoMime(version.mime);
  if (version.malwareScan !== "CLEAN") throw new AppError(409, "AUDIT_PHOTO_SCAN", "Fotoğrafın dosya taraması tamamlanmalı.");
  const link = await db.auditFindingPhoto.createMany({ data: [{ findingId, versionId, addedById: actor }], skipDuplicates: true });
  if (link.count) await createActivityAudit(auditEntry(request, { action: "AUDIT_FINDING_PHOTO_ADDED", objectType: "audit_finding",
    objectId: findingId, spaceId, metadata: { documentId: access.document.id, versionId } }), db);
}

// Apply the current document permissions before returning even the filename.
export async function visibleFindingPhotos(findingId: string, spaceId: string, actor: string) {
  const subject = await loadSubject(actor);
  const now = new Date();
  return prisma.$queryRaw<{ documentId: string; versionId: string; filename: string; sequence: number }[]>(Prisma.sql`
    SELECT d.id AS "documentId", v.id AS "versionId", v.filename, v.sequence FROM ${documentAccessFrom(actor)}
    JOIN "DocumentVersion" v ON v."documentId" = d.id JOIN "AuditFindingPhoto" p ON p."versionId" = v.id
    WHERE p."findingId" = ${findingId}::uuid AND d."spaceId" = ${spaceId}::uuid AND v."malwareScan" = 'CLEAN'
      AND ${documentVisibilitySql(subject, now)} AND ${documentPermissionSql(subject, "document.download", now)}
      AND (v.id = d."currentVersionId" OR v.id = d."releasedVersionId" OR ${documentPermissionSql(subject, "document.view_history", now)})
    ORDER BY p."createdAt", v.id`);
}
