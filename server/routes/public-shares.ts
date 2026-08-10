import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Permission } from "../lib/permissions.js";
import { normalizeRelativePath } from "../lib/path.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { requireSpacePermission } from "../services/access.js";
import { requireAuth, requireCsrf } from "../services/auth.js";

const paramsSchema = z.object({ id: z.string().uuid() });
const createShareSchema = z.object({
  path: z.string().max(2048).default(""),
  password: z.string().min(10).max(128).optional(),
  expiresOn: z.string().date().optional(),
  allowDownload: z.boolean().default(true),
  allowUpload: z.boolean().default(false),
}).strict();

export async function publicShareRoutes(app: FastifyInstance, nextcloud: NextcloudClient) {
  app.post("/api/spaces/:id/public-shares", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = paramsSchema.parse(request.params);
    const body = createShareSchema.parse(request.body);
    const access = await requireSpacePermission(id, request.auth!.userId, request.auth!.role, Permission.MANAGE);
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
    return reply.code(201).send({ id: record.id, url: created.url, expiresAt: record.expiresAt });
  });
}

