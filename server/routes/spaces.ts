import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { AppError } from "../lib/errors.js";
import { Permission, permissionNames, RolePermissions } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { getSpaceAccess, requireSpacePermission } from "../services/access.js";
import { requireAuth, requireCsrf } from "../services/auth.js";

const spaceParams = z.object({ id: z.string().uuid() });
const createSpaceSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
  visibility: z.enum(["PRIVATE", "COMPANY_PUBLIC"]).default("PRIVATE"),
  quotaBytes: z.coerce.bigint().positive(),
}).strict();
const addMemberSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(["VIEWER", "CONTRIBUTOR", "EDITOR", "MANAGER", "CUSTOM"]),
  permissions: z.number().int().min(0).max(RolePermissions.MANAGER).optional(),
}).strict();

function serializeSpace<T extends { quotaBytes: bigint; usedBytes: bigint }>(space: T) {
  return { ...space, quotaBytes: space.quotaBytes.toString(), usedBytes: space.usedBytes.toString() };
}

function mountPointFor(name: string, id: string): string {
  const normalized = Array.from(name.normalize("NFKC"))
    .map((character) => character === "/" || character === "\\" || character.charCodeAt(0) <= 31 ? " " : character)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return `${normalized.slice(0, 90)} — ${id.slice(0, 8)}`;
}

export async function spaceRoutes(app: FastifyInstance, config: AppConfig, nextcloud: NextcloudClient) {
  app.get("/api/spaces", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const spaces = await prisma.sharedSpace.findMany({
      where: {
        deletedAt: null,
        provisioningStatus: "ACTIVE",
        OR: auth.role === "ADMIN" ? undefined : [
          { ownerId: auth.userId },
          { visibility: "COMPANY_PUBLIC" },
          { members: { some: { userId: auth.userId } } },
        ],
      },
      include: { _count: { select: { members: true } }, owner: { select: { displayName: true } } },
      orderBy: { updatedAt: "desc" },
    });
    return spaces.map((space) => serializeSpace(space));
  });

  app.post("/api/spaces", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const auth = request.auth!;
    const body = createSpaceSchema.parse(request.body);
    const [owner, spaceCount] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: auth.userId } }),
      prisma.sharedSpace.count({ where: { ownerId: auth.userId, deletedAt: null } }),
    ]);
    if (spaceCount >= config.MAX_SHARED_SPACES_PER_USER) {
      throw new AppError(422, "SPACE_LIMIT_REACHED", "Ortak alan oluşturma limitine ulaştınız.");
    }
    if (body.quotaBytes > owner.quotaBytes) {
      throw new AppError(422, "QUOTA_EXCEEDED", "Ortak alan kotası kullanıcı kotanızı aşamaz.");
    }

    const space = await prisma.sharedSpace.create({
      data: {
        ownerId: auth.userId,
        name: body.name,
        description: body.description,
        visibility: body.visibility,
        quotaBytes: body.quotaBytes,
      },
    });

    try {
      const folder = await nextcloud.createGroupFolder(mountPointFor(body.name, space.id), body.quotaBytes);
      const active = await prisma.sharedSpace.update({
        where: { id: space.id },
        data: {
          provisioningStatus: "ACTIVE",
          nextcloudFolderId: folder.id,
          nextcloudMountPoint: folder.mountPoint,
        },
      });
      await prisma.activityLog.create({
        data: { userId: auth.userId, spaceId: space.id, action: "SPACE_CREATED", objectType: "space", objectId: space.id, objectName: space.name, ipAddress: request.ip, requestId: request.id },
      });
      return reply.code(201).send(serializeSpace(active));
    } catch (error) {
      await prisma.sharedSpace.update({
        where: { id: space.id },
        data: { provisioningStatus: "FAILED", provisioningError: error instanceof Error ? error.message.slice(0, 500) : "unknown" },
      });
      throw error;
    }
  });

  app.get("/api/spaces/:id", { preHandler: [requireAuth] }, async (request) => {
    const { id } = spaceParams.parse(request.params);
    const { space, permissions } = await getSpaceAccess(id, request.auth!.userId, request.auth!.role);
    return { ...serializeSpace(space), permissions: permissionNames(permissions) };
  });

  app.get("/api/spaces/:id/members", { preHandler: [requireAuth] }, async (request) => {
    const { id } = spaceParams.parse(request.params);
    await requireSpacePermission(id, request.auth!.userId, request.auth!.role, Permission.MANAGE);
    return prisma.spaceMember.findMany({
      where: { spaceId: id },
      include: { user: { select: { id: true, username: true, displayName: true, email: true, status: true } } },
      orderBy: { user: { displayName: "asc" } },
    });
  });

  app.post("/api/spaces/:id/members", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = spaceParams.parse(request.params);
    const auth = request.auth!;
    await requireSpacePermission(id, auth.userId, auth.role, Permission.MANAGE);
    const body = addMemberSchema.parse(request.body);
    const permissions = body.role === "CUSTOM" ? (body.permissions ?? 0) : RolePermissions[body.role];
    const member = await prisma.spaceMember.upsert({
      where: { spaceId_userId: { spaceId: id, userId: body.userId } },
      create: { spaceId: id, userId: body.userId, role: body.role, permissions },
      update: { role: body.role, permissions },
    });
    await prisma.activityLog.create({
      data: { userId: auth.userId, spaceId: id, action: "SPACE_MEMBER_ADDED", objectType: "user", objectId: body.userId, ipAddress: request.ip, requestId: request.id, metadata: { role: body.role, permissions } },
    });
    return reply.code(201).send(member);
  });
}
