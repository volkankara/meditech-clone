import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { AppError } from "../lib/errors.js";
import { hasPermission, Permission, permissionNames, RolePermissions } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { getSpaceAccess, hasCoreFullAccess, requireSpaceOwner } from "../services/access.js";
import { auditedActorVisibilityWhere, writeAudit } from "../services/audit.js";
import { ensurePersonalSpace } from "../services/intake.js";
import { assertSpaceAllowance, getSpaceAllowance, provisionSpace, reconcileSpace, serializeSpaceAccess } from "../services/spaces.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { hasActiveSpaceStorage, lockStorageSpaces } from "../services/storage-operations.js";

const spaceParams = z.object({ id: z.string().uuid() });
const createSpaceSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
  visibility: z.enum(["PRIVATE", "COMPANY_PUBLIC"]).default("PRIVATE"),
  quotaBytes: z.coerce.bigint().positive(),
}).strict();
const addMemberSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(["VIEWER", "CONTRIBUTOR", "EDITOR", "REVIEWER", "MANAGER", "CUSTOM"]),
  permissions: z.number().int().min(0).max(RolePermissions.MANAGER).optional(),
}).strict();
const updateMemberSchema = addMemberSchema.omit({ userId: true });
const memberParams = z.object({ id: z.string().uuid(), userId: z.string().uuid() });
const updateSpaceSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  visibility: z.enum(["PRIVATE", "COMPANY_PUBLIC"]).optional(),
  quotaBytes: z.coerce.bigint().positive().optional(),
}).strict().refine((value) => Object.values(value).some((item) => item !== undefined), "En az bir alan güncellenmelidir.");
const transferOwnerSchema = z.object({ userId: z.string().uuid() }).strict();
const candidateQuery = z.object({ query: z.string().trim().max(120).default("") });
const activityQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().uuid().optional(),
  action: z.string().trim().max(80).optional(),
  userId: z.string().uuid().optional(),
  outcome: z.enum(["SUCCESS", "DENIED", "FAILED"]).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

function serializeSpace<T extends { quotaBytes: bigint; usedBytes: bigint }>(space: T) {
  return { ...space, quotaBytes: space.quotaBytes.toString(), usedBytes: space.usedBytes.toString() };
}

function permissionsFor(body: z.infer<typeof updateMemberSchema>): number {
  const permissions = body.role === "CUSTOM" ? (body.permissions ?? 0) : RolePermissions[body.role];
  if (!hasPermission(permissions, Permission.VIEW)) {
    throw new AppError(422, "VIEW_PERMISSION_REQUIRED", "Ortak alan üyesine en az görüntüleme izni verilmelidir.");
  }
  return permissions;
}

export async function spaceRoutes(app: FastifyInstance, config: AppConfig, nextcloud: NextcloudClient) {
  app.get("/api/spaces", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const protectedSystemAdmin = await hasCoreFullAccess(auth.userId);
    const spaces = await prisma.sharedSpace.findMany({
      where: protectedSystemAdmin ? { deletedAt: null } : {
        deletedAt: null,
        OR: [
          { ownerId: auth.userId },
          { provisioningStatus: "ACTIVE", closedAt: null, visibility: "COMPANY_PUBLIC" },
          { provisioningStatus: "ACTIVE", closedAt: null, members: { some: { userId: auth.userId } } },
        ],
      },
      include: { _count: { select: { members: true } }, owner: { select: { displayName: true } }, members: { where: { userId: auth.userId }, select: { permissions: true } } },
      orderBy: { updatedAt: "desc" },
    });
    // Belge Merkezi ve yükleme ekranları, listede açık izin adlarına ihtiyaç duyar.
    return spaces.map(({ members, ...space }) => ({ ...serializeSpace(space), ...(protectedSystemAdmin
      ? { permissions: permissionNames(RolePermissions.OWNER), isOwner: true,
          membershipAccess: serializeSpaceAccess(space, members[0]?.permissions ?? null, auth.userId) }
      : serializeSpaceAccess(space, members[0]?.permissions ?? null, auth.userId)) }));
  });

  app.post("/api/spaces", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const auth = request.auth!;
    const body = createSpaceSchema.parse(request.body);
    assertSpaceAllowance(await getSpaceAllowance(config, auth.userId), body.quotaBytes);
    const result = await provisionSpace(nextcloud, { ownerId: auth.userId, name: body.name, description: body.description, visibility: body.visibility, quotaBytes: body.quotaBytes });
    if (!result.ok) {
      await writeAudit(request, { spaceId: result.space.id, action: "SPACE_PROVISIONING_FAILED", objectType: "space", objectId: result.space.id, objectName: result.space.name, outcome: "FAILED", metadata: { errorCode: result.errorCode } });
      throw result.error;
    }
    await writeAudit(request, { spaceId: result.space.id, action: "SPACE_CREATED", objectType: "space", objectId: result.space.id, objectName: result.space.name, metadata: { visibility: result.space.visibility, quotaBytes: result.space.quotaBytes.toString() } });
    return reply.code(201).send(serializeSpace(result.space));
  });

  app.post("/api/spaces/:id/reconcile", {
    preHandler: [requireAuth, requireCsrf],
    config: { rateLimit: { max: 10, timeWindow: "1 hour" } },
  }, async (request) => {
    const { id } = spaceParams.parse(request.params);
    const space = await requireSpaceOwner(id, request.auth!.userId, { allowClosed: true, allowNonActive: true });
    if (space.provisioningStatus === "ACTIVE") throw new AppError(422, "SPACE_ALREADY_ACTIVE", "Ortak alan dosya servisine zaten bağlıdır.");
    if (space.provisioningStatus === "DELETING") throw new AppError(409, "SPACE_DELETING", "Silinmekte olan ortak alan yeniden hazırlanamaz.");
    const result = await reconcileSpace(nextcloud, space);
    if (!result.ok) {
      await writeAudit(request, { spaceId: id, action: "SPACE_PROVISIONING_FAILED", objectType: "space", objectId: id, objectName: space.name, outcome: "FAILED", metadata: { errorCode: result.errorCode } });
      throw result.error;
    }
    await writeAudit(request, { spaceId: id, action: "SPACE_PROVISIONING_RECOVERED", objectType: "space", objectId: id, objectName: space.name, metadata: { previousStatus: space.provisioningStatus } });
    return serializeSpace(result.space);
  });

  app.get("/api/spaces/:id", { preHandler: [requireAuth] }, async (request) => {
    const { id } = spaceParams.parse(request.params);
    const { space, permissions, isOwner } = await getSpaceAccess(id, request.auth!.userId);
    const activityCount30d = await prisma.activityLog.count({
      where: { spaceId: id, createdAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60_000) }, AND: [auditedActorVisibilityWhere()] },
    });
    const usagePercent = space.quotaBytes > 0n ? Math.min(100, Number((space.usedBytes * 10_000n) / space.quotaBytes) / 100) : 0;
    return { ...serializeSpace(space), permissions: permissionNames(permissions), isOwner, usagePercent, activityCount30d };
  });

  app.patch("/api/spaces/:id", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = spaceParams.parse(request.params);
    const body = updateSpaceSchema.parse(request.body);
    const current = await requireSpaceOwner(id, request.auth!.userId);
    if (body.quotaBytes !== undefined && body.quotaBytes < current.usedBytes) {
      throw new AppError(422, "QUOTA_BELOW_USAGE", "Kota, kullanılan alan miktarından düşük olamaz.");
    }
    if (body.quotaBytes !== undefined && body.quotaBytes !== current.quotaBytes) {
      const [owner, otherSpaces] = await Promise.all([
        prisma.user.findUniqueOrThrow({ where: { id: current.ownerId }, select: { quotaBytes: true } }),
        prisma.sharedSpace.aggregate({ where: { ownerId: current.ownerId, deletedAt: null, id: { not: id } }, _sum: { quotaBytes: true } }),
      ]);
      if ((otherSpaces._sum.quotaBytes ?? 0n) + body.quotaBytes > owner.quotaBytes) {
        throw new AppError(422, "QUOTA_EXCEEDED", "Yeni alan kotası kullanıcı kotanızın kalan kısmını aşıyor.", { fields: { quotaBytes: ["Diğer ortak alanlara ayrılan kotayı düşürün veya daha düşük bir değer girin."] } });
      }
      if (current.nextcloudFolderId === null) throw new AppError(409, "SPACE_NOT_PROVISIONED", "Ortak alan dosya servisine henüz bağlanmadı.");
    }
    const updated = await prisma.$transaction(async (tx) => {
      const [locked] = await lockStorageSpaces(tx, [id]);
      if (!locked || locked.deletedAt || locked.closedAt) throw new AppError(409, "SPACE_CLOSED", "Ortak alan kapalıdır.");
      if (body.quotaBytes !== undefined && body.quotaBytes !== locked.quotaBytes) {
        if (await hasActiveSpaceStorage(tx, id) || await tx.uploadSession.count({ where: { spaceId: id, status: { in: ["PENDING", "UPLOADING", "PAUSED", "FINALIZING"] } } })) throw new AppError(409, "SPACE_STORAGE_BUSY", "Dosya işlemi veya kurtarma sürerken alan kotası değiştirilemez.");
        if (body.quotaBytes < locked.usedBytes) throw new AppError(422, "QUOTA_BELOW_USAGE", "Kota, kullanılan alan miktarından düşük olamaz.");
        if (locked.nextcloudFolderId === null) throw new AppError(409, "SPACE_NOT_PROVISIONED", "Ortak alan dosya servisine henüz bağlanmadı.");
        await nextcloud.updateGroupFolderQuota(locked.nextcloudFolderId, body.quotaBytes, AbortSignal.timeout(30_000));
      }
      return tx.sharedSpace.update({ where: { id }, data: body });
    }, { timeout: 35_000 });
    await writeAudit(request, {
      spaceId: id,
      action: "SPACE_UPDATED",
      objectType: "space",
      objectId: id,
      objectName: updated.name,
      metadata: {
        previous: { name: current.name, description: current.description, visibility: current.visibility, quotaBytes: current.quotaBytes.toString() },
        next: { name: updated.name, description: updated.description, visibility: updated.visibility, quotaBytes: updated.quotaBytes.toString() },
      },
    });
    return serializeSpace(updated);
  });

  app.post("/api/spaces/:id/close", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = spaceParams.parse(request.params);
    const space = await requireSpaceOwner(id, request.auth!.userId);
    if (await prisma.uploadSession.count({ where: { spaceId: id, status: "FINALIZING" } })) throw new AppError(409, "SPACE_STORAGE_BUSY", "Sonucu belirsiz dosya aktarımı doğrulanmadan alan kapatılamaz.");
    const [shares, uploads] = await Promise.all([
      prisma.publicShare.findMany({ where: { spaceId: id, status: "ACTIVE" }, select: { id: true, nextcloudShareId: true } }),
      prisma.uploadSession.findMany({ where: { spaceId: id, status: { in: ["PENDING", "UPLOADING", "PAUSED", "FAILED"] } }, select: { id: true, nextcloudUploadId: true } }),
    ]);
    for (const share of shares) {
      await nextcloud.revokePublicShare(share.nextcloudShareId);
      await prisma.publicShare.update({ where: { id: share.id }, data: { status: "REVOKED", revokedAt: new Date() } });
    }
    await Promise.allSettled(uploads.map((upload) => nextcloud.abortUpload(upload.nextcloudUploadId)));
    const now = new Date();
    await prisma.$transaction([
      prisma.sharedSpace.update({ where: { id }, data: { closedAt: now } }),
      prisma.uploadSession.updateMany({ where: { spaceId: id, status: { in: ["PENDING", "UPLOADING", "PAUSED", "FAILED"] } }, data: { status: "CANCELLED" } }),
      prisma.archiveJob.updateMany({ where: { spaceId: id, status: { in: ["QUEUED", "PROCESSING"] } }, data: { status: "CANCELLED", completedAt: now } }),
    ]);
    await writeAudit(request, { spaceId: id, action: "SPACE_CLOSED", objectType: "space", objectId: id, objectName: space.name, metadata: { sharesRevoked: shares.length, uploadsCancelled: uploads.length } });
    return { closedAt: now.toISOString() };
  });

  app.post("/api/spaces/:id/reopen", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = spaceParams.parse(request.params);
    const space = await requireSpaceOwner(id, request.auth!.userId, { allowClosed: true });
    if (!space.closedAt) throw new AppError(422, "SPACE_NOT_CLOSED", "Ortak alan zaten açıktır.");
    const updated = await prisma.sharedSpace.update({ where: { id }, data: { closedAt: null } });
    await writeAudit(request, { spaceId: id, action: "SPACE_REOPENED", objectType: "space", objectId: id, objectName: space.name, metadata: { previousClosedAt: space.closedAt.toISOString() } });
    return serializeSpace(updated);
  });

  app.get("/api/spaces/:id/activity", { preHandler: [requireAuth] }, async (request) => {
    const { id } = spaceParams.parse(request.params);
    await getSpaceAccess(id, request.auth!.userId);
    const query = activityQuery.parse(request.query);
    const items = await prisma.activityLog.findMany({
      where: {
        spaceId: id,
        action: query.action,
        userId: query.userId,
        outcome: query.outcome,
        createdAt: query.from || query.to ? { gte: query.from, lte: query.to } : undefined,
        AND: [auditedActorVisibilityWhere()],
      },
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: { user: { select: { id: true, username: true, displayName: true } } },
    });
    const hasMore = items.length > query.limit;
    const page = hasMore ? items.slice(0, query.limit) : items;
    return { items: page, nextCursor: hasMore ? page.at(-1)!.id : null };
  });

  app.get("/api/spaces/:id/usage", { preHandler: [requireAuth] }, async (request) => {
    const { id } = spaceParams.parse(request.params);
    const { space } = await getSpaceAccess(id, request.auth!.userId);
    if (space.closedAt) throw new AppError(409, "SPACE_CLOSED", "Kapalı ortak alanın depolama kullanımı yenilenemez.");
    const pending = await hasActiveSpaceStorage(prisma, id);
    const usage = pending ? null : await nextcloud.getStorageUsage(space.nextcloudMountPoint!, AbortSignal.timeout(30_000));
    const updated = await prisma.$transaction(async (tx) => {
      const [current] = await lockStorageSpaces(tx, [id]);
      if (!current) throw new AppError(404, "SPACE_NOT_FOUND", "Ortak alan bulunamadı.");
      // A physical listing includes uncommitted PUT/MOVE bytes. Preserve the committed counter
      // until recovery finishes, and discard any listing older than an intervening SQL write.
      if (!usage || current.updatedAt.getTime() !== space.updatedAt.getTime() || await hasActiveSpaceStorage(tx, id)) return current;
      return tx.sharedSpace.update({ where: { id }, data: { usedBytes: usage.usedBytes } });
    });
    const usagePercent = updated.quotaBytes > 0n ? Math.min(100, Number((updated.usedBytes * 10_000n) / updated.quotaBytes) / 100) : 0;
    return {
      usedBytes: updated.usedBytes.toString(),
      quotaBytes: updated.quotaBytes.toString(),
      availableBytes: (updated.quotaBytes - updated.usedBytes > 0n ? updated.quotaBytes - updated.usedBytes : 0n).toString(),
      usagePercent,
    };
  });

  app.get("/api/spaces/:id/member-candidates", { preHandler: [requireAuth] }, async (request) => {
    const { id } = spaceParams.parse(request.params);
    const { query } = candidateQuery.parse(request.query);
    const space = await requireSpaceOwner(id, request.auth!.userId);
    return prisma.user.findMany({
      where: {
        status: "ACTIVE",
        id: { not: space.ownerId },
        memberships: { none: { spaceId: id } },
        ...(query ? { OR: [
          { displayName: { contains: query, mode: "insensitive" } },
          { username: { contains: query, mode: "insensitive" } },
          { email: { contains: query, mode: "insensitive" } },
        ] } : {}),
      },
      take: 30,
      orderBy: { displayName: "asc" },
      select: { id: true, username: true, displayName: true, email: true },
    });
  });

  app.get("/api/spaces/:id/members", { preHandler: [requireAuth] }, async (request) => {
    const { id } = spaceParams.parse(request.params);
    await requireSpaceOwner(id, request.auth!.userId);
    return prisma.spaceMember.findMany({
      where: { spaceId: id },
      include: { user: { select: { id: true, username: true, displayName: true, email: true, status: true } } },
      orderBy: { user: { displayName: "asc" } },
    });
  });

  app.post("/api/spaces/:id/members", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = spaceParams.parse(request.params);
    const auth = request.auth!;
    await requireSpaceOwner(id, auth.userId);
    const body = addMemberSchema.parse(request.body);
    const target = await prisma.user.findFirst({ where: { id: body.userId, status: "ACTIVE" } });
    if (!target) throw new AppError(404, "USER_NOT_FOUND", "Etkin kullanıcı bulunamadı.");
    const space = await prisma.sharedSpace.findUniqueOrThrow({ where: { id } });
    if (space.ownerId === body.userId) throw new AppError(422, "OWNER_ALREADY_HAS_ACCESS", "Alan sahibi ayrıca üye olarak eklenemez.");
    if (space.kind === "PERSONAL") throw new AppError(403, "PERSONAL_SPACE_MEMBERS_FORBIDDEN", "Kişisel alan yalnızca sahibine açıktır; üye eklenemez veya değiştirilemez.");
    const previous = await prisma.spaceMember.findUnique({ where: { spaceId_userId: { spaceId: id, userId: body.userId } } });
    const permissions = permissionsFor(body);
    const member = await prisma.spaceMember.upsert({
      where: { spaceId_userId: { spaceId: id, userId: body.userId } },
      create: { spaceId: id, userId: body.userId, role: body.role, permissions },
      update: { role: body.role, permissions },
    });
    await writeAudit(request, {
      spaceId: id,
      action: previous ? "SPACE_MEMBER_UPDATED" : "SPACE_MEMBER_ADDED",
      objectType: "user",
      objectId: body.userId,
      objectName: target.displayName,
      metadata: { previous: previous ? { role: previous.role, permissions: previous.permissions } : null, next: { role: body.role, permissions } },
    });
    // Departman ortak alanına eklenen çalışan için yalnız kendisinin eriştiği kişisel belge alanı açılır (en iyi çaba).
    if (!previous && space.kind === "SHARED" && space.department) {
      await ensurePersonalSpace(nextcloud, config, request, space.department, target.id).catch((error) => {
        request.log.warn({ err: error, spaceId: id, userId: target.id }, "personal space provisioning skipped");
      });
    }
    return reply.code(previous ? 200 : 201).send(member);
  });

  app.patch("/api/spaces/:id/members/:userId", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id, userId } = memberParams.parse(request.params);
    await requireSpaceOwner(id, request.auth!.userId);
    const body = updateMemberSchema.parse(request.body);
    const previous = await prisma.spaceMember.findUnique({ where: { spaceId_userId: { spaceId: id, userId } }, include: { user: true } });
    if (!previous) throw new AppError(404, "MEMBER_NOT_FOUND", "Ortak alan üyesi bulunamadı.");
    const permissions = permissionsFor(body);
    const member = await prisma.spaceMember.update({ where: { spaceId_userId: { spaceId: id, userId } }, data: { role: body.role, permissions } });
    await writeAudit(request, {
      spaceId: id,
      action: "SPACE_MEMBER_UPDATED",
      objectType: "user",
      objectId: userId,
      objectName: previous.user.displayName,
      metadata: { previous: { role: previous.role, permissions: previous.permissions }, next: { role: body.role, permissions } },
    });
    return member;
  });

  app.delete("/api/spaces/:id/members/:userId", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id, userId } = memberParams.parse(request.params);
    await requireSpaceOwner(id, request.auth!.userId);
    const member = await prisma.spaceMember.findUnique({ where: { spaceId_userId: { spaceId: id, userId } }, include: { user: true } });
    if (!member) throw new AppError(404, "MEMBER_NOT_FOUND", "Ortak alan üyesi bulunamadı.");
    await prisma.spaceMember.delete({ where: { spaceId_userId: { spaceId: id, userId } } });
    await writeAudit(request, {
      spaceId: id,
      action: "SPACE_MEMBER_REMOVED",
      objectType: "user",
      objectId: userId,
      objectName: member.user.displayName,
      metadata: { previous: { role: member.role, permissions: member.permissions } },
    });
    return reply.code(204).send();
  });

  app.post("/api/spaces/:id/transfer-owner", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = spaceParams.parse(request.params);
    const { userId } = transferOwnerSchema.parse(request.body);
    const space = await requireSpaceOwner(id, request.auth!.userId);
    const target = await prisma.user.findFirst({ where: { id: userId, status: "ACTIVE" } });
    if (!target) throw new AppError(404, "USER_NOT_FOUND", "Sahiplik devredilecek etkin kullanıcı bulunamadı.");
    if (target.id === space.ownerId) throw new AppError(422, "ALREADY_OWNER", "Seçilen kullanıcı zaten alan sahibi.");
    const targetAllocatedQuota = await prisma.sharedSpace.aggregate({ where: { ownerId: target.id, deletedAt: null }, _sum: { quotaBytes: true } });
    if ((targetAllocatedQuota._sum.quotaBytes ?? 0n) + space.quotaBytes > target.quotaBytes) {
      throw new AppError(422, "TARGET_QUOTA_EXCEEDED", "Yeni sahibin kullanılabilir kullanıcı kotası bu ortak alan için yeterli değil.");
    }
    await prisma.$transaction([
      prisma.spaceMember.deleteMany({ where: { spaceId: id, userId: target.id } }),
      prisma.spaceMember.upsert({
        where: { spaceId_userId: { spaceId: id, userId: space.ownerId } },
        create: { spaceId: id, userId: space.ownerId, role: "MANAGER", permissions: RolePermissions.MANAGER },
        update: { role: "MANAGER", permissions: RolePermissions.MANAGER },
      }),
      prisma.sharedSpace.update({ where: { id }, data: { ownerId: target.id } }),
    ]);
    await writeAudit(request, {
      spaceId: id,
      action: "SPACE_OWNERSHIP_TRANSFERRED",
      objectType: "space",
      objectId: id,
      objectName: space.name,
      metadata: { previousOwnerId: space.ownerId, nextOwnerId: target.id, nextOwnerName: target.displayName },
    });
    return { owner: { id: target.id, username: target.username, displayName: target.displayName } };
  });
}
