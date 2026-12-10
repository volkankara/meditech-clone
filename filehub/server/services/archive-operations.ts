import { createHash, randomUUID } from "node:crypto";
import type { ArchiveJob, ArchiveObjectOperation } from "@prisma/client";
import { Prisma } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import type { AppConfig } from "../config.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { storageCommitFingerprint } from "../dms/storage-commit-receipt.js";
import { auditEntry, createActivityAudit } from "./audit.js";

export const archiveFolder = "Buray-File-Hub-Arsivleri";
export const archiveLeaseMs = 90_000;
export const archiveDeadlineMs = 30 * 60_000;
export type ArchiveLease = { jobId: string; token: string };
const fenced = () => new AppError(409, "ARCHIVE_LEASE_LOST", "Arşiv işleminin çalışma hakkı değişti.");
const uuidPattern = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const knownRef = (ref: string) => new RegExp(`^${archiveFolder}/${uuidPattern}(?:-${uuidPattern})?\\.zip$`, "i").test(ref);
const errorCode = (error: unknown) => error instanceof AppError ? error.code.slice(0, 80) : "ARCHIVE_UNEXPECTED";

export async function assertArchiveLease(tx: Prisma.TransactionClient, lease: ArchiveLease): Promise<ArchiveJob> {
  const rows = await tx.$queryRaw<ArchiveJob[]>(Prisma.sql`SELECT * FROM "ArchiveJob" WHERE "id" = ${lease.jobId}::uuid FOR UPDATE`);
  const job = rows[0];
  if (!job || job.status !== "PROCESSING" || job.leaseToken !== lease.token || !job.leaseUntil || job.leaseUntil <= new Date()) throw fenced();
  return job;
}

export async function renewArchiveLease(lease: ArchiveLease): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const until = new Date(Date.now() + archiveLeaseMs);
    const changed = await tx.archiveJob.updateMany({ where: { id: lease.jobId, status: "PROCESSING", leaseToken: lease.token, leaseUntil: { gt: new Date() } }, data: { leaseUntil: until } });
    if (!changed.count) return false;
    await tx.archiveObjectOperation.updateMany({ where: { archiveJobId: lease.jobId, leaseToken: lease.token, phase: { in: ["PENDING", "UPLOADING", "WRITTEN"] } }, data: { leaseUntil: until } });
    return true;
  });
}

/** Admission serializes a bounded READ of provider quota with the SQL reservation. No PUT spans a transaction. */
export async function beginArchiveUpload(config: AppConfig, nextcloud: NextcloudClient, lease: ArchiveLease, sizeBytes: bigint, sha256: string, signal: AbortSignal): Promise<ArchiveObjectOperation> {
  if (sizeBytes < 0n || sizeBytes > BigInt(config.ARCHIVE_MAX_SIZE_BYTES) || !/^[a-f0-9]{64}$/.test(sha256)) throw new AppError(413, "ARCHIVE_TOO_LARGE", "Arşiv boyutu veya bütünlük kanıtı doğrulanamadı.");
  return prisma.$transaction(async (tx) => {
    await assertArchiveLease(tx, lease);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('filehub-archive-service-quota', 0))`;
    const usage = await nextcloud.getServiceStorageUsage(AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
    const fallback = config.ARCHIVE_SERVICE_CAPACITY_BYTES;
    const available = usage.availableBytes ?? (fallback === undefined ? null : BigInt(fallback) - usage.usedBytes);
    if (available === null || available < 0n) throw new AppError(503, "ARCHIVE_SERVICE_CAPACITY_UNKNOWN", "Arşiv servis hesabı için doğrulanmış kota veya açık kapasite tanımı gerekiyor.");
    const reserved = await tx.archiveObjectOperation.aggregate({ _sum: { reservedBytes: true }, where: { reservedBytes: { gt: 0n } } });
    if ((reserved._sum.reservedBytes ?? 0n) + sizeBytes > available) throw new AppError(422, "ARCHIVE_SERVICE_QUOTA_EXCEEDED", "Arşiv servis hesabında ayrılabilir depolama alanı yok.");
    const id = randomUUID();
    return tx.archiveObjectOperation.create({ data: { id, archiveJobId: lease.jobId, kind: "PUT", resultRef: `${archiveFolder}/${lease.jobId}-${id}.zip`, sizeBytes, sha256, reservedBytes: sizeBytes, leaseToken: lease.token, leaseUntil: new Date(Date.now() + archiveLeaseMs) } });
  }, { timeout: 20_000, maxWait: 5_000 });
}

export async function markArchiveUploadStarted(operation: ArchiveObjectOperation): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await assertArchiveLease(tx, { jobId: operation.archiveJobId, token: operation.leaseToken });
    const changed = await tx.archiveObjectOperation.updateMany({ where: { id: operation.id, phase: "PENDING", leaseToken: operation.leaseToken, leaseUntil: { gt: new Date() } }, data: { phase: "UPLOADING" } });
    if (!changed.count) throw fenced();
  });
}

/** Verify the captured provider object before publishing or deleting it; never trust a path alone. */
export async function verifyArchiveObject(nextcloud: NextcloudClient, resultRef: string, sizeBytes: bigint, sha256: string, signal: AbortSignal, expectedEtag?: string | null): Promise<string> {
  const info = await nextcloud.getServiceFileInfo(resultRef, signal);
  if (info.sizeBytes !== sizeBytes || (expectedEtag && expectedEtag !== info.etag)) throw new AppError(409, "ARCHIVE_OBJECT_CHANGED", "Arşiv dosyası depolama kanıtıyla uyuşmuyor.");
  const response = await nextcloud.downloadServiceFile(resultRef, signal, info.etag);
  if (!response.body || response.headers.get("etag") !== info.etag) throw new AppError(409, "ARCHIVE_OBJECT_CHANGED", "Arşiv dosyası doğrulama sırasında değişti.");
  const hash = createHash("sha256"), reader = response.body.getReader(); let actual = 0n;
  try {
    while (true) {
      signal.throwIfAborted(); const part = await reader.read(); if (part.done) break;
      actual += BigInt(part.value.length); if (actual > sizeBytes) throw new AppError(409, "ARCHIVE_OBJECT_CHANGED", "Arşiv boyutu değişti."); hash.update(part.value);
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  if (actual !== sizeBytes || hash.digest("hex") !== sha256) throw new AppError(409, "ARCHIVE_OBJECT_CHANGED", "Arşiv hash doğrulaması başarısız.");
  return info.etag;
}

export async function markArchiveWritten(operation: ArchiveObjectOperation, etag: string): Promise<void> {
  const changed = await prisma.archiveObjectOperation.updateMany({ where: { id: operation.id, phase: "UPLOADING", leaseToken: operation.leaseToken, leaseUntil: { gt: new Date() } }, data: { phase: "WRITTEN", providerWriteCompleted: true, etag } });
  if (!changed.count) throw fenced();
}

/** A successful PUT receipt is recorded before subsequent verification can fail. */
export async function markArchiveProviderCompleted(operation: ArchiveObjectOperation): Promise<void> {
  const changed = await prisma.archiveObjectOperation.updateMany({ where: { id: operation.id, leaseToken: operation.leaseToken, phase: { in: ["UPLOADING", "REVIEW_REQUIRED"] } }, data: { providerWriteCompleted: true } });
  if (!changed.count) throw fenced();
}

/** READY, immutable publication receipt, reservation release and normal-actor audit share one commit. */
export async function publishArchive(lease: ArchiveLease, operation: ArchiveObjectOperation, manifest: Prisma.InputJsonValue, etag: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const job = await assertArchiveLease(tx, lease);
    const objects = await tx.$queryRaw<ArchiveObjectOperation[]>(Prisma.sql`SELECT * FROM "ArchiveObjectOperation" WHERE "id" = ${operation.id}::uuid FOR UPDATE`), object = objects[0];
    if (!object) throw fenced();
    if (object.phase !== "WRITTEN" || object.leaseToken !== lease.token || object.leaseUntil <= new Date() || object.etag !== etag || !object.providerWriteCompleted || !object.sha256) throw fenced();
    const now = new Date(), expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60_000);
    await tx.archiveJob.update({ where: { id: job.id }, data: { status: "READY", progress: 100, resultRef: object.resultRef, sizeBytes: object.sizeBytes, dmsManifest: manifest, completedAt: now, expiresAt, errorCode: null, leaseToken: null, leaseUntil: null } });
    await tx.archivePublicationReceipt.create({ data: { operationId: object.id, archiveJobId: job.id, resultRef: object.resultRef, sizeBytes: object.sizeBytes, sha256: object.sha256, etag, manifestSha256: storageCommitFingerprint(manifest) } });
    await tx.archiveObjectOperation.update({ where: { id: object.id }, data: { phase: "PUBLISHED", reservedBytes: 0n, completedAt: now } });
    const space = await tx.sharedSpace.findUniqueOrThrow({ where: { id: job.spaceId }, select: { name: true } });
    await createActivityAudit({ userId: job.requestedById, spaceId: job.spaceId, action: "ARCHIVE_READY", objectType: "archive", objectId: job.id, objectName: space.name, metadata: { sizeBytes: object.sizeBytes.toString(), expiresAt: expiresAt.toISOString() } }, tx);
  });
}

async function enqueueDelete(tx: Prisma.TransactionClient, job: ArchiveJob, ref: string, parent?: ArchiveObjectOperation): Promise<void> {
  const receipt = await tx.archivePublicationReceipt.findUnique({ where: { resultRef: ref } });
  const verified = knownRef(ref) && Boolean(parent?.sha256 || receipt?.sha256);
  const exists = await tx.archiveObjectOperation.findFirst({ where: { archiveJobId: job.id, kind: "DELETE", resultRef: ref } });
  if (exists) return;
  await tx.archiveObjectOperation.create({ data: { archiveJobId: job.id, parentOperationId: parent?.id ?? receipt?.operationId, kind: "DELETE", phase: verified ? "PENDING" : "REVIEW_REQUIRED", resultRef: ref,
    sizeBytes: parent?.sizeBytes ?? receipt?.sizeBytes ?? job.sizeBytes ?? 0n, sha256: parent?.sha256 ?? receipt?.sha256, etag: parent?.etag ?? receipt?.etag,
    providerWriteCompleted: parent?.providerWriteCompleted ?? Boolean(receipt), leaseToken: randomUUID(), leaseUntil: new Date(0), errorCode: verified ? null : "LEGACY_ARCHIVE_UNVERIFIED" } });
}

/** SQL-only route contract; ownership is rechecked under the same locks, before any external deletion. */
export async function cancelArchiveJob(request: FastifyRequest, jobId: string): Promise<{ cleanupPending: boolean }> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<ArchiveJob[]>(Prisma.sql`SELECT * FROM "ArchiveJob" WHERE "id" = ${jobId}::uuid FOR UPDATE`), job = rows[0];
    if (!job) throw notFound("Arşiv işi bulunamadı.");
    const spaces = await tx.$queryRaw<Array<{ ownerId: string; name: string }>>(Prisma.sql`SELECT "ownerId", "name" FROM "SharedSpace" WHERE "id" = ${job.spaceId}::uuid FOR SHARE`);
    const actor = await tx.user.findUnique({ where: { id: request.auth!.userId }, select: { status: true, deletedAt: true } });
    if (!actor || actor.status !== "ACTIVE" || actor.deletedAt || (job.requestedById !== request.auth!.userId && spaces[0]?.ownerId !== request.auth!.userId)) throw forbidden();
    if (job.status === "CANCELLED" || job.status === "EXPIRED") return { cleanupPending: false };
    const puts = await tx.archiveObjectOperation.findMany({ where: { archiveJobId: job.id, kind: "PUT" } });
    await tx.archiveJob.update({ where: { id: job.id }, data: { status: "CANCELLED", resultRef: null, leaseToken: null, leaseUntil: null, completedAt: new Date() } });
    for (const put of puts) await enqueueDelete(tx, job, put.resultRef, put);
    if (job.resultRef && !puts.some((put) => put.resultRef === job.resultRef)) await enqueueDelete(tx, job, job.resultRef);
    await createActivityAudit(auditEntry(request, { spaceId: job.spaceId, action: "ARCHIVE_CANCELLED", objectType: "archive", objectId: job.id, objectName: spaces[0]?.name, metadata: { previousStatus: job.status } }), tx);
    return { cleanupPending: puts.length > 0 || Boolean(job.resultRef) };
  });
}

export async function expireArchiveJobs(): Promise<void> {
  const jobs = await prisma.archiveJob.findMany({ where: { status: "READY", expiresAt: { lte: new Date() } }, take: 20 });
  for (const candidate of jobs) await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<ArchiveJob[]>(Prisma.sql`SELECT * FROM "ArchiveJob" WHERE "id" = ${candidate.id}::uuid FOR UPDATE`), job = rows[0];
    if (!job || job.status !== "READY" || !job.expiresAt || job.expiresAt > new Date()) return;
    await tx.archiveJob.update({ where: { id: job.id }, data: { status: "EXPIRED", resultRef: null, completedAt: new Date(), leaseToken: null, leaseUntil: null } });
    if (job.resultRef) await enqueueDelete(tx, job, job.resultRef);
    await createActivityAudit({ userId: job.requestedById, spaceId: job.spaceId, action: "ARCHIVE_EXPIRED", objectType: "archive", objectId: job.id }, tx);
  });
}

/** Unknown DB commit receipts never trigger deletion of referenced READY artifacts. */
export async function requestArchiveRecovery(operation: ArchiveObjectOperation, error: unknown): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // All publication/recovery transitions lock job -> object in the same order.
    const jobs = await tx.$queryRaw<ArchiveJob[]>(Prisma.sql`SELECT * FROM "ArchiveJob" WHERE "id" = ${operation.archiveJobId}::uuid FOR UPDATE`), job = jobs[0];
    const objects = await tx.$queryRaw<ArchiveObjectOperation[]>(Prisma.sql`SELECT * FROM "ArchiveObjectOperation" WHERE "id" = ${operation.id}::uuid FOR UPDATE`), current = objects[0];
    if (!current || current.leaseToken !== operation.leaseToken) return;
    const ready = await tx.archiveJob.count({ where: { status: "READY", resultRef: current.resultRef } });
    if (ready || current.phase === "PUBLISHED") return;
    if (job?.status === "PROCESSING" && job.leaseToken === operation.leaseToken) await tx.archiveJob.update({ where: { id: job.id }, data: { status: "FAILED", leaseToken: null, leaseUntil: null, completedAt: new Date(), errorCode: errorCode(error) } });
    await tx.archiveObjectOperation.update({ where: { id: current.id }, data: { phase: current.providerWriteCompleted ? "CLEANUP_REQUIRED" : current.phase === "PENDING" ? "ROLLED_BACK" : "REVIEW_REQUIRED", reservedBytes: current.phase === "PENDING" ? 0n : current.reservedBytes, errorCode: errorCode(error), leaseUntil: new Date(0), nextAttemptAt: new Date() } });
  });
}

/** Fresh manifest guards remain the route's responsibility; this binds the actual ZIP to its immutable receipt. */
export async function assertArchiveArtifact(nextcloud: NextcloudClient, job: Pick<ArchiveJob, "id" | "resultRef" | "sizeBytes" | "dmsManifest">, signal: AbortSignal): Promise<string> {
  const receipt = await prisma.archivePublicationReceipt.findUnique({ where: { archiveJobId: job.id } });
  if (!receipt || receipt.resultRef !== job.resultRef || receipt.sizeBytes !== job.sizeBytes || receipt.manifestSha256 !== storageCommitFingerprint(job.dmsManifest)) throw new AppError(409, "ARCHIVE_REBUILD_REQUIRED", "Bu arşivin yayın kanıtı doğrulanamıyor; yeniden oluşturun.");
  return verifyArchiveObject(nextcloud, receipt.resultRef, receipt.sizeBytes, receipt.sha256, signal, receipt.etag);
}

/** Bounded recovery only touches journal-owned UUID objects with confirmed completion and hash proof. */
export async function recoverArchiveObjects(nextcloud: NextcloudClient, options: { signal: AbortSignal; limit?: number; operationId?: string }): Promise<void> {
  const now = new Date();
  const scope = options.operationId ? await prisma.archiveObjectOperation.findUniqueOrThrow({ where: { id: options.operationId } }) : null;
  const stale = await prisma.archiveJob.findMany({ where: { ...(scope ? { id: scope.archiveJobId } : {}), status: "PROCESSING", OR: [{ leaseUntil: { lte: now } }, { leaseUntil: null }] }, take: options.limit ?? 20 });
  for (const job of stale) await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<ArchiveJob[]>(Prisma.sql`SELECT * FROM "ArchiveJob" WHERE "id" = ${job.id}::uuid FOR UPDATE`), current = rows[0];
    if (!current || current.status !== "PROCESSING" || (current.leaseUntil && current.leaseUntil > new Date())) return;
    await tx.archiveJob.update({ where: { id: current.id }, data: { status: "FAILED", leaseToken: null, leaseUntil: null, completedAt: new Date(), errorCode: "ARCHIVE_LEASE_EXPIRED" } });
  });
  const candidates = await prisma.archiveObjectOperation.findMany({ where: { ...(options.operationId ? { id: options.operationId } : {}), nextAttemptAt: { lte: now }, leaseUntil: { lte: now }, phase: { in: ["PENDING", "UPLOADING", "WRITTEN", "CLEANUP_REQUIRED", "DELETING", "REVIEW_REQUIRED"] } }, take: options.limit ?? 20, orderBy: { nextAttemptAt: "asc" } });
  for (const candidate of candidates) {
    options.signal.throwIfAborted();
    const claimed = await prisma.$transaction(async (tx) => {
      const jobs = await tx.$queryRaw<ArchiveJob[]>(Prisma.sql`SELECT * FROM "ArchiveJob" WHERE "id" = ${candidate.archiveJobId}::uuid FOR UPDATE`), job = jobs[0];
      const rows = await tx.$queryRaw<ArchiveObjectOperation[]>(Prisma.sql`SELECT * FROM "ArchiveObjectOperation" WHERE "id" = ${candidate.id}::uuid FOR UPDATE`), op = rows[0];
      if (!op || op.leaseUntil > new Date() || op.nextAttemptAt > new Date() || ["PUBLISHED", "DELETED", "ROLLED_BACK"].includes(op.phase)) return null;
      if (job?.status === "PROCESSING" && job.leaseUntil && job.leaseUntil > new Date()) return null;
      if (await tx.archiveJob.count({ where: { status: "READY", resultRef: op.resultRef } })) {
        if (op.kind === "DELETE") await tx.archiveObjectOperation.update({ where: { id: op.id }, data: { phase: "REVIEW_REQUIRED", errorCode: "ARCHIVE_READY_ALIAS", nextAttemptAt: new Date(Date.now() + 60_000) } });
        return null;
      }
      const parent = op.parentOperationId ? await tx.archiveObjectOperation.findUnique({ where: { id: op.parentOperationId } }) : null;
      if ((op.kind === "PUT" && op.phase === "PENDING") || (parent?.phase === "PENDING" && !parent.providerWriteCompleted)) {
        if (parent) await tx.archiveObjectOperation.update({ where: { id: parent.id }, data: { phase: "ROLLED_BACK", reservedBytes: 0n, completedAt: new Date() } });
        await tx.archiveObjectOperation.update({ where: { id: op.id }, data: { phase: "ROLLED_BACK", reservedBytes: 0n, completedAt: new Date() } });
        return null;
      }
      const completed = op.providerWriteCompleted || Boolean(parent?.providerWriteCompleted);
      if (!knownRef(op.resultRef) || !op.sha256 || !completed) {
        await tx.archiveObjectOperation.update({ where: { id: op.id }, data: { phase: "REVIEW_REQUIRED", errorCode: !completed ? "ARCHIVE_PUT_OUTCOME_UNKNOWN" : "LEGACY_ARCHIVE_UNVERIFIED", nextAttemptAt: new Date(Date.now() + 60_000) } });
        return null; // 404 cannot prove an in-flight PUT will not materialize later.
      }
      const token = randomUUID();
      if (parent && parent.phase !== "PUBLISHED") await tx.archiveObjectOperation.update({ where: { id: parent.id }, data: { phase: "DELETING", leaseUntil: new Date(Date.now() + archiveLeaseMs) } });
      return tx.archiveObjectOperation.update({ where: { id: op.id }, data: { phase: "DELETING", providerWriteCompleted: completed, leaseToken: token, leaseUntil: new Date(Date.now() + archiveLeaseMs), attempts: { increment: 1 } } });
    });
    if (!claimed) continue;
    const signal = AbortSignal.any([options.signal, AbortSignal.timeout(60_000)]);
    try {
      let exists = true;
      let etag: string | undefined;
      try { etag = await verifyArchiveObject(nextcloud, claimed.resultRef, claimed.sizeBytes, claimed.sha256!, signal, claimed.etag); }
      catch (error) { if (error instanceof AppError && error.statusCode === 404) exists = false; else throw error; }
      if (exists) await nextcloud.deleteServiceFile(claimed.resultRef, signal, etag);
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "ArchiveJob" WHERE "id" = ${claimed.archiveJobId}::uuid FOR UPDATE`);
        const done = await tx.archiveObjectOperation.updateMany({ where: { id: claimed.id, phase: "DELETING", leaseToken: claimed.leaseToken }, data: { phase: "DELETED", reservedBytes: 0n, completedAt: new Date(), errorCode: null } });
        if (done.count && claimed.parentOperationId) await tx.archiveObjectOperation.updateMany({ where: { id: claimed.parentOperationId, resultRef: claimed.resultRef, phase: { not: "PUBLISHED" } }, data: { phase: "DELETED", reservedBytes: 0n, completedAt: new Date(), errorCode: null } });
      });
    } catch (error) {
      const permanent = error instanceof AppError && ["ARCHIVE_OBJECT_CHANGED", "ARCHIVE_PROVIDER_EVIDENCE_INVALID"].includes(error.code);
      await prisma.archiveObjectOperation.updateMany({ where: { id: claimed.id, phase: "DELETING", leaseToken: claimed.leaseToken }, data: { phase: permanent ? "REVIEW_REQUIRED" : "CLEANUP_REQUIRED", errorCode: errorCode(error), leaseUntil: new Date(0), nextAttemptAt: new Date(Date.now() + 60_000) } });
      if (options.signal.aborted) throw error;
    }
  }
}

/** Server operator boundary, never a browser ACL bypass or an arbitrary-path delete. */
export async function retryArchiveReview(nextcloud: NextcloudClient, operationId: string, actorId: string, reason: string, options: { providerWriteIdleConfirmed: boolean; signal: AbortSignal }): Promise<void> {
  if (!options.providerWriteIdleConfirmed || reason.trim().length < 20 || reason.length > 1000) throw new AppError(400, "ARCHIVE_PROVIDER_IDLE_CONFIRMATION_REQUIRED", "Sağlayıcıda bu PUT isteğinin artık çalışmadığını açıkça doğrulayın ve en az 20 karakterlik inceleme gerekçesi girin.");
  const assertActor = async (client: Prisma.TransactionClient) => {
    const actors = await client.$queryRaw<Array<{ role: string; status: string; deletedAt: Date | null }>>(Prisma.sql`SELECT "role", "status", "deletedAt" FROM "User" WHERE "id" = ${actorId}::uuid FOR SHARE`);
    if (actors[0]?.role !== "SYSTEM_ADMIN" || actors[0].status !== "ACTIVE" || actors[0].deletedAt) throw forbidden("Arşiv kurtarma etkin sistem yöneticisi gerektirir.");
  };
  await prisma.$transaction(assertActor);
  const candidate = await prisma.archiveObjectOperation.findUniqueOrThrow({ where: { id: operationId } });
  if (candidate.kind !== "PUT" || candidate.phase !== "REVIEW_REQUIRED" || !knownRef(candidate.resultRef) || !candidate.sha256) throw new AppError(409, "ARCHIVE_REVIEW_UNPROVEN", "Yalnızca kaydı ve hash kanıtı bulunan belirsiz arşiv PUT işlemi çözümlenebilir.");
  // Absent, tampered or weak-ETag objects retain reservation; no synthetic proof is manufactured.
  const etag = await verifyArchiveObject(nextcloud, candidate.resultRef, candidate.sizeBytes, candidate.sha256, options.signal, candidate.etag);
  await prisma.$transaction(async (tx) => {
    const jobs = await tx.$queryRaw<ArchiveJob[]>(Prisma.sql`SELECT * FROM "ArchiveJob" WHERE "id" = ${candidate.archiveJobId}::uuid FOR UPDATE`), job = jobs[0];
    const rows = await tx.$queryRaw<ArchiveObjectOperation[]>(Prisma.sql`SELECT * FROM "ArchiveObjectOperation" WHERE "id" = ${candidate.id}::uuid FOR UPDATE`), op = rows[0];
    await assertActor(tx);
    if (!op || op.phase !== "REVIEW_REQUIRED" || op.leaseToken !== candidate.leaseToken || op.resultRef !== candidate.resultRef || op.sha256 !== candidate.sha256 || op.sizeBytes !== candidate.sizeBytes || (job?.status === "PROCESSING" && job.leaseUntil && job.leaseUntil > new Date()) || await tx.archiveJob.count({ where: { status: "READY", resultRef: op.resultRef } })) throw fenced();
    const evidence = { version: 1, operationId: op.id, archiveJobId: op.archiveJobId, resultRef: op.resultRef, sizeBytes: op.sizeBytes.toString(), sha256: op.sha256!, etag, providerWriteIdleConfirmed: true, reasonSha256: createHash("sha256").update(reason.trim()).digest("hex") };
    const existing = await tx.archiveRecoveryReceipt.findUnique({ where: { operationId } });
    if (existing && (existing.sha256 !== storageCommitFingerprint(existing.evidence) || storageCommitFingerprint(existing.evidence) !== storageCommitFingerprint(evidence))) throw new AppError(409, "ARCHIVE_REVIEW_UNPROVEN", "Kurtarma teknik kanıtı uyuşmuyor.");
    if (!existing) await tx.archiveRecoveryReceipt.create({ data: { operationId, evidence, sha256: storageCommitFingerprint(evidence) } });
    await tx.archiveObjectOperation.update({ where: { id: op.id }, data: { providerWriteCompleted: true, etag, phase: "CLEANUP_REQUIRED", leaseUntil: new Date(0), nextAttemptAt: new Date(), errorCode: null } });
    await createActivityAudit({ userId: actorId, spaceId: job?.spaceId, action: "ARCHIVE_RECOVERY_CONFIRMED", objectType: "archive", objectId: op.archiveJobId, reason: reason.trim(), metadata: { operationId } }, tx);
  });
}
