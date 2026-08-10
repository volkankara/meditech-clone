import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { AppError, conflict, notFound } from "../lib/errors.js";
import { Permission } from "../lib/permissions.js";
import { assertAllowedFilename, normalizeRelativePath } from "../lib/path.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { requireSpacePermission } from "../services/access.js";
import { requireAuth, requireCsrf } from "../services/auth.js";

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

export async function uploadRoutes(app: FastifyInstance, config: AppConfig, nextcloud: NextcloudClient) {
  app.post("/api/uploads", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const auth = request.auth!;
    const body = createUploadSchema.parse(request.body);
    assertAllowedFilename(body.filename);
    const access = await requireSpacePermission(body.spaceId, auth.userId, auth.role, Permission.UPLOAD);
    if (body.fileSize > BigInt(config.MAX_UPLOAD_SIZE_BYTES)) {
      throw new AppError(413, "FILE_TOO_LARGE", "Dosya izin verilen en büyük boyutu aşıyor.");
    }
    const directory = normalizeRelativePath(body.directory);
    const targetPath = [directory, body.filename].filter(Boolean).join("/");

    const resumable = await prisma.uploadSession.findFirst({
      where: {
        userId: auth.userId,
        spaceId: body.spaceId,
        targetPath,
        fingerprint: body.fingerprint,
        status: { in: ["PENDING", "UPLOADING", "PAUSED", "FAILED"] },
        expiresAt: { gt: new Date() },
      },
      orderBy: { updatedAt: "desc" },
    });
    if (resumable) return { ...resumable, fileSize: resumable.fileSize.toString(), uploadedBytes: resumable.uploadedBytes.toString(), resumable: true };

    const activeBytes = await prisma.uploadSession.aggregate({
      where: { spaceId: body.spaceId, status: { in: ["PENDING", "UPLOADING", "PAUSED"] } },
      _sum: { fileSize: true },
    });
    if (access.space.usedBytes + (activeBytes._sum.fileSize ?? 0n) + body.fileSize > access.space.quotaBytes) {
      throw new AppError(422, "SPACE_QUOTA_EXCEEDED", "Ortak alanın kullanılabilir alanı yetersiz.");
    }

    const existingEntries = await nextcloud.listFiles(access.space.nextcloudMountPoint!, directory);
    if (existingEntries.some((entry) => entry.name.normalize("NFC") === body.filename.normalize("NFC")) && body.conflictStrategy === "FAIL") {
      throw conflict("FILE_EXISTS", "Bu dosya zaten mevcut.", { options: ["REPLACE", "RENAME", "CANCEL"] });
    }

    const upload = await prisma.uploadSession.create({
      data: {
        userId: auth.userId,
        spaceId: body.spaceId,
        targetPath,
        filename: body.filename,
        fileSize: body.fileSize,
        lastModified: body.lastModified,
        fingerprint: body.fingerprint,
        nextcloudUploadId: `filehub-${randomUUID()}`,
        chunkSize: config.UPLOAD_CHUNK_SIZE_BYTES,
        expiresAt: new Date(Date.now() + 23 * 60 * 60_000),
      },
    });
    try {
      await nextcloud.createUpload(upload.nextcloudUploadId, access.space.nextcloudMountPoint!, targetPath);
      const active = await prisma.uploadSession.update({ where: { id: upload.id }, data: { status: "UPLOADING" } });
      return reply.code(201).send({ ...active, fileSize: active.fileSize.toString(), uploadedBytes: active.uploadedBytes.toString(), resumable: false });
    } catch (error) {
      await prisma.uploadSession.update({ where: { id: upload.id }, data: { status: "FAILED", retryCount: { increment: 1 } } });
      throw error;
    }
  });

  app.put("/api/uploads/:id/chunks/:index", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id, index } = chunkParams.parse(request.params);
    const auth = request.auth!;
    const upload = await prisma.uploadSession.findFirst({ where: { id, userId: auth.userId }, include: { space: true } });
    if (!upload) throw notFound("Upload oturumu bulunamadı.");
    await requireSpacePermission(upload.spaceId, auth.userId, auth.role, Permission.UPLOAD);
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
    return { uploadedBytes: updated.uploadedBytes.toString(), nextChunk: updated.nextChunk };
  });

  app.post("/api/uploads/:id/complete", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = uploadParams.parse(request.params);
    const auth = request.auth!;
    const upload = await prisma.uploadSession.findFirst({ where: { id, userId: auth.userId }, include: { space: true } });
    if (!upload) throw notFound("Upload oturumu bulunamadı.");
    await requireSpacePermission(upload.spaceId, auth.userId, auth.role, Permission.UPLOAD);
    if (upload.uploadedBytes !== upload.fileSize) throw conflict("UPLOAD_INCOMPLETE", "Dosyanın tüm parçaları henüz yüklenmedi.");
    await nextcloud.finishUpload(upload.nextcloudUploadId, upload.fileSize, upload.space.nextcloudMountPoint!, upload.targetPath, upload.lastModified, true);
    await prisma.$transaction([
      prisma.uploadSession.update({ where: { id }, data: { status: "COMPLETED", completedAt: new Date() } }),
      prisma.sharedSpace.update({ where: { id: upload.spaceId }, data: { usedBytes: { increment: upload.fileSize } } }),
      prisma.activityLog.create({ data: { userId: auth.userId, spaceId: upload.spaceId, action: "FILE_UPLOADED", objectType: "file", objectId: upload.id, objectName: upload.filename, ipAddress: request.ip, requestId: request.id, metadata: { size: upload.fileSize.toString() } } }),
    ]);
    return reply.code(204).send();
  });

  app.post("/api/uploads/:id/pause", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = uploadParams.parse(request.params);
    const result = await prisma.uploadSession.updateMany({ where: { id, userId: request.auth!.userId, status: "UPLOADING" }, data: { status: "PAUSED" } });
    if (!result.count) throw notFound("Aktif upload oturumu bulunamadı.");
    return { status: "PAUSED" };
  });

  app.post("/api/uploads/:id/resume", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = uploadParams.parse(request.params);
    const upload = await prisma.uploadSession.findFirst({ where: { id, userId: request.auth!.userId } });
    if (!upload) throw notFound("Upload oturumu bulunamadı.");
    if (upload.expiresAt <= new Date()) throw new AppError(410, "UPLOAD_EXPIRED", "Upload oturumunun süresi doldu.");
    const active = await prisma.uploadSession.update({ where: { id }, data: { status: "UPLOADING" } });
    return { status: active.status, uploadedBytes: active.uploadedBytes.toString(), nextChunk: active.nextChunk };
  });

  app.delete("/api/uploads/:id", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = uploadParams.parse(request.params);
    const upload = await prisma.uploadSession.findFirst({ where: { id, userId: request.auth!.userId } });
    if (!upload) throw notFound("Upload oturumu bulunamadı.");
    await nextcloud.abortUpload(upload.nextcloudUploadId);
    await prisma.uploadSession.update({ where: { id }, data: { status: "CANCELLED" } });
    return reply.code(204).send();
  });
}
