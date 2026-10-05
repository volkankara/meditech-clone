import { randomUUID } from "node:crypto";
import { Prisma, type SharedSpace, type StorageOperation } from "@prisma/client";
import { activeStorageOperationStatuses, storageOperationLeaseMs } from "../dms/storage-operations.js";
import { buildStorageCommitSnapshot, storageCommitFingerprint } from "../dms/storage-commit-receipt.js";
import { AppError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import type { DocumentStorage } from "../dms/storage.js";

export { activeStorageOperationStatuses } from "../dms/storage-operations.js";
export const storageBusy = () => new AppError(409, "DOCUMENT_STORAGE_BUSY", "Belgenin dosya işlemi veya kurtarma kontrolü sürüyor. İşlem tamamlandıktan sonra yeniden deneyin.");

export async function lockStorageSpaces(tx: Prisma.TransactionClient, spaceIds: string[]): Promise<SharedSpace[]> {
  const ids = [...new Set(spaceIds)].sort();
  return tx.$queryRaw<SharedSpace[]>(Prisma.sql`SELECT * FROM "SharedSpace" WHERE "id" IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY "id" FOR UPDATE`);
}

export async function assertNoActiveStorageOperation(tx: Prisma.TransactionClient, documentId: string, allowedOperationId?: string): Promise<void> {
  const active = await tx.storageOperation.findFirst({ where: { documentId, status: { in: activeStorageOperationStatuses }, ...(allowedOperationId ? { id: { not: allowedOperationId } } : {}) }, select: { id: true } });
  if (active) throw storageBusy();
}

export async function hasActiveSpaceStorage(tx: Prisma.TransactionClient, spaceId: string): Promise<boolean> {
  return Boolean(await tx.storageOperation.findFirst({ where: { status: { in: activeStorageOperationStatuses }, OR: [{ sourceSpaceId: spaceId }, { targetSpaceId: spaceId }] }, select: { id: true } }));
}

export async function reservedStorageBytes(tx: Prisma.TransactionClient, spaceId: string, excludeOperationId?: string): Promise<bigint> {
  const reserved = await tx.storageOperation.aggregate({ where: { targetSpaceId: spaceId, status: { in: activeStorageOperationStatuses }, ...(excludeOperationId ? { id: { not: excludeOperationId } } : {}) }, _sum: { bytes: true } });
  return reserved._sum.bytes ?? 0n;
}

/** Both FileHub uploads and DMS writers use the same space row lock before admitting bytes. */
export async function assertStorageCapacity(tx: Prisma.TransactionClient, space: SharedSpace, bytes: bigint, excludedUploadId?: string): Promise<void> {
  const [reserved, uploads] = await Promise.all([
    reservedStorageBytes(tx, space.id),
    tx.uploadSession.aggregate({ where: { spaceId: space.id, status: { in: ["PENDING", "UPLOADING", "PAUSED", "FINALIZING"] }, ...(excludedUploadId ? { id: { not: excludedUploadId } } : {}) }, _sum: { fileSize: true } }),
  ]);
  if (space.usedBytes + reserved + (uploads._sum.fileSize ?? 0n) + bytes > space.quotaBytes) throw new AppError(422, "SPACE_QUOTA_EXCEEDED", "Ortak alanın kullanılabilir alanı yetersiz.");
}

type BeginStorageInput = { documentId: string; actorId?: string; kind: "PUT" | "MOVE"; sourceSpaceId?: string; targetSpaceId: string; sourceMount?: string; targetMount: string; storagePath?: string; versionId?: string; bytes: bigint; expectedRevision?: number };

/** Durable intent and reservation precede every physical side effect. No SQL transaction spans PUT/MOVE. */
export async function beginStorageOperation(input: BeginStorageInput): Promise<StorageOperation> {
  try {
    return await prisma.$transaction(async (tx) => {
      // New documents have no row yet; this transaction-scoped lock also serializes their upload IDs.
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${input.documentId}, 0))`);
      const documents = await tx.$queryRaw<Array<{ revision: number; spaceId: string }>>(Prisma.sql`SELECT "revision", "spaceId" FROM "Document" WHERE "id" = ${input.documentId}::uuid FOR UPDATE`);
      await assertNoActiveStorageOperation(tx, input.documentId);
      const document = documents[0];
      if (input.expectedRevision !== undefined && (!document || document.revision !== input.expectedRevision || document.spaceId !== (input.sourceSpaceId ?? input.targetSpaceId))) throw new AppError(409, "DOCUMENT_CHANGED", "Belge başka bir işlemle değişti.");
      if (input.expectedRevision === undefined && document) throw new AppError(409, "UPLOAD_ID_CONFLICT", "Yükleme kimliği daha önce kullanılmış.");
      const spaces = await lockStorageSpaces(tx, [input.targetSpaceId, ...(input.sourceSpaceId ? [input.sourceSpaceId] : [])]);
      const target = spaces.find((space) => space.id === input.targetSpaceId);
      if (!target || target.deletedAt || target.closedAt || target.provisioningStatus !== "ACTIVE" || target.nextcloudMountPoint !== input.targetMount) throw new AppError(409, "SPACE_CLOSED", "Hedef alan dosya işlemi için uygun değil.");
      if (input.sourceSpaceId) {
        const source = spaces.find((space) => space.id === input.sourceSpaceId);
        if (!source || source.deletedAt || source.closedAt || source.nextcloudMountPoint !== input.sourceMount) throw new AppError(409, "SPACE_CLOSED", "Kaynak alan dosya işlemi için uygun değil.");
        const physical = await tx.$queryRaw<Array<{ bytes: bigint }>>(Prisma.sql`SELECT COALESCE(SUM(objects."size"), 0)::bigint AS "bytes" FROM (SELECT MAX("size") AS "size" FROM "DocumentVersion" WHERE "documentId" = ${input.documentId}::uuid GROUP BY "storagePath") objects`);
        if (physical[0].bytes !== input.bytes) throw new AppError(409, "DOCUMENT_CHANGED", "Belgenin fiziksel sürümleri değişti.");
        if (source.usedBytes < input.bytes) throw new AppError(409, "SPACE_USAGE_INCONSISTENT", "Kaynak alan kullanım sayacı fiziksel dosya miktarıyla tutarlı değil.");
      }
      await assertStorageCapacity(tx, target, input.bytes);
      return tx.storageOperation.create({ data: { ...input, leaseToken: randomUUID(), leaseExpiresAt: new Date(Date.now() + storageOperationLeaseMs) } });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw storageBusy();
    throw error;
  }
}

/** A fenced lease is checked inside the domain transaction before it can reference the new bytes. */
export async function assertStorageOperationLease(tx: Prisma.TransactionClient, operation: StorageOperation): Promise<void> {
  const rows = await tx.$queryRaw<StorageOperation[]>(Prisma.sql`SELECT * FROM "StorageOperation" WHERE "id" = ${operation.id}::uuid FOR UPDATE`);
  const current = rows[0];
  if (!current || current.leaseToken !== operation.leaseToken || current.status !== "WRITTEN" || current.leaseExpiresAt <= new Date()) throw storageBusy();
}

export async function markStorageWritten(operation: StorageOperation): Promise<void> {
  const updated = await prisma.storageOperation.updateMany({ where: { id: operation.id, leaseToken: operation.leaseToken, status: "PENDING", leaseExpiresAt: { gt: new Date() } }, data: { status: "WRITTEN" } });
  if (!updated.count) throw storageBusy();
}

/** A folder MOVE must not secretly transport untracked/orphan bytes outside its reservation. */
export async function assertMoveStorageManifest(storage: DocumentStorage, operation: StorageOperation, signal?: AbortSignal): Promise<void> {
  const [entries, versions] = await Promise.all([
    storage.listDocumentFiles(operation.sourceMount!, operation.documentId, signal),
    prisma.documentVersion.findMany({ where: { documentId: operation.documentId }, select: { storagePath: true, size: true } }),
  ]);
  const expected = new Map<string, bigint>();
  for (const version of versions) {
    const name = version.storagePath.split("/").at(-1)!;
    if (!version.storagePath.startsWith(`.belge-merkezi/${operation.documentId}/`)) throw new AppError(409, "DOCUMENT_STORAGE_DRIFT", "Belge sürümü beklenen depolama klasörüne bağlı değil.");
    const previous = expected.get(name); if (previous === undefined || previous < version.size) expected.set(name, version.size);
  }
  if (entries.length !== expected.size || entries.some((entry) => entry.isDirectory || !Number.isSafeInteger(entry.size) || BigInt(entry.size) !== expected.get(entry.name))) throw new AppError(409, "DOCUMENT_STORAGE_DRIFT", "Belge klasörü ile sürüm kayıtları uyuşmuyor. Dosyalar taşınmadan önce depolama incelemesi gerekir.");
}

/** Consumed in the SAME transaction as DocumentVersion, byte counters, domain decisions and audits. */
export async function completeStorageOperation(tx: Prisma.TransactionClient, operation: StorageOperation): Promise<void> {
  await assertStorageOperationLease(tx, operation);
  const spaces = await lockStorageSpaces(tx, [operation.targetSpaceId, ...(operation.sourceSpaceId ? [operation.sourceSpaceId] : [])]);
  if (spaces.some((space) => space.closedAt || space.deletedAt) || spaces.length !== (operation.sourceSpaceId ? 2 : 1)) throw new AppError(409, "SPACE_CLOSED", "Dosya işlemi sırasında ortak alan kapandı.");
  const document = await tx.document.findUniqueOrThrow({ where: { id: operation.documentId }, select: { id: true, spaceId: true, revision: true, currentVersionId: true } });
  const versions = await tx.documentVersion.findMany({ where: { documentId: operation.documentId }, select: { id: true, documentId: true, storagePath: true, sha256: true, size: true } });
  const snapshot = buildStorageCommitSnapshot(operation, document, versions);
  await tx.storageCommitReceipt.create({ data: { operationId: operation.id, documentId: operation.documentId, sourceSpaceId: operation.sourceSpaceId,
    targetSpaceId: operation.targetSpaceId, kind: operation.kind, bytes: operation.bytes, documentRevision: document.revision,
    currentVersionId: document.currentVersionId!, snapshot, sha256: storageCommitFingerprint(snapshot) } });
  await tx.storageOperation.update({ where: { id: operation.id }, data: { status: "COMMITTED", completedAt: new Date(), lastErrorCode: null } });
}

/** Do not compensate an unknown SQL outcome: the committed receipt wins if the response was lost. */
export async function requestStorageRecovery(operation: StorageOperation, error: unknown): Promise<void> {
  const code = error instanceof AppError ? error.code : "STORAGE_OPERATION_FAILED";
  await prisma.storageOperation.updateMany({ where: { id: operation.id, leaseToken: operation.leaseToken, status: { in: ["PENDING", "WRITTEN"] } }, data: { status: "RECOVERING", lastErrorCode: code, nextAttemptAt: new Date(Date.now() + 2 * 60_000) } });
}
