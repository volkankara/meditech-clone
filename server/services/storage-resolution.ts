import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { DocumentStorage } from "../dms/storage.js";
import { activeStorageOperationStatuses } from "../dms/storage-operations.js";
import { buildStorageCommitSnapshot, storageCommitFingerprint, storageCommitSnapshotSchema, storageReceiptUnproven } from "../dms/storage-commit-receipt.js";
import { AppError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { lockStorageSpaces } from "./storage-operations.js";
import { createActivityAudit } from "./audit.js";

/** Server-side operations only; there is deliberately no browser bypass of private-document ACLs. */
async function assertOperator(tx: Prisma.TransactionClient, actorId: string, reason: string): Promise<void> {
  if (reason.trim().length < 3 || reason.length > 1000) throw new AppError(400, "REASON_REQUIRED", "Kurtarma çözümü için açık bir gerekçe zorunludur.");
  const actor = await tx.user.findUnique({ where: { id: actorId }, select: { role: true, status: true, deletedAt: true } });
  if (actor?.role !== "SYSTEM_ADMIN" || actor.status !== "ACTIVE" || actor.deletedAt) throw new AppError(403, "STORAGE_OPERATOR_REQUIRED", "Bu sunucu operasyonu etkin sistem yöneticisi gerektirir.");
}

/** Retry after a human has corrected/restored locations. The recovery algorithm still fails closed. */
export async function retryStorageReview(operationId: string, actorId: string, reason: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await assertOperator(tx, actorId, reason);
    const rows = await tx.$queryRaw<Array<{ documentId: string; targetSpaceId: string }>>(Prisma.sql`UPDATE "StorageOperation" SET "status" = 'RECOVERING', "leaseToken" = ${randomUUID()}::uuid, "leaseExpiresAt" = timezone('utc', now()) - interval '1 second', "nextAttemptAt" = timezone('utc', now()), "lastErrorCode" = NULL, "updatedAt" = timezone('utc', now()) WHERE "id" = ${operationId}::uuid AND "status" = 'REVIEW_REQUIRED' RETURNING "documentId", "targetSpaceId"`);
    if (!rows.length) throw new AppError(409, "STORAGE_REVIEW_NOT_PENDING", "Bu işlem operatör incelemesi beklemiyor.");
    await createActivityAudit({ userId: actorId, spaceId: rows[0].targetSpaceId, action: "DOCUMENT_STORAGE_RECOVERY_RETRIED", objectType: "document", objectId: rows[0].documentId, reason: reason.trim(), metadata: { operationId } }, tx);
  });
}

/**
 * Repair a restored/lost receipt, NOT a new domain commit. Every referenced object is hashed;
 * coherent SQL audit evidence and actual provider quota counters must already agree. No bytes,
 * document metadata is deleted/rewritten. Quota reconciliation is a separate, explicit option,
 * records before/after evidence and never deletes untracked files.
 */
export async function resolveStorageReceipt(storage: DocumentStorage, nextcloud: NextcloudClient, operationId: string, actorId: string, reason: string, options: { reconcileQuota?: boolean } = {}): Promise<void> {
  await prisma.$transaction((tx) => assertOperator(tx, actorId, reason));
  const operation = await prisma.storageOperation.findUniqueOrThrow({ where: { id: operationId } });
  if (operation.status !== "REVIEW_REQUIRED") throw new AppError(409, "STORAGE_REVIEW_NOT_PENDING", "Bu işlem operatör incelemesi beklemiyor.");
  const document = await prisma.document.findUnique({ where: { id: operation.documentId }, include: { versions: true } });
  if (!document || document.spaceId !== operation.targetSpaceId) throw new AppError(409, "STORAGE_RECEIPT_UNPROVEN", "Belge hedef alanda doğrulanmış bir kayıt olarak bulunamadı.");
  const technical = await prisma.storageCommitReceipt.findUnique({ where: { operationId } });
  let evidenceAuditId: string | null = null;
  if (technical) {
    const parsed = storageCommitSnapshotSchema.safeParse(technical.snapshot);
    const expected = buildStorageCommitSnapshot(operation, document, document.versions);
    if (!parsed.success || storageCommitFingerprint(parsed.data) !== technical.sha256 || storageCommitFingerprint(expected) !== technical.sha256
      || technical.documentId !== operation.documentId || technical.kind !== operation.kind || technical.bytes !== operation.bytes
      || technical.sourceSpaceId !== operation.sourceSpaceId || technical.targetSpaceId !== operation.targetSpaceId
      || technical.documentRevision !== document.revision || technical.currentVersionId !== document.currentVersionId) throw storageReceiptUnproven();
  } else {
    // Backward-compatible pre-receipt commits must retain their original atomic audit proof.
    // Missing evidence is never replaced by a privileged actor or a synthetic system audit.
    const proof = await prisma.activityLog.findFirst({ where: { objectType: "document", objectId: document.id, outcome: "SUCCESS", metadata: { path: ["storageOperationId"], equals: operation.id } }, select: { id: true } });
    if (!proof) throw storageReceiptUnproven();
    evidenceAuditId = proof.id;
  }
  const signal = AbortSignal.timeout(60_000);
  if (operation.kind === "MOVE" && (await storage.folderExists(operation.sourceMount!, document.id, signal) || !await storage.folderExists(operation.targetMount, document.id, signal))) throw new AppError(409, "MOVE_LOCATION_UNCERTAIN", "Kaynak/hedef klasör yerleşimi tek ve tutarlı değil.");
  const objects = new Map<string, (typeof document.versions)[number]>();
  for (const version of document.versions) {
    if (operation.kind === "PUT" && version.id !== operation.versionId) continue;
    const previous = objects.get(version.storagePath);
    if (previous && (previous.sha256 !== version.sha256 || previous.size !== version.size)) throw new AppError(409, "STORAGE_RECEIPT_UNPROVEN", "Fiziksel nesneyi paylaşan sürüm kanıtları uyuşmuyor.");
    objects.set(version.storagePath, version);
  }
  if (!objects.size || [...objects.values()].reduce((sum, version) => sum + version.size, 0n) !== operation.bytes) throw new AppError(409, "STORAGE_RECEIPT_UNPROVEN", "Sürüm dosyası boyutu işlem kanıtıyla uyuşmuyor.");
  for (const version of objects.values()) {
    const response = await storage.get(operation.targetMount, version.storagePath, signal);
    if (!response.body) throw new AppError(409, "STORAGE_RECEIPT_UNPROVEN", "Sürüm dosyası okunamadı.");
    const hash = createHash("sha256"); let size = 0n;
    const reader = response.body.getReader();
    try {
      while (true) {
        signal.throwIfAborted(); const chunk = await reader.read(); if (chunk.done) break;
        size += BigInt(chunk.value.length); if (size > version.size) throw new AppError(409, "STORAGE_RECEIPT_UNPROVEN", "Sürüm dosyası beklenen boyutu aşıyor."); hash.update(chunk.value);
      }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    if (size !== version.size || hash.digest("hex") !== version.sha256) throw new AppError(409, "STORAGE_RECEIPT_UNPROVEN", "Dosya hash/boyut doğrulaması başarısız.");
  }
  const ids = [operation.targetSpaceId, ...(operation.sourceSpaceId ? [operation.sourceSpaceId] : [])].sort();
  const spaces = await prisma.sharedSpace.findMany({ where: { id: { in: ids } } });
  const usages = await Promise.all(spaces.map(async (space) => ({ id: space.id, usage: await nextcloud.getStorageUsage(space.nextcloudMountPoint!, signal) })));
  if (spaces.length !== ids.length || (!options.reconcileQuota && usages.some((item) => item.usage.usedBytes !== spaces.find((space) => space.id === item.id)!.usedBytes))) throw new AppError(409, "SPACE_USAGE_INCONSISTENT", "Sunucu kullanım sayacı veritabanıyla uyuşmuyor. Tutarlı yedekten geri yükleme veya açık kota mutabakatı gerekir.");
  if (usages.some((item) => item.usage.usedBytes < 0n || item.usage.usedBytes > spaces.find((space) => space.id === item.id)!.quotaBytes)) throw new AppError(422, "SPACE_QUOTA_EXCEEDED", "Gerçek kullanım alan kotası sınırları dışında; sayaç değiştirilemez.");
  await prisma.$transaction(async (tx) => {
    await assertOperator(tx, actorId, reason);
    const locked = await lockStorageSpaces(tx, ids);
    if (locked.some((space) => space.updatedAt.getTime() !== spaces.find((before) => before.id === space.id)!.updatedAt.getTime())) throw new AppError(409, "STORAGE_RECEIPT_UNPROVEN", "Doğrulama sırasında alan kullanımı değişti.");
    const other = await tx.storageOperation.count({ where: { id: { not: operationId }, status: { in: activeStorageOperationStatuses }, OR: [{ sourceSpaceId: { in: ids } }, { targetSpaceId: { in: ids } }] } });
    const uploads = await tx.uploadSession.count({ where: { spaceId: { in: ids }, status: { in: ["PENDING", "UPLOADING", "PAUSED", "FINALIZING"] } } });
    if (other || uploads) throw new AppError(409, "SPACE_STORAGE_BUSY", "Diğer dosya işlemleri tamamlanmadan makbuz doğrulanamaz.");
    const currentDocument = await tx.document.findUnique({ where: { id: document.id }, select: { revision: true, spaceId: true } });
    if (!currentDocument || currentDocument.spaceId !== operation.targetSpaceId || currentDocument.revision !== document.revision) throw new AppError(409, "DOCUMENT_CHANGED", "Belge doğrulama sırasında değişti.");
    const changed = await tx.storageOperation.updateMany({ where: { id: operationId, status: "REVIEW_REQUIRED", leaseToken: operation.leaseToken }, data: { status: "COMMITTED", completedAt: new Date(), lastErrorCode: null } });
    if (!changed.count) throw new AppError(409, "STORAGE_REVIEW_NOT_PENDING", "İnceleme durumu değişti.");
    if (options.reconcileQuota) {
      for (const space of locked) {
        const physical = usages.find((item) => item.id === space.id)!.usage.usedBytes;
        if (physical === space.usedBytes) continue;
        await tx.sharedSpace.update({ where: { id: space.id }, data: { usedBytes: physical } });
        await createActivityAudit({ userId: actorId, spaceId: space.id, action: "DOCUMENT_STORAGE_QUOTA_RECONCILED", objectType: "space", objectId: space.id, reason: reason.trim(), metadata: { operationId, previousBytes: space.usedBytes.toString(), physicalBytes: physical.toString(), untrackedFilesDeleted: false } }, tx);
      }
    }
    await createActivityAudit({ userId: actorId, spaceId: operation.targetSpaceId, action: "DOCUMENT_STORAGE_RECEIPT_RESOLVED", objectType: "document", objectId: document.id, reason: reason.trim(), metadata: { operationId, evidenceAuditId, technicalReceiptId: technical?.operationId ?? null, verifiedObjects: objects.size, verifiedBytes: operation.bytes.toString(), quotaCountersVerified: true } }, tx);
  });
}
