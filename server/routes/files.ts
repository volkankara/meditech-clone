import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Permission } from "../lib/permissions.js";
import { assertAllowedFilename, normalizeRelativePath } from "../lib/path.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { requireSpacePermission } from "../services/access.js";
import { requireAuth, requireCsrf } from "../services/auth.js";

const paramsSchema = z.object({ id: z.string().uuid() });
const pathQuery = z.object({ path: z.string().max(2048).default("") });
const folderSchema = z.object({ path: z.string().min(1).max(2048) }).strict();
const moveSchema = z.object({ sourcePath: z.string().min(1).max(2048), destinationPath: z.string().min(1).max(2048) }).strict();
const deleteSchema = z.object({ path: z.string().min(1).max(2048) }).strict();
const downloadQuery = z.object({ path: z.string().min(1).max(2048), disposition: z.enum(["attachment", "inline"]).default("attachment") });
const previewMimeTypes = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain"]);

export async function fileRoutes(app: FastifyInstance, nextcloud: NextcloudClient) {
  app.get("/api/spaces/:id/files", { preHandler: [requireAuth] }, async (request) => {
    const { id } = paramsSchema.parse(request.params);
    const { path } = pathQuery.parse(request.query);
    const access = await requireSpacePermission(id, request.auth!.userId, request.auth!.role, Permission.VIEW);
    return nextcloud.listFiles(access.space.nextcloudMountPoint!, normalizeRelativePath(path));
  });

  app.get("/api/spaces/:id/files/download", { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = paramsSchema.parse(request.params);
    const query = downloadQuery.parse(request.query);
    const access = await requireSpacePermission(id, request.auth!.userId, request.auth!.role, Permission.DOWNLOAD);
    const normalized = normalizeRelativePath(query.path);
    const response = await nextcloud.downloadFile(access.space.nextcloudMountPoint!, normalized);
    const contentType = response.headers.get("content-type")?.split(";")[0] ?? "application/octet-stream";
    const disposition = query.disposition === "inline" && previewMimeTypes.has(contentType) ? "inline" : "attachment";
    const filename = normalized.split("/").at(-1)!.replace(/["\r\n]/g, "_");
    reply.header("Content-Type", contentType);
    reply.header("Content-Disposition", `${disposition}; filename*=UTF-8''${encodeURIComponent(filename)}`);
    const contentLength = response.headers.get("content-length");
    if (contentLength) reply.header("Content-Length", contentLength);
    const etag = response.headers.get("etag");
    if (etag) reply.header("ETag", etag);
    if (!response.body) return reply.code(204).send();
    return reply.send(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream));
  });

  app.post("/api/spaces/:id/folders", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = paramsSchema.parse(request.params);
    const { path } = folderSchema.parse(request.body);
    const access = await requireSpacePermission(id, request.auth!.userId, request.auth!.role, Permission.UPLOAD);
    const normalized = normalizeRelativePath(path);
    assertAllowedFilename(normalized.split("/").at(-1)!);
    await nextcloud.createFolder(access.space.nextcloudMountPoint!, normalized);
    return reply.code(201).send({ path: normalized });
  });

  app.patch("/api/spaces/:id/files", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = paramsSchema.parse(request.params);
    const body = moveSchema.parse(request.body);
    const access = await requireSpacePermission(id, request.auth!.userId, request.auth!.role, Permission.EDIT);
    const sourcePath = normalizeRelativePath(body.sourcePath);
    const destinationPath = normalizeRelativePath(body.destinationPath);
    assertAllowedFilename(destinationPath.split("/").at(-1)!);
    await nextcloud.move(access.space.nextcloudMountPoint!, sourcePath, destinationPath, false);
    return reply.code(204).send();
  });

  app.delete("/api/spaces/:id/files", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = paramsSchema.parse(request.params);
    const { path } = deleteSchema.parse(request.body);
    const access = await requireSpacePermission(id, request.auth!.userId, request.auth!.role, Permission.DELETE);
    await nextcloud.delete(access.space.nextcloudMountPoint!, normalizeRelativePath(path));
    return reply.code(204).send();
  });
}
