import { randomUUID } from "node:crypto";
import { type StorageOperation } from "@prisma/client";
import type { DocumentStorage } from "../dms/storage.js";
import { moveRecoveryDecision, storageOperationLeaseMs } from "../dms/storage-operations.js";
import { AppError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { createActivityAudit } from "./audit.js";

type RecoveryOptions = { limit?: number; signal?: AbortSignal; operationId?: string };
type RecoveryResult = { recovered: number; reviewRequired: number; failed: number; swept: number };

async function receipt(operation: StorageOperation, status: "ROLLED_BACK" | "REVIEW_REQUIRED", errorCode?: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const changed = await tx.storageOperation.updateMany({ where: { id: operation.id, leaseToken: operation.leaseToken, status: "RECOVERING", leaseExpiresAt: { gt: new Date() } }, data: { status, completedAt: status === "ROLLED_BACK" ? new Date() : null, nextAttemptAt: new Date(Date.now() + 10 * 60_000), lastErrorCode: errorCode ?? null } });
    if (!changed.count) throw new AppError(409, "STORAGE_RECOVERY_FENCED", "Kurtarma işleminin çalışma hakkı değişti.");
    // Space/user may no longer exist after an administrative restore. Scalar journal evidence
    // remains authoritative; normal installations retain an additional immutable activity entry.
    const space = await tx.sharedSpace.findUnique({ where: { id: operation.targetSpaceId }, select: { id: true } });
    const actor = operation.actorId ? await tx.user.findUnique({ where: { id: operation.actorId }, select: { id: true } }) : null;
    await createActivityAudit({ userId: actor?.id ?? null, spaceId: space?.id ?? null, action: status === "ROLLED_BACK" ? "DOCUMENT_STORAGE_RECOVERED" : "DOCUMENT_STORAGE_REVIEW_REQUIRED", objectType: "document", objectId: operation.documentId, outcome: status === "ROLLED_BACK" ? "SUCCESS" : "FAILED", metadata: { operationId: operation.id, kind: operation.kind, bytes: operation.bytes.toString(), result: status, errorCode: errorCode ?? null } }, tx);
  });
}

async function recoverOne(storage: DocumentStorage, operation: StorageOperation, signal: AbortSignal): Promise<"ROLLED_BACK" | "REVIEW_REQUIRED"> {
  if (operation.kind === "PUT") {
    // Any valid version reference wins over cleanup—even when the API lost the SQL commit reply.
    // Never infer an uncommitted object merely from an old journal status.
    const reference = await prisma.documentVersion.findFirst({ where: { OR: [{ id: operation.versionId! }, { storagePath: operation.storagePath!, documentId: operation.documentId }] }, select: { id: true } });
    if (reference) { await receipt(operation, "REVIEW_REQUIRED", "REFERENCED_OBJECT_PRESERVED"); return "REVIEW_REQUIRED"; }
    await storage.delete(operation.targetMount, operation.storagePath!, signal);
    await receipt(operation, "ROLLED_BACK");
    return "ROLLED_BACK";
  }
  const document = await prisma.document.findUnique({ where: { id: operation.documentId }, select: { spaceId: true } });
  const [sourceExists, targetExists] = await Promise.all([
    storage.folderExists(operation.sourceMount!, operation.documentId, signal),
    storage.folderExists(operation.targetMount, operation.documentId, signal),
  ]);
  const decision = moveRecoveryDecision(sourceExists, targetExists, document?.spaceId ?? null, operation.sourceSpaceId!, operation.targetSpaceId);
  if (decision === "REVIEW_REQUIRED") { await receipt(operation, "REVIEW_REQUIRED", "MOVE_LOCATION_UNCERTAIN"); return "REVIEW_REQUIRED"; }
  if (decision === "ROLLBACK_MOVE") {
    // MOVE uses Overwrite:F. A folder appearing concurrently cannot be silently overwritten.
    await storage.moveDocumentFolder(operation.targetMount, operation.documentId, operation.sourceMount!, signal);
    if (!await storage.folderExists(operation.sourceMount!, operation.documentId, signal) || await storage.folderExists(operation.targetMount, operation.documentId, signal)) throw new AppError(409, "MOVE_RECOVERY_UNCONFIRMED", "Belge klasörünün geri dönüşü doğrulanamadı.");
  }
  await receipt(operation, "ROLLED_BACK");
  return "ROLLED_BACK";
}

/**
 * Bounded, repeatable startup/tick recovery. Expired SQL leases are reclaimed with a new token;
 * an unresolved reservation is retained on error. This is not a replacement for provider backups.
 */
export async function recoverStorageOperations(storage: DocumentStorage, options: RecoveryOptions = {}): Promise<RecoveryResult> {
  const limit = Math.max(1, Math.min(options.limit ?? 10, 100));
  const signal = options.signal ?? AbortSignal.timeout(30_000);
  const result: RecoveryResult = { recovered: 0, reviewRequired: 0, failed: 0, swept: 0 };
  const now = new Date();
  const candidates = await prisma.storageOperation.findMany({ where: { ...(options.operationId ? { id: options.operationId } : {}), status: { in: ["PENDING", "WRITTEN", "RECOVERING"] }, leaseExpiresAt: { lte: now }, nextAttemptAt: { lte: now } }, orderBy: [{ leaseExpiresAt: "asc" }, { id: "asc" }], take: limit });
  for (const candidate of candidates) {
    if (signal.aborted) break;
    const token = randomUUID();
    const claim = await prisma.storageOperation.updateMany({ where: { id: candidate.id, leaseToken: candidate.leaseToken, status: candidate.status, leaseExpiresAt: { lte: new Date() } }, data: { status: "RECOVERING", leaseToken: token, leaseExpiresAt: new Date(Date.now() + storageOperationLeaseMs), attempts: { increment: 1 } } });
    if (!claim.count) continue;
    const operation = { ...candidate, status: "RECOVERING", leaseToken: token };
    try {
      const status = await recoverOne(storage, operation, signal);
      if (status === "ROLLED_BACK") result.recovered++; else result.reviewRequired++;
    } catch (error) {
      result.failed++;
      await prisma.storageOperation.updateMany({ where: { id: operation.id, leaseToken: token, status: "RECOVERING" }, data: { lastErrorCode: error instanceof AppError ? error.code : "STORAGE_RECOVERY_FAILED", nextAttemptAt: new Date(Date.now() + Math.min(60, 2 ** Math.min(candidate.attempts + 1, 6)) * 60_000) } });
    }
  }
  // A provider may complete a PUT after client cancellation. Revisit only known UUID paths whose
  // intent was rolled back; no unjournaled file or version-referenced object is ever deleted.
  const rolledBack = signal.aborted ? [] : await prisma.storageOperation.findMany({ where: { ...(options.operationId ? { id: options.operationId } : {}), kind: "PUT", status: "ROLLED_BACK", nextAttemptAt: { lte: new Date() } }, orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }], take: limit });
  for (const operation of rolledBack) {
    if (signal.aborted) break;
    const claimed = await prisma.storageOperation.updateMany({ where: { id: operation.id, status: "ROLLED_BACK", nextAttemptAt: operation.nextAttemptAt }, data: { nextAttemptAt: new Date(Date.now() + 10 * 60_000) } });
    if (!claimed.count) continue;
    const reference = await prisma.documentVersion.findFirst({ where: { OR: [{ id: operation.versionId! }, { documentId: operation.documentId, storagePath: operation.storagePath! }] }, select: { id: true } });
    if (reference) continue;
    try { await storage.delete(operation.targetMount, operation.storagePath!, signal); result.swept++; }
    catch (error) { result.failed++; await prisma.storageOperation.update({ where: { id: operation.id }, data: { lastErrorCode: error instanceof AppError ? error.code : "LATE_OBJECT_CLEANUP_FAILED" } }); }
  }
  // MOVE responses can also arrive after cancellation. Check terminal rollback locations again;
  // reclaim the durable document lock BEFORE compensating, so a newer writer cannot race repair.
  const lateMoves = signal.aborted ? [] : await prisma.storageOperation.findMany({ where: { ...(options.operationId ? { id: options.operationId } : {}), kind: "MOVE", status: "ROLLED_BACK", nextAttemptAt: { lte: new Date() } }, orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }], take: limit });
  for (const operation of lateMoves) {
    if (signal.aborted) break;
    const checked = await prisma.storageOperation.updateMany({ where: { id: operation.id, status: "ROLLED_BACK", nextAttemptAt: operation.nextAttemptAt }, data: { nextAttemptAt: new Date(Date.now() + 10 * 60_000) } });
    if (!checked.count) continue;
    const document = await prisma.document.findUnique({ where: { id: operation.documentId }, select: { spaceId: true, deletedAt: true } });
    if (!document || document.deletedAt || document.spaceId !== operation.sourceSpaceId) continue;
    try {
      const [source, target] = await Promise.all([storage.folderExists(operation.sourceMount!, operation.documentId, signal), storage.folderExists(operation.targetMount, operation.documentId, signal)]);
      if (source && !target) { result.swept++; continue; }
      const token = randomUUID();
      const claim = await prisma.storageOperation.updateMany({ where: { id: operation.id, status: "ROLLED_BACK", leaseToken: operation.leaseToken }, data: { status: "RECOVERING", leaseToken: token, leaseExpiresAt: new Date(Date.now() + storageOperationLeaseMs), attempts: { increment: 1 }, lastErrorCode: "LATE_MOVE_RESULT" } });
      if (!claim.count) continue;
      const current = { ...operation, leaseToken: token, status: "RECOVERING" };
      const status = await recoverOne(storage, current, signal);
      if (status === "ROLLED_BACK") result.recovered++; else result.reviewRequired++;
    } catch (error) {
      result.failed++;
      // A newer active operation can win the partial unique index; no physical repair ran then.
      await prisma.storageOperation.update({ where: { id: operation.id }, data: { lastErrorCode: error instanceof AppError ? error.code : "LATE_MOVE_RECHECK_FAILED" } });
    }
  }
  return result;
}

/** Read-only, document-scoped drift inspection; unknown files are reported, never removed. */
export async function inspectDocumentStorage(storage: DocumentStorage, documentId: string, mountPoint: string) {
  const [versions, entries] = await Promise.all([
    prisma.documentVersion.findMany({ where: { documentId }, select: { storagePath: true, size: true } }),
    storage.listDocumentFiles(mountPoint, documentId),
  ]);
  const expected = new Map<string, bigint>();
  for (const version of versions) expected.set(version.storagePath.split("/").at(-1)!, version.size > (expected.get(version.storagePath.split("/").at(-1)!) ?? 0n) ? version.size : expected.get(version.storagePath.split("/").at(-1)!)!);
  const physical = new Map(entries.filter((entry) => !entry.isDirectory).map((entry) => [entry.name, BigInt(entry.size)]));
  return {
    documentId, expectedBytes: [...expected.values()].reduce((sum, bytes) => sum + bytes, 0n).toString(), physicalBytes: [...physical.values()].reduce((sum, bytes) => sum + bytes, 0n).toString(),
    missing: [...expected.keys()].filter((name) => !physical.has(name)),
    sizeMismatch: [...expected].filter(([name, bytes]) => physical.has(name) && physical.get(name) !== bytes).map(([name]) => name),
    untracked: entries.filter((entry) => entry.isDirectory || !expected.has(entry.name)).map((entry) => entry.name),
  };
}
