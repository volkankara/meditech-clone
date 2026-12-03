// Departmanlar arası yönlendirme: uzman/müdür belgeyi gerekçesiyle başka bir departmanın ortak alanına taşır. Dosyalar
// hedef alanın Nextcloud klasörüne taşınır, kota kullanımı kaynaktan düşülüp hedefe eklenir; belge hedef departmanda
// taslak olarak yeniden başlar (atanan kişi, iş akışı ve adım sıfırlanır). Karar kaydı ve iki denetim izi satırı
// (kaynak ve hedef alan) gerekçeyle yazılır. Yetki (document.transfer + durum kuralı) guard katmanında denetlenir.
import type { FastifyRequest } from "fastify";
import type { DocumentAccess } from "../access/guard.js";
import { describeGrant } from "../access/subject.js";
import type { DocumentStorage } from "../dms/storage.js";
import { AppError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { createActivityAudit, auditEntry } from "./audit.js";
import { physicalDocumentBytes, requireMountPoint, transferSpaceUsage } from "./documents.js";
import { assertMoveStorageManifest, assertStorageOperationLease, beginStorageOperation, completeStorageOperation, markStorageWritten, requestStorageRecovery } from "./storage-operations.js";

export type TransferTarget = { id: string; name: string; department: string | null; unit: string | null };
export type TransferInput = { revision: number; targetSpaceId: string; reason: string };

/** Yönlendirilebilecek hedefler: birime bağlı, etkin ve kapalı olmayan ortak alanlar; belgenin kendi alanı hariç. */
export async function transferTargets(access: DocumentAccess): Promise<TransferTarget[]> {
  const spaces = await prisma.sharedSpace.findMany({
    where: { kind: "SHARED", unitId: { not: null }, deletedAt: null, closedAt: null, provisioningStatus: "ACTIVE", id: { not: access.space.id } },
    select: { id: true, name: true, department: true, unit: { select: { name: true } } },
  });
  return spaces
    .map((space) => ({ id: space.id, name: space.name, department: space.department, unit: space.unit?.name ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name, "tr"));
}

export async function transferDocument(storage: DocumentStorage, request: FastifyRequest, access: DocumentAccess, input: TransferInput): Promise<{ status: "DRAFT"; spaceId: string; spaceName: string }> {
  const { document, space, subject } = access;
  const reason = input.reason.trim();
  if (!reason) throw new AppError(400, "REASON_REQUIRED", "Departmana yönlendirme için gerekçe zorunludur.");
  if (input.revision !== document.revision) throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyin.");
  if (input.targetSpaceId === space.id) throw new AppError(400, "TRANSFER_TARGET_INVALID", "Belge zaten bu departmanın alanında.");
  const target = await prisma.sharedSpace.findFirst({ where: { id: input.targetSpaceId, kind: "SHARED", unitId: { not: null }, deletedAt: null, provisioningStatus: "ACTIVE" } });
  if (!target) throw new AppError(404, "TRANSFER_TARGET_NOT_FOUND", "Hedef departman alanı bulunamadı.");
  if (target.closedAt) throw new AppError(409, "SPACE_CLOSED", "Hedef departman alanı kapalı; belge yönlendirilemez.");
  const duplicate = await prisma.document.findFirst({ where: { spaceId: target.id, number: document.number, id: { not: document.id } }, select: { id: true } });
  if (duplicate) throw new AppError(409, "TRANSFER_NUMBER_CONFLICT", "Hedef departman alanında bu belge numarası kullanılıyor.");
  const totalBytes = await physicalDocumentBytes(document.id);
  if (target.usedBytes + totalBytes > target.quotaBytes) throw new AppError(422, "SPACE_QUOTA_EXCEEDED", "Hedef departman alanının kullanılabilir alanı yetersiz.");

  const sourceMount = requireMountPoint(space);
  const targetMount = requireMountPoint(target);
  const actorRole = describeGrant(access.grant);
  const onBehalfOfUserId = access.grant?.onBehalfOf?.userId ?? null;
  const previousStatus = document.status;
  const nextStatus = "DRAFT" as const;
  const metadata = { fromSpaceId: space.id, fromSpaceName: space.name, toSpaceId: target.id, toSpaceName: target.name, reason, previousStatus, nextStatus };
  const auditFields = { objectId: document.id, objectName: document.title, userId: subject.userId, metadata, actorRole, documentVersion: document.currentVersion?.sequence ?? null, previousStatus, nextStatus, reason, onBehalfOfUserId };

  const operation = await beginStorageOperation({ kind: "MOVE", documentId: document.id, actorId: subject.userId, sourceSpaceId: space.id, targetSpaceId: target.id, sourceMount, targetMount, bytes: totalBytes, expectedRevision: input.revision });
  try {
    await assertMoveStorageManifest(storage, operation);
    await storage.moveDocumentFolder(sourceMount, document.id, targetMount);
    await markStorageWritten(operation);
    await prisma.$transaction(async (tx) => {
      await assertStorageOperationLease(tx, operation);
      const updated = await tx.document.updateMany({
        where: { id: document.id, revision: input.revision },
        data: { spaceId: target.id, status: nextStatus, assigneeId: null, workflowId: null, workflowStep: 0, revision: { increment: 1 } },
      });
      if (!updated.count) throw new AppError(409, "DOCUMENT_CHANGED", "Belge başka bir işlemle değişti.");
      if (document.currentVersionId) {
        await tx.documentDecision.create({
          data: { documentId: document.id, versionId: document.currentVersionId, action: "TRANSFER", reason, actorId: subject.userId, onBehalfOfUserId, fromStatus: previousStatus, toStatus: nextStatus },
        });
      }
      await completeStorageOperation(tx, operation);
      await transferSpaceUsage(tx, space.id, target.id, totalBytes);
      await tx.intakeRecord.updateMany({ where: { documentId: document.id }, data: { targetSpaceId: target.id } });
      await createActivityAudit(auditEntry(request, { action: "DOCUMENT_TRANSFERRED", spaceId: space.id, ...auditFields, metadata: { ...metadata, storageOperationId: operation.id } }), tx);
      await createActivityAudit(auditEntry(request, { action: "DOCUMENT_TRANSFER_RECEIVED", spaceId: target.id, ...auditFields, metadata: { ...metadata, storageOperationId: operation.id } }), tx);
    });
  } catch (error) {
    await requestStorageRecovery(operation, error).catch((recoveryError) => request.log.error({ err: recoveryError, operationId: operation.id }, "transfer recovery intent remains pending after journal update failure"));
    throw error;
  }
  return { status: nextStatus, spaceId: target.id, spaceName: target.name };
}
