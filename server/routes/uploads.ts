import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { assertNotReservedPath } from "../dms/storage.js";
import { AppError, conflict, notFound } from "../lib/errors.js";
import { Permission } from "../lib/permissions.js";
import { assertAllowedFilename, normalizeRelativePath } from "../lib/path.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { requireSpacePermission } from "../services/access.js";
import { createActivityAudit, writeAudit } from "../services/audit.js";
import { getEffectiveSystemSettings } from "../services/settings.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { assertStorageCapacity, lockStorageSpaces } from "../services/storage-operations.js";

const createUploadSchema = z.object({
  spaceId: z.string().uuid(),
  directory: z.string().max(1800).default(""),
  filename: z.string().min(1).max(255),
  fileSize: z.coerce.bigint().positive(),
  lastModified: z.coerce.bigint().nonnegative(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  conflictStrategy: z.enum(["FAIL", "REPLACE"]).default("FAIL"),
}).strict();
const uploadParams = z.object({ id: z.string().uuid() });
const chunkParams = z.object({ id: z.string().uuid(), index: z.coerce.number().int().min(1).max(10000) });

function serializeUploadSession<T extends { fileSize: bigint; uploadedBytes: bigint; lastModified: bigint }>(upload: T) {
  return {
    ...upload,
    fileSize: upload.fileSize.toString(),
    uploadedBytes: upload.uploadedBytes.toString(),
    lastModified: upload.lastModified.toString(),
  };
}

export async function uploadRoutes(app: FastifyInstance, config: AppConfig, nextcloud: NextcloudClient) {
  app.post("/api/uploads", { preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: 120, timeWindow: "1 hour" } } }, async (request, reply) => {
    const auth = request.auth!;
    const body = createUploadSchema.parse(request.body);
    const settings = await getEffectiveSystemSettings(config);
    assertAllowedFilename(body.filename);
    const access = await requireSpacePermission(body.spaceId, auth.userId, Permission.UPLOAD);
    if (body.fileSize > BigInt(settings.maxUploadSizeBytes)) {
      throw new AppError(413, "FILE_TOO_LARGE", "Dosya izin verilen en büyük boyutu aşıyor.");
    }
    const directory = normalizeRelativePath(body.directory);
    assertNotReservedPath(directory);
    const targetPath = [directory, body.filename].filter(Boolean).join("/");

    const resumable = await prisma.uploadSession.findFirst({
      where: {
        userId: auth.userId,
        spaceId: body.spaceId,
        targetPath,
        fingerprint: body.fingerprint,
        status: { in: ["PENDING", "UPLOADING", "PAUSED", "FINALIZING", "FAILED"] },
        expiresAt: { gt: new Date() },
      },
      orderBy: { updatedAt: "desc" },
    });
    if (resumable) {
      await writeAudit(request, { spaceId: body.spaceId, action: "UPLOAD_SESSION_REUSED", objectType: "upload", objectId: resumable.id, objectName: resumable.filename, metadata: { uploadedBytes: resumable.uploadedBytes.toString() } });
      return { ...serializeUploadSession(resumable), resumable: true };
    }

    const activeUploadCount = await prisma.uploadSession.count({
      where: { userId: auth.userId, OR: [{ status: { in: ["PENDING", "UPLOADING", "PAUSED"] }, expiresAt: { gt: new Date() } }, { status: "FINALIZING" }] },
    });
    if (activeUploadCount >= settings.maxConcurrentUploads) {
      throw new AppError(429, "UPLOAD_CONCURRENCY_LIMIT", `Aynı anda en fazla ${settings.maxConcurrentUploads} yükleme sürdürebilirsiniz. Devam eden bir yüklemeyi tamamlayın veya iptal edin.`);
    }

    const existingEntries = await nextcloud.listFiles(access.space.nextcloudMountPoint!, directory);
    if (existingEntries.some((entry) => entry.name.normalize("NFC") === body.filename.normalize("NFC")) && body.conflictStrategy === "FAIL") {
      throw conflict("FILE_EXISTS", "Bu dosya zaten mevcut.", { options: ["REPLACE", "RENAME", "CANCEL"] });
    }

    const upload = await prisma.$transaction(async (tx) => {
      const [current] = await lockStorageSpaces(tx, [body.spaceId]);
      if (!current || current.closedAt || current.deletedAt) throw new AppError(409, "SPACE_CLOSED", "Ortak alan kapalıdır.");
      await assertStorageCapacity(tx, current, body.fileSize);
      return tx.uploadSession.create({
      data: {
        userId: auth.userId,
        spaceId: body.spaceId,
        targetPath,
        filename: body.filename,
        fileSize: body.fileSize,
        lastModified: body.lastModified,
        fingerprint: body.fingerprint,
        conflictStrategy: body.conflictStrategy,
        nextcloudUploadId: `filehub-${randomUUID()}`,
        chunkSize: config.UPLOAD_CHUNK_SIZE_BYTES,
        expiresAt: new Date(Date.now() + 23 * 60 * 60_000),
      },
      });
    });
    try {
      await nextcloud.createUpload(upload.nextcloudUploadId, access.space.nextcloudMountPoint!, targetPath);
      const active = await prisma.uploadSession.update({ where: { id: upload.id }, data: { status: "UPLOADING" } });
      await writeAudit(request, { spaceId: body.spaceId, action: "UPLOAD_STARTED", objectType: "upload", objectId: upload.id, objectName: body.filename, metadata: { targetPath, fileSize: body.fileSize.toString() } });
      return reply.code(201).send({ ...serializeUploadSession(active), resumable: false });
    } catch (error) {
      await prisma.uploadSession.update({ where: { id: upload.id }, data: { status: "FAILED", retryCount: { increment: 1 } } });
      await writeAudit(request, { spaceId: body.spaceId, action: "UPLOAD_FAILED", objectType: "upload", objectId: upload.id, objectName: body.filename, outcome: "FAILED", metadata: { code: error instanceof AppError ? error.code : "UNEXPECTED" } });
      throw error;
    }
  });

  app.put("/api/uploads/:id/chunks/:index", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id, index } = chunkParams.parse(request.params);
    const auth = request.auth!;
    const upload = await prisma.uploadSession.findFirst({ where: { id, userId: auth.userId }, include: { space: true } });
    if (!upload) throw notFound("Upload oturumu bulunamadı.");
    await requireSpacePermission(upload.spaceId, auth.userId, Permission.UPLOAD);
    if (upload.expiresAt <= new Date()) throw new AppError(410, "UPLOAD_EXPIRED", "Upload oturumunun süresi doldu.");
    if (upload.status !== "UPLOADING") throw conflict("UPLOAD_NOT_ACTIVE", "Upload şu anda aktif değil.");
    if (index !== upload.nextChunk) throw conflict("CHUNK_OUT_OF_ORDER", "Beklenmeyen upload parçası.", { expected: upload.nextChunk });
    const contentLength = Number(request.headers["content-length"] ?? 0);
    const remaining = upload.fileSize - upload.uploadedBytes;
    const expected = Number(remaining < BigInt(upload.chunkSize) ? remaining : BigInt(upload.chunkSize));
    if (contentLength !== expected) throw new AppError(400, "CHUNK_SIZE_INVALID", "Upload parça boyutu geçersiz.", { expected });

    await nextcloud.putUploadChunk(
      upload.nextcloudUploadId,
      index,
      upload.fileSize,
      upload.space.nextcloudMountPoint!,
      upload.targetPath,
      request.body as Readable,
      contentLength,
    );
    const updated = await prisma.uploadSession.update({
      where: { id: upload.id },
      data: { uploadedBytes: { increment: BigInt(contentLength) }, nextChunk: { increment: 1 }, retryCount: 0 },
    });
    await writeAudit(request, { spaceId: upload.spaceId, action: "UPLOAD_CHUNK_ACCEPTED", objectType: "upload", objectId: upload.id, objectName: upload.filename, metadata: { index, uploadedBytes: updated.uploadedBytes.toString(), totalBytes: upload.fileSize.toString() } });
    return { uploadedBytes: updated.uploadedBytes.toString(), nextChunk: updated.nextChunk };
  });

  app.post("/api/uploads/:id/complete", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = uploadParams.parse(request.params);
    const auth = request.auth!;
    const upload = await prisma.uploadSession.findFirst({ where: { id, userId: auth.userId }, include: { space: true } });
    if (!upload) throw notFound("Upload oturumu bulunamadı.");
    await requireSpacePermission(upload.spaceId, auth.userId, Permission.UPLOAD);
    if (upload.status === "COMPLETED") return reply.code(204).send();
    if (upload.status === "FINALIZING") throw conflict("UPLOAD_FINALIZING_REVIEW_REQUIRED", "Önceki dosya aktarımının sonucu doğrulanmalı; yüklemeyi yeniden başlatmayın.");
    if (upload.status !== "UPLOADING") throw conflict("UPLOAD_NOT_ACTIVE", "Upload şu anda aktif değil.");
    if (upload.uploadedBytes !== upload.fileSize) throw conflict("UPLOAD_INCOMPLETE", "Dosyanın tüm parçaları henüz yüklenmedi.");
    await nextcloud.finishUpload(upload.nextcloudUploadId, upload.fileSize, upload.space.nextcloudMountPoint!, upload.targetPath, upload.lastModified, upload.conflictStrategy === "REPLACE");
    await prisma.$transaction(async (tx) => {
      await lockStorageSpaces(tx, [upload.spaceId]);
      const completed = await tx.uploadSession.updateMany({ where: { id, status: { not: "COMPLETED" } }, data: { status: "COMPLETED", completedAt: new Date() } });
      if (!completed.count) return;
      await tx.sharedSpace.update({ where: { id: upload.spaceId }, data: { usedBytes: { increment: upload.fileSize } } });
      await createActivityAudit({ userId: auth.userId, spaceId: upload.spaceId, action: "FILE_UPLOADED", objectType: "file", objectId: upload.id, objectName: upload.filename, ipAddress: request.ip, requestId: request.id, metadata: { size: upload.fileSize.toString() } }, tx);
    });
    return reply.code(204).send();
  });

  app.post("/api/uploads/:id/pause", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = uploadParams.parse(request.params);
    const upload = await prisma.uploadSession.findFirst({ where: { id, userId: request.auth!.userId, status: "UPLOADING" } });
    if (!upload) throw notFound("Aktif upload oturumu bulunamadı.");
    const result = await prisma.uploadSession.updateMany({ where: { id, userId: request.auth!.userId, status: "UPLOADING" }, data: { status: "PAUSED" } });
    if (!result.count) throw notFound("Aktif upload oturumu bulunamadı.");
    await writeAudit(request, { spaceId: upload.spaceId, action: "UPLOAD_PAUSED", objectType: "upload", objectId: id, objectName: upload.filename, metadata: { uploadedBytes: upload.uploadedBytes.toString() } });
    return { status: "PAUSED" };
  });

  app.post("/api/uploads/:id/resume", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = uploadParams.parse(request.params);
    const upload = await prisma.uploadSession.findFirst({ where: { id, userId: request.auth!.userId } });
    if (!upload) throw notFound("Upload oturumu bulunamadı.");
    if (upload.expiresAt <= new Date()) throw new AppError(410, "UPLOAD_EXPIRED", "Upload oturumunun süresi doldu.");
    if (!["PENDING", "UPLOADING", "PAUSED", "FAILED"].includes(upload.status)) throw conflict("UPLOAD_NOT_ACTIVE", "Upload tekrar başlatılamaz.");
    const active = await prisma.$transaction(async (tx) => {
      const [space] = await lockStorageSpaces(tx, [upload.spaceId]);
      if (!space || space.closedAt || space.deletedAt) throw new AppError(409, "SPACE_CLOSED", "Ortak alan kapalıdır.");
      await assertStorageCapacity(tx, space, upload.fileSize, id);
      return tx.uploadSession.update({ where: { id }, data: { status: "UPLOADING" } });
    });
    await writeAudit(request, { spaceId: upload.spaceId, action: "UPLOAD_RESUMED", objectType: "upload", objectId: id, objectName: upload.filename, metadata: { uploadedBytes: active.uploadedBytes.toString() } });
    return { status: active.status, uploadedBytes: active.uploadedBytes.toString(), nextChunk: active.nextChunk };
  });

  app.delete("/api/uploads/:id", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = uploadParams.parse(request.params);
    const upload = await prisma.uploadSession.findFirst({ where: { id, userId: request.auth!.userId } });
    if (!upload) throw notFound("Upload oturumu bulunamadı.");
    if (upload.status === "FINALIZING") throw conflict("UPLOAD_FINALIZING_REVIEW_REQUIRED", "Önceki dosya aktarımının sonucu doğrulanmalı; kota rezervasyonu korunuyor.");
    await nextcloud.abortUpload(upload.nextcloudUploadId);
    await prisma.uploadSession.update({ where: { id }, data: { status: "CANCELLED" } });
    await writeAudit(request, { spaceId: upload.spaceId, action: "UPLOAD_CANCELLED", objectType: "upload", objectId: id, objectName: upload.filename, metadata: { uploadedBytes: upload.uploadedBytes.toString() } });
    return reply.code(204).send();
  });
}
