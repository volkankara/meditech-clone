import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { z, ZodError } from "zod";
import type { AppConfig } from "./config.js";
import { AppError } from "./lib/errors.js";
import { UnsafePathError } from "./lib/path.js";
import { prisma } from "./lib/prisma.js";
import { NextcloudClient } from "./nextcloud/client.js";
import { authRoutes } from "./routes/auth.js";
import { fileRoutes } from "./routes/files.js";
import { managementRoutes } from "./routes/management.js";
import { publicShareRoutes } from "./routes/public-shares.js";
import { spaceRoutes } from "./routes/spaces.js";
import { uploadRoutes } from "./routes/uploads.js";
import { ArchiveWorker } from "./services/archives.js";
import { resolveSession } from "./services/auth.js";

z.config(z.locales.tr());

export async function buildApp(config: AppConfig) {
  const app = Fastify({
    logger: {
      level: config.NODE_ENV === "development" ? "debug" : "info",
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "res.headers.set-cookie",
          "req.body.password",
          "req.body.currentPassword",
          "req.body.newPassword",
          "req.body.token",
          "req.body.resetToken",
          "req.body.csrfToken",
          "body.password",
          "body.currentPassword",
          "body.newPassword",
          "body.token",
        ],
        censor: "[REDACTED]",
      },
    },
    trustProxy: config.TRUST_PROXY,
    requestIdHeader: "x-request-id",
  });
  const nextcloud = new NextcloudClient(config);
  const archiveWorker = new ArchiveWorker(config, nextcloud, app.log);

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: "same-site" },
  });
  await app.register(rateLimit, { max: 240, timeWindow: "1 minute" });
  app.addContentTypeParser("application/octet-stream", (request, payload, done) => done(null, payload));
  app.decorateRequest("auth", null);
  app.addHook("onRequest", async (request) => {
    request.auth = await resolveSession(request, config);
  });
  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("x-request-id", request.id);
    if (/^\/(?:api(?:\/|$)|healthz$|readyz$)/.test(request.raw.url ?? "")) {
      reply.header("cache-control", "no-store");
      reply.header("pragma", "no-cache");
    }
    return payload;
  });

  app.get("/healthz", { config: { rateLimit: false } }, async () => ({ status: "ok" }));
  app.get("/readyz", { config: { rateLimit: false } }, async (request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      await nextcloud.ping();
      return { status: "ready" };
    } catch (error) {
      request.log.warn({ err: error }, "readiness check failed");
      return reply.code(503).send({ status: "not-ready" });
    }
  });

  await authRoutes(app, config);
  await spaceRoutes(app, config, nextcloud);
  await fileRoutes(app, nextcloud);
  await managementRoutes(app, config, nextcloud, archiveWorker);
  await uploadRoutes(app, config, nextcloud);
  await publicShareRoutes(app, config, nextcloud);

  app.setNotFoundHandler((request, reply) => reply.code(404).send({ error: { code: "NOT_FOUND", message: "Endpoint bulunamadı.", requestId: request.id } }));
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: { code: "VALIDATION_ERROR", message: "Gönderilen bilgiler geçersiz.", fields: error.flatten().fieldErrors, requestId: request.id } });
    }
    if (error instanceof UnsafePathError) {
      return reply.code(400).send({ error: { code: "UNSAFE_PATH", message: error.message, requestId: request.id } });
    }
    if (error instanceof AppError) {
      if (error.statusCode >= 500) {
        request.log.error({ error: { name: error.name, code: error.code, statusCode: error.statusCode }, requestId: request.id }, "application error");
      }
      const fields = error.details && typeof error.details === "object" && "fields" in error.details
        ? (error.details as { fields?: unknown }).fields
        : undefined;
      return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message, details: error.statusCode < 500 ? error.details : undefined, fields, requestId: request.id } });
    }
    request.log.error({ err: error }, "unhandled error");
    return reply.code(500).send({ error: { code: "INTERNAL_ERROR", message: "İşlem tamamlanamadı.", requestId: request.id } });
  });

  app.addHook("onResponse", async (request, reply) => {
    if (reply.statusCode < 400 || !request.auth) return;
    const rawId = (request.params as { id?: unknown } | null)?.id;
    const possibleSpaceId = typeof rawId === "string" && /^[0-9a-f-]{36}$/i.test(rawId) ? rawId : null;
    const space = possibleSpaceId ? await prisma.sharedSpace.findUnique({ where: { id: possibleSpaceId }, select: { id: true } }) : null;
    try {
      await prisma.activityLog.create({
        data: {
          userId: request.auth.userId,
          spaceId: space?.id,
          action: reply.statusCode === 401 || reply.statusCode === 403 ? "REQUEST_DENIED" : "REQUEST_FAILED",
          objectType: "http_request",
          objectName: `${request.method} ${request.routeOptions.url}`.slice(0, 500),
          outcome: reply.statusCode === 401 || reply.statusCode === 403 ? "DENIED" : "FAILED",
          ipAddress: request.ip,
          requestId: request.id,
          metadata: { statusCode: reply.statusCode },
        },
      });
    } catch (error) {
      request.log.error({ err: error, requestId: request.id }, "failed to persist request audit event");
    }
  });

  app.addHook("onClose", async () => {
    await archiveWorker.stop();
    await prisma.$disconnect();
  });
  return app;
}
