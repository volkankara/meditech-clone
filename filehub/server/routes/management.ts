import type { FastifyInstance, FastifyRequest } from "fastify";
import { Readable } from "node:stream";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { hashPassword, randomToken, sha256 } from "../lib/crypto.js";
import { AppError, conflict, notFound } from "../lib/errors.js";
import { normalizeIdentifier } from "../lib/identifiers.js";
import { securePasswordSchema } from "../lib/validation.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { requireSpaceOwner } from "../services/access.js";
import { archivePublicView } from "../dms/archive.js";
import { storageCommitFingerprint } from "../dms/storage-commit-receipt.js";
import { assertArchiveManifest } from "../services/archive-documents.js";
import type { ArchiveWorker } from "../services/archives.js";
import { archiveDeadlineMs, assertArchiveArtifact, cancelArchiveJob } from "../services/archive-operations.js";
import { auditedActorVisibilityWhere, auditEntry, createActivityAudit, writeAudit } from "../services/audit.js";
import { requireAuth, requireCsrf, requireRecentAuthentication, resolveSession } from "../services/auth.js";
import { getEffectiveSystemSettings, settingKeys } from "../services/settings.js";

const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(80) });
const userParams = z.object({ id: z.string().uuid() });
const archiveParams = z.object({ id: z.string().uuid() });
const adminActivityQuery = z.object({
  limit: z.coerce.number().int().min(1).max(5000).default(100),
  cursor: z.string().uuid().optional(),
  action: z.string().trim().max(80).optional(),
  userId: z.string().uuid().optional(),
  spaceId: z.string().uuid().optional(),
  outcome: z.enum(["SUCCESS", "DENIED", "FAILED"]).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
const createUserSchema = z.object({
  username: z.string().trim().min(2).max(64).regex(/^[\p{L}\p{N}._-]+$/u, "Kullanıcı adı yalnız harf, sayı, nokta, tire ve alt çizgi içerebilir."),
  displayName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254).optional(),
  password: securePasswordSchema,
  role: z.enum(["USER", "SYSTEM_ADMIN"]).default("USER"),
  quotaBytes: z.coerce.bigint().min(1024n ** 3n).max(1024n ** 4n).optional(),
}).strict();
const updateUserSchema = z.object({
  role: z.enum(["USER", "SYSTEM_ADMIN"]).optional(),
  status: z.enum(["ACTIVE", "DISABLED"]).optional(),
  quotaBytes: z.coerce.bigint().positive().optional(),
}).strict().refine((value) => value.role !== undefined || value.status !== undefined || value.quotaBytes !== undefined, "En az bir alan güncellenmelidir.");
const systemSettingsSchema = z.object({
  sessionTtlHours: z.coerce.number().int().min(1).max(168),
  maxUploadSizeBytes: z.coerce.bigint().min(5n * 1024n ** 2n).max(100n * 1024n ** 3n),
  maxConcurrentUploads: z.coerce.number().int().min(1).max(10),
  maxSharedSpacesPerUser: z.coerce.number().int().min(1).max(100),
  defaultUserQuotaBytes: z.coerce.bigint().min(1024n ** 3n).max(1024n ** 4n),
  archiveEnabled: z.boolean(),
  publicSharingEnabled: z.boolean(),
  separationOfDuties: z.boolean().default(true),
  aiClassification: z.boolean().default(true),
  storageWarningPercent: z.coerce.number().int().min(1).max(98),
  storageCriticalPercent: z.coerce.number().int().min(2).max(99),
}).strict().refine((value) => value.storageWarningPercent < value.storageCriticalPercent, {
  message: "Uyarı eşiği kritik eşikten düşük olmalıdır.",
  path: ["storageCriticalPercent"],
});

async function requireAdmin(request: FastifyRequest) {
  await requireAuth(request);
  if (request.auth!.role !== "SYSTEM_ADMIN") throw new AppError(403, "SYSTEM_ADMIN_REQUIRED", "Bu işlem için sistem yöneticisi yetkisi gerekiyor.");
}

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

function managedUserView<T extends { quotaBytes: bigint; erpUserId?: string | null; erpTenantId?: string | null }>(user: T) {
  const { erpUserId, erpTenantId, ...safe } = user;
  return { ...safe, erpManaged: Boolean(erpUserId || erpTenantId), quotaBytes: user.quotaBytes.toString() };
}

export async function managementRoutes(app: FastifyInstance, config: AppConfig, nextcloud: NextcloudClient, archiveWorker: ArchiveWorker) {
  const requireStepUp = (request: FastifyRequest) => requireRecentAuthentication(request, config);
  app.get("/api/activity", { preHandler: [requireAuth] }, async (request) => {
    const { limit } = listQuery.parse(request.query);
    const auth = request.auth!;
    return prisma.activityLog.findMany({
      where: {
        AND: [auditedActorVisibilityWhere()],
        OR: [
          { userId: auth.userId },
          { space: { ownerId: auth.userId } },
          { space: { members: { some: { userId: auth.userId } } } },
          { space: { visibility: "COMPANY_PUBLIC" } },
        ],
      },
      take: limit,
      orderBy: { createdAt: "desc" },
      include: {
        user: { select: { id: true, displayName: true } },
        space: { select: { id: true, name: true } },
      },
    });
  });

  app.get("/api/admin/activity", { preHandler: [requireAdmin] }, async (request) => {
    const query = adminActivityQuery.parse(request.query);
    const items = await prisma.activityLog.findMany({
      where: {
        AND: [auditedActorVisibilityWhere()],
        action: query.action,
        userId: query.userId,
        spaceId: query.spaceId,
        outcome: query.outcome,
        createdAt: query.from || query.to ? { gte: query.from, lte: query.to } : undefined,
      },
      take: Math.min(query.limit, 200) + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: {
        user: { select: { id: true, username: true, displayName: true } },
        space: { select: { id: true, name: true } },
      },
    });
    const pageLimit = Math.min(query.limit, 200);
    const hasMore = items.length > pageLimit;
    const page = hasMore ? items.slice(0, pageLimit) : items;
    return { items: page, nextCursor: hasMore ? page.at(-1)!.id : null };
  });

  app.get("/api/admin/activity/export", {
    preHandler: [requireAdmin, requireStepUp],
    config: { rateLimit: { max: 10, timeWindow: "1 hour" } },
  }, async (request, reply) => {
    const query = adminActivityQuery.parse(request.query);
    const items = await prisma.activityLog.findMany({
      where: {
        AND: [auditedActorVisibilityWhere()],
        action: query.action,
        userId: query.userId,
        spaceId: query.spaceId,
        outcome: query.outcome,
        createdAt: query.from || query.to ? { gte: query.from, lte: query.to } : undefined,
      },
      take: query.limit,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: {
        user: { select: { username: true, displayName: true } },
        space: { select: { name: true } },
      },
    });
    const header = ["id", "zaman", "sonuc", "eylem", "aktor", "kullanici_adi", "rol", "ortak_alan", "nesne_turu", "nesne_id", "nesne_adi", "belge_surumu", "onceki_durum", "yeni_durum", "gerekce", "vekalet_veren_id", "ip", "istek_id", "metadata"];
    const rows = items.map((item) => [
      item.id, item.createdAt.toISOString(), item.outcome, item.action, item.user?.displayName, item.user?.username, item.actorRole,
      item.space?.name, item.objectType, item.objectId, item.objectName, item.documentVersion, item.previousStatus, item.nextStatus, item.reason, item.onBehalfOfUserId,
      item.ipAddress, item.requestId,
      item.metadata ? JSON.stringify(item.metadata) : "",
    ].map(csvCell).join(","));
    await writeAudit(request, { action: "AUDIT_EXPORTED", objectType: "audit", objectName: "Yönetim denetim kaydı CSV", metadata: { recordCount: items.length, filters: { action: query.action, userId: query.userId, spaceId: query.spaceId, outcome: query.outcome, from: query.from?.toISOString(), to: query.to?.toISOString() } } });
    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="buray-file-hub-audit-${new Date().toISOString().slice(0, 10)}.csv"`);
    return `\uFEFF${header.map(csvCell).join(",")}\n${rows.join("\n")}`;
  });

  app.get("/api/archives", { preHandler: [requireAuth] }, async (request) => {
    const { limit } = listQuery.parse(request.query);
    const auth = request.auth!;
    const jobs = await prisma.archiveJob.findMany({
      where: { OR: [{ requestedById: auth.userId }, { space: { ownerId: auth.userId } }] },
      take: limit,
      orderBy: { createdAt: "desc" },
      include: {
        space: { select: { id: true, name: true } },
        requestedBy: { select: { id: true, displayName: true } },
      },
    });
    return jobs.map(archivePublicView);
  });

  app.post("/api/spaces/:id/archives", {
    preHandler: [requireAuth, requireCsrf],
    config: { rateLimit: { max: 10, timeWindow: "1 hour" } },
  }, async (request, reply) => {
    const { id } = archiveParams.parse(request.params);
    const space = await requireSpaceOwner(id, request.auth!.userId);
    const settings = await getEffectiveSystemSettings(config);
    if (!settings.archiveEnabled) throw new AppError(403, "ARCHIVE_DISABLED", "Arşiv oluşturma sistem yöneticisi tarafından kapatılmış.");
    const activeJob = await prisma.archiveJob.findFirst({ where: { spaceId: id, status: { in: ["QUEUED", "PROCESSING"] } }, select: { id: true } });
    if (activeJob) throw conflict("ARCHIVE_ALREADY_ACTIVE", "Bu ortak alan için devam eden bir arşiv işi zaten var.", { archiveId: activeJob.id });
    const usage = await nextcloud.getStorageUsage(space.nextcloudMountPoint!);
    if (usage.usedBytes > BigInt(config.ARCHIVE_MAX_SIZE_BYTES)) {
      throw new AppError(413, "ARCHIVE_TOO_LARGE", "Ortak alan arşiv boyutu sistem sınırını aşıyor.");
    }
    const job = await prisma.$transaction(async (tx) => {
      const created = await tx.archiveJob.create({ data: { spaceId: id, requestedById: request.auth!.userId } });
      await createActivityAudit(auditEntry(request, { spaceId: id, action: "ARCHIVE_REQUESTED", objectType: "archive", objectId: created.id, objectName: space.name, metadata: { estimatedBytes: usage.usedBytes.toString() } }), tx);
      return created;
    });
    archiveWorker.wake();
    return reply.code(202).send(archivePublicView(job));
  });

  app.get("/api/archives/:id/download", { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = archiveParams.parse(request.params);
    const job = await prisma.archiveJob.findFirst({
      where: { id, OR: [{ requestedById: request.auth!.userId }, { space: { ownerId: request.auth!.userId } }] },
      include: { space: { select: { id: true, name: true } } },
    });
    if (!job) throw notFound("Arşiv işi bulunamadı.");
    if (job.status !== "READY" || !job.resultRef) throw conflict("ARCHIVE_NOT_READY", "Arşiv henüz indirilmeye hazır değil.");
    if (job.expiresAt && job.expiresAt <= new Date()) throw new AppError(410, "ARCHIVE_EXPIRED", "Arşivin indirme süresi dolmuş.");
    await assertArchiveManifest(job.dmsManifest, job.spaceId, request.auth!.userId, config, request);
    const controller = new AbortController(), abort = () => controller.abort();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(archiveDeadlineMs)]);
    const release = () => { request.raw.off("aborted", abort); reply.raw.off("close", abort); };
    request.raw.once("aborted", abort); reply.raw.once("close", abort);
    let response: Response | undefined;
    try {
      const etag = await assertArchiveArtifact(nextcloud, job, signal);
      // Hash verification may take time: session, state and document grants must still be current.
      request.auth = await resolveSession(request, config); await requireAuth(request);
      const fresh = await prisma.archiveJob.findFirst({ where: { id, status: "READY", resultRef: job.resultRef, sizeBytes: job.sizeBytes,
        OR: [{ requestedById: request.auth!.userId }, { space: { ownerId: request.auth!.userId } }] } });
      if (!fresh || storageCommitFingerprint(fresh.dmsManifest) !== storageCommitFingerprint(job.dmsManifest)) throw conflict("ARCHIVE_NOT_READY", "Arşiv indirme sırasında değişti veya iptal edildi.");
      if (fresh.expiresAt && fresh.expiresAt <= new Date()) throw new AppError(410, "ARCHIVE_EXPIRED", "Arşivin indirme süresi dolmuş.");
      await assertArchiveManifest(fresh.dmsManifest, fresh.spaceId, request.auth!.userId, config, request);
      response = await nextcloud.downloadServiceFile(job.resultRef, signal, etag);
      if (response.headers.get("etag") !== etag) throw conflict("ARCHIVE_OBJECT_CHANGED", "Arşiv dosyası indirme sırasında değişti.");
      const filename = `${job.space.name.replace(/["\r\n/\\]/g, "_")}.zip`;
      reply.header("Content-Type", "application/zip");
      reply.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
      const contentLength = response.headers.get("content-length");
      if (contentLength) reply.header("Content-Length", contentLength);
      await writeAudit(request, { spaceId: job.spaceId, action: "ARCHIVE_DOWNLOADED", objectType: "archive", objectId: job.id, objectName: job.space.name, metadata: { sizeBytes: job.sizeBytes?.toString() ?? contentLength } });
      if (!response.body) { release(); return reply.code(204).send(); }
      const stream = Readable.fromWeb(response.body as import("node:stream/web").ReadableStream);
      stream.once("close", release);
      return reply.send(stream);
    } catch (error) {
      abort(); await response?.body?.cancel().catch(() => undefined); release(); throw error;
    }
  });

  app.delete("/api/archives/:id", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = archiveParams.parse(request.params);
    const job = await prisma.archiveJob.findFirst({
      where: { id, OR: [{ requestedById: request.auth!.userId }, { space: { ownerId: request.auth!.userId } }] },
      select: { id: true },
    });
    if (!job) throw notFound("Arşiv işi bulunamadı.");
    // Persist cancellation, audit and cleanup intent before any physical file mutation.
    await cancelArchiveJob(request, id);
    archiveWorker.wake();
    return reply.code(204).send();
  });

  app.get("/api/admin/users", { preHandler: [requireAdmin] }, async () => {
    const users = await prisma.user.findMany({
      orderBy: { displayName: "asc" },
      select: {
        id: true,
        username: true,
        email: true,
        displayName: true,
        role: true,
        erpUserId: true,
        erpTenantId: true,
        deletedAt: true,
        status: true,
        quotaBytes: true,
        mustChangePassword: true,
        passwordResetPending: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { ownedSpaces: true, memberships: true } },
      },
    });
    return users.map(managedUserView);
  });

  app.get("/api/admin/users/:id", { preHandler: [requireAdmin] }, async (request) => {
    const { id } = userParams.parse(request.params);
    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        username: true,
        email: true,
        displayName: true,
        role: true,
        erpUserId: true,
        erpTenantId: true,
        deletedAt: true,
        status: true,
        quotaBytes: true,
        mustChangePassword: true,
        passwordResetPending: true,
        failedLoginCount: true,
        lockedUntil: true,
        passwordChangedAt: true,
        createdAt: true,
        updatedAt: true,
        sessions: {
          orderBy: { createdAt: "desc" },
          take: 20,
          select: { id: true, ipAddress: true, userAgent: true, createdAt: true, lastSeenAt: true, expiresAt: true, revokedAt: true },
        },
        ownedSpaces: {
          where: { deletedAt: null },
          orderBy: { name: "asc" },
          select: { id: true, name: true, visibility: true, provisioningStatus: true, quotaBytes: true, usedBytes: true },
        },
        memberships: {
          orderBy: { createdAt: "desc" },
          select: { id: true, role: true, permissions: true, createdAt: true, space: { select: { id: true, name: true, visibility: true, provisioningStatus: true } } },
        },
        passwordResetTokens: {
          orderBy: { createdAt: "desc" },
          take: 10,
          select: { id: true, createdAt: true, expiresAt: true, usedAt: true, revokedAt: true, createdBy: { select: { id: true, displayName: true } } },
        },
      },
    });
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "Kullanıcı bulunamadı.");
    const activity = await prisma.activityLog.findMany({
      where: { AND: [auditedActorVisibilityWhere()], OR: [{ userId: id }, { objectType: "user", objectId: id }] },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: { id: true, action: true, objectType: true, objectName: true, outcome: true, createdAt: true, user: { select: { id: true, displayName: true } } },
    });
    return {
      ...managedUserView(user),
      ownedSpaces: user.ownedSpaces.map((space) => ({ ...space, quotaBytes: space.quotaBytes.toString(), usedBytes: space.usedBytes.toString() })),
      activity,
    };
  });

  app.post("/api/admin/users", { preHandler: [requireAdmin, requireCsrf, requireStepUp], config: { rateLimit: { max: 30, timeWindow: "1 hour" } } }, async (request, reply) => {
    const body = createUserSchema.parse(request.body);
    const settings = await getEffectiveSystemSettings(config);
    const username = normalizeIdentifier(body.username);
    const email = body.email ? normalizeIdentifier(body.email) : undefined;
    const existing = await prisma.user.findFirst({ where: { OR: [{ username }, ...(email ? [{ email }] : [])] }, select: { username: true, email: true } });
    if (existing) {
      const fields: Record<string, string[]> = {};
      if (existing.username === username) fields.username = ["Bu kullanıcı adı başka bir hesapta kullanılıyor."];
      if (email && existing.email?.toLocaleLowerCase("en-US") === email) fields.email = ["Bu e-posta adresi başka bir hesapta kullanılıyor."];
      throw new AppError(409, "USER_EXISTS", "Kullanıcı bilgileri mevcut bir hesapla çakışıyor.", { fields });
    }
    if (username === "fyodor.dostoyevski" && body.role !== "SYSTEM_ADMIN") throw new AppError(403, "PROTECTED_SYSTEM_ADMIN", "Korunan sistem yöneticisi hesabının yönetici yetkisi kaldırılamaz.");
    const passwordHash = await hashPassword(body.password);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          username,
          email,
          displayName: body.displayName,
          role: body.role,
          quotaBytes: body.quotaBytes ?? BigInt(settings.defaultUserQuotaBytes),
          passwordHash,
          mustChangePassword: true,
        },
        select: { id: true, username: true, email: true, displayName: true, role: true, status: true, quotaBytes: true, mustChangePassword: true, passwordResetPending: true, createdAt: true },
      });
      await createActivityAudit({ userId: request.auth!.userId, action: "USER_CREATED", objectType: "user", objectId: created.id, objectName: created.displayName, ipAddress: request.ip, requestId: request.id }, tx);
      return created;
    });
    return reply.code(201).send(managedUserView(user));
  });

  app.patch("/api/admin/users/:id", { preHandler: [requireAdmin, requireCsrf, requireStepUp], config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (request) => {
    const { id } = userParams.parse(request.params);
    const body = updateUserSchema.parse(request.body);
    if (id === request.auth!.userId && (body.status === "DISABLED" || body.role === "USER")) {
      throw new AppError(422, "SELF_LOCKOUT", "Kendi yönetici hesabınızı devre dışı bırakamaz veya yetkisini düşüremezsiniz.");
    }
    const user = await prisma.$transaction(async (tx) => {
      // Shared with deletion: two administrators cannot concurrently remove the last active administrator.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(67492810::bigint)`;
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const target = await tx.user.findUnique({ where: { id } });
      if (!target) throw new AppError(404, "USER_NOT_FOUND", "Kullanıcı bulunamadı.");
      if (target.username === "fyodor.dostoyevski" && (body.role === "USER" || body.status === "DISABLED")) throw new AppError(403, "PROTECTED_SYSTEM_ADMIN", "Korunan sistem yöneticisi hesabı pasifleştirilemez veya yetkisi düşürülemez.");
      if (target.deletedAt) throw new AppError(410, "USER_DELETED", "Güvenli silinmiş kullanıcı yeniden etkinleştirilemez veya değiştirilemez.");
      if (target.role === "SYSTEM_ADMIN" && target.status === "ACTIVE" && (body.status === "DISABLED" || body.role === "USER")) {
        if (await tx.user.count({ where: { role: "SYSTEM_ADMIN", status: "ACTIVE", deletedAt: null } }) <= 1) throw new AppError(422, "LAST_SYSTEM_ADMIN", "Son aktif sistem yöneticisinin yetkisi kaldırılamaz veya hesabı devre dışı bırakılamaz.");
      }
      const updated = await tx.user.update({ where: { id }, data: { ...body, ...(body.status === "DISABLED" ? { passwordResetPending: false } : {}) },
        select: { id: true, username: true, email: true, displayName: true, role: true, status: true, quotaBytes: true, mustChangePassword: true, passwordResetPending: true, erpUserId: true, erpTenantId: true, deletedAt: true, createdAt: true, updatedAt: true } });
      if (body.status === "DISABLED") {
        const now = new Date();
        await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } });
        await tx.passwordResetToken.updateMany({ where: { userId: id, usedAt: null, revokedAt: null }, data: { revokedAt: now } });
      }
      await createActivityAudit({ userId: request.auth!.userId, action: "USER_UPDATED", objectType: "user", objectId: id, objectName: updated.displayName, ipAddress: request.ip, requestId: request.id, metadata: { ...body, quotaBytes: body.quotaBytes?.toString() } }, tx);
      return updated;
    });
    return managedUserView(user);
  });

  app.post("/api/admin/users/:id/password-reset", {
    preHandler: [requireAdmin, requireCsrf, requireStepUp],
    config: { rateLimit: { max: 20, timeWindow: "1 hour" } },
  }, async (request) => {
    const { id } = userParams.parse(request.params);
    if (id === request.auth!.userId) {
      throw new AppError(422, "SELF_PASSWORD_RESET", "Kendi parolanızı hesap güvenliği ekranından değiştirmelisiniz.");
    }
    const resetToken = randomToken(32);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 15 * 60_000);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const target = await tx.user.findUnique({ where: { id } });
      if (!target || target.status !== "ACTIVE" || target.deletedAt) throw new AppError(404, "USER_NOT_FOUND", "Etkin kullanıcı bulunamadı.");
      // Read after the row lock: a concurrent ERP link cannot be overwritten by a local reset.
      if (target.erpUserId || target.erpTenantId) throw new AppError(422, "ERP_PASSWORD_MANAGED", "ERP bağlantılı hesabın parolası ERP üzerinden yönetilir.");
      await tx.passwordResetToken.updateMany({ where: { userId: id, usedAt: null, revokedAt: null }, data: { revokedAt: now } });
      await tx.passwordResetToken.create({ data: { userId: id, createdById: request.auth!.userId, tokenHash: sha256(resetToken), expiresAt } });
      await tx.user.update({ where: { id }, data: { passwordResetPending: true, mustChangePassword: false, failedLoginCount: 0, lockedUntil: null } });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } });
      await createActivityAudit({ userId: request.auth!.userId, action: "USER_PASSWORD_RESET_REQUESTED", objectType: "user", objectId: id, objectName: target.displayName, ipAddress: request.ip, requestId: request.id, metadata: { sessionsRevoked: true, expiresAt: expiresAt.toISOString(), delivery: "out_of_band" } }, tx);
    });
    return { resetToken, expiresAt: expiresAt.toISOString() };
  });

  app.delete("/api/admin/users/:id", { preHandler: [requireAdmin, requireCsrf, requireStepUp], config: { rateLimit: { max: 30, timeWindow: "1 hour" } } }, async (request, reply) => {
    const { id } = userParams.parse(request.params);
    if (id === request.auth!.userId) throw new AppError(422, "SELF_DELETE", "Kendi sistem yöneticisi hesabınızı silemezsiniz.");
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(67492810::bigint)`;
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const target = await tx.user.findUnique({ where: { id }, include: { ownedSpaces: { where: { deletedAt: null }, select: { id: true, name: true } } } });
      if (!target) throw new AppError(404, "USER_NOT_FOUND", "Kullanıcı bulunamadı.");
      if (target.username === "fyodor.dostoyevski") throw new AppError(403, "PROTECTED_SYSTEM_ADMIN", "Korunan sistem yöneticisi hesabı silinemez.");
      if (target.deletedAt) return;
      if (target.ownedSpaces.length) throw new AppError(409, "OWNED_SPACES_EXIST", "Kullanıcı silinmeden önce sahip olduğu ortak alanlar başka bir kullanıcıya devredilmelidir.", { spaces: target.ownedSpaces });
      if (target.role === "SYSTEM_ADMIN" && target.status === "ACTIVE" && await tx.user.count({ where: { role: "SYSTEM_ADMIN", status: "ACTIVE", deletedAt: null } }) <= 1) throw new AppError(422, "LAST_SYSTEM_ADMIN", "Son aktif sistem yöneticisi silinemez.");
      const redactedName = `${target.displayName.slice(0, 109)} (Silindi)`, deletedAt = new Date();
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: deletedAt } });
      await tx.passwordResetToken.updateMany({ where: { userId: id, usedAt: null, revokedAt: null }, data: { revokedAt: deletedAt } });
      await tx.spaceMember.deleteMany({ where: { userId: id } });
      // Keep UUID, username, ERP bindings, quota and referenced document/audit history; never hard-delete or purge.
      await tx.user.update({ where: { id }, data: { status: "DISABLED", role: "USER", email: null, displayName: redactedName, mustChangePassword: false, passwordResetPending: false, deletedAt } });
      await createActivityAudit({ userId: request.auth!.userId, action: "USER_SAFELY_DELETED", objectType: "user", objectId: id, objectName: target.displayName, ipAddress: request.ip, requestId: request.id, metadata: { physicalDelete: false, personalDataRedacted: true } }, tx);
    });
    return reply.code(204).send();
  });

  app.get("/api/system/status", { preHandler: [requireAdmin] }, async () => {
    let database = "online";
    let fileService = "online";
    try { await prisma.$queryRaw`SELECT 1`; } catch { database = "offline"; }
    try { await nextcloud.ping(); } catch { fileService = "offline"; }
    const [users, spaces, activeUploads, sessions] = await Promise.all([
      prisma.user.count({ where: { status: "ACTIVE", deletedAt: null } }),
      prisma.sharedSpace.count({ where: { deletedAt: null, provisioningStatus: "ACTIVE" } }),
      prisma.uploadSession.count({ where: { status: { in: ["PENDING", "UPLOADING", "PAUSED", "FINALIZING"] } } }),
      prisma.session.count({ where: { revokedAt: null, expiresAt: { gt: new Date() } } }),
    ]);
    return {
      status: database === "online" && fileService === "online" ? "operational" : "degraded",
      services: { api: "online", database, fileService },
      counts: { users, spaces, activeUploads, sessions },
      uptimeSeconds: Math.floor(process.uptime()),
      environment: config.NODE_ENV,
      checkedAt: new Date().toISOString(),
    };
  });

  app.get("/api/admin/settings", { preHandler: [requireAdmin] }, async () => getEffectiveSystemSettings(config));

  app.patch("/api/admin/settings", { preHandler: [requireAdmin, requireCsrf, requireStepUp] }, async (request) => {
    const body = systemSettingsSchema.parse(request.body);
    const previous = await getEffectiveSystemSettings(config);
    const values: Record<(typeof settingKeys)[number], string | number | boolean> = {
      sessionTtlHours: body.sessionTtlHours,
      maxUploadSizeBytes: body.maxUploadSizeBytes.toString(),
      maxConcurrentUploads: body.maxConcurrentUploads,
      maxSharedSpacesPerUser: body.maxSharedSpacesPerUser,
      defaultUserQuotaBytes: body.defaultUserQuotaBytes.toString(),
      archiveEnabled: body.archiveEnabled,
      publicSharingEnabled: body.publicSharingEnabled,
      separationOfDuties: body.separationOfDuties,
      aiClassification: body.aiClassification,
      storageWarningPercent: body.storageWarningPercent,
      storageCriticalPercent: body.storageCriticalPercent,
    };
    await prisma.$transaction(async (tx) => {
      for (const key of settingKeys) await tx.systemSetting.upsert({
        where: { key },
        create: { key, value: values[key], updatedBy: request.auth!.userId },
        update: { value: values[key], updatedBy: request.auth!.userId },
      });
      await createActivityAudit({
        userId: request.auth!.userId,
        action: "SYSTEM_SETTINGS_UPDATED",
        objectType: "settings",
        objectId: "global",
        ipAddress: request.ip,
        requestId: request.id,
        metadata: { previous, next: values },
      }, tx);
    });
    return getEffectiveSystemSettings(config);
  });

  app.get("/api/settings", { preHandler: [requireAuth] }, async () => ({ ...(await getEffectiveSystemSettings(config)), meditechPortalUrl: config.MEDITECH_PORTAL_URL }));

  app.post("/api/settings/sessions/revoke-others", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const result = await prisma.session.updateMany({
      where: { userId: request.auth!.userId, id: { not: request.auth!.sessionId }, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { revokedSessions: result.count };
  });
}
