import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { assertNotReservedPath } from "../dms/storage.js";
import { AppError } from "../lib/errors.js";
import { Permission } from "../lib/permissions.js";
import { normalizeRelativePath } from "../lib/path.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { requireSpacePermission } from "../services/access.js";
import { writeAudit } from "../services/audit.js";
import { getEffectiveSystemSettings } from "../services/settings.js";
import { requireAuth, requireCsrf } from "../services/auth.js";

const paramsSchema = z.object({ id: z.string().uuid() });
const shareParamsSchema = z.object({ id: z.string().uuid(), shareId: z.string().uuid() });
const createShareSchema = z.object({
  path: z.string().max(2048).default(""),
  password: z.string().min(10).max(128).optional(),
  expiresOn: z.string().date().optional(),
  allowDownload: z.boolean().default(true),
  allowUpload: z.boolean().default(false),
}).strict().superRefine((value, context) => {
  if (!value.expiresOn) return;
  const expiration = new Date(`${value.expiresOn}T23:59:59Z`);
  if (expiration <= new Date()) context.addIssue({ code: "custom", path: ["expiresOn"], message: "Son kullanma tarihi gelecekte olmalıdır." });
});

export async function publicShareRoutes(app: FastifyInstance, config: AppConfig, nextcloud: NextcloudClient) {
  app.get("/api/spaces/:id/public-shares", { preHandler: [requireAuth] }, async (request) => {
    const { id } = paramsSchema.parse(request.params);
    await requireSpacePermission(id, request.auth!.userId, Permission.SHARE);
    return prisma.publicShare.findMany({
      where: { spaceId: id },
      orderBy: { createdAt: "desc" },
      select: { id: true, path: true, tokenHint: true, allowDownload: true, allowUpload: true, passwordRequired: true, status: true, expiresAt: true, createdAt: true, revokedAt: true, createdBy: { select: { id: true, displayName: true } } },
    });
  });

  app.post("/api/spaces/:id/public-shares", { preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: 30, timeWindow: "1 hour" } } }, async (request, reply) => {
    const { id } = paramsSchema.parse(request.params);
    const body = createShareSchema.parse(request.body);
    if (!(await getEffectiveSystemSettings(config)).publicSharingEnabled) {
      throw new AppError(403, "PUBLIC_SHARING_DISABLED", "Sistem politikası dış paylaşım bağlantılarını devre dışı bırakmış.");
    }
    const access = await requireSpacePermission(id, request.auth!.userId, Permission.SHARE);
    assertNotReservedPath(normalizeRelativePath(body.path));
    const created = await nextcloud.createPublicShare({
      mountPoint: access.space.nextcloudMountPoint!,
      path: normalizeRelativePath(body.path),
      password: body.password,
      expiresOn: body.expiresOn,
      allowUpload: body.allowUpload,
      allowDownload: body.allowDownload,
    });
    const record = await prisma.publicShare.create({
      data: {
        spaceId: id,
        createdById: request.auth!.userId,
        path: normalizeRelativePath(body.path),
        nextcloudShareId: created.id,
        tokenHint: created.token.slice(0, 6),
        passwordRequired: Boolean(body.password),
        allowDownload: body.allowDownload,
        allowUpload: body.allowUpload,
        expiresAt: body.expiresOn ? new Date(`${body.expiresOn}T23:59:59Z`) : null,
      },
    });
    await writeAudit(request, {
      spaceId: id,
      action: "PUBLIC_SHARE_CREATED",
      objectType: "share",
      objectId: record.id,
      objectName: record.path || "/",
      metadata: { allowDownload: record.allowDownload, allowUpload: record.allowUpload, passwordRequired: record.passwordRequired, expiresAt: record.expiresAt?.toISOString() ?? null },
    });
    return reply.code(201).send({ id: record.id, url: created.url, expiresAt: record.expiresAt });
  });

  app.delete("/api/spaces/:id/public-shares/:shareId", { preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (request, reply) => {
    const { id, shareId } = shareParamsSchema.parse(request.params);
    await requireSpacePermission(id, request.auth!.userId, Permission.SHARE);
    const share = await prisma.publicShare.findFirst({ where: { id: shareId, spaceId: id, status: "ACTIVE" } });
    if (!share) return reply.code(404).send({ error: { code: "SHARE_NOT_FOUND", message: "Etkin paylaşım bağlantısı bulunamadı.", requestId: request.id } });
    await nextcloud.revokePublicShare(share.nextcloudShareId);
    await prisma.publicShare.update({ where: { id: share.id }, data: { status: "REVOKED", revokedAt: new Date() } });
    await writeAudit(request, { spaceId: id, action: "PUBLIC_SHARE_REVOKED", objectType: "share", objectId: share.id, objectName: share.path || "/" });
    return reply.code(204).send();
  });
}
