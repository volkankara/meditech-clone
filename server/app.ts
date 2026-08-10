import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { ZodError } from "zod";
import type { AppConfig } from "./config.js";
import { AppError } from "./lib/errors.js";
import { prisma } from "./lib/prisma.js";
import { NextcloudClient } from "./nextcloud/client.js";
import { authRoutes } from "./routes/auth.js";
import { fileRoutes } from "./routes/files.js";
import { publicShareRoutes } from "./routes/public-shares.js";
import { spaceRoutes } from "./routes/spaces.js";
import { uploadRoutes } from "./routes/uploads.js";
import { resolveSession } from "./services/auth.js";

export async function buildApp(config: AppConfig) {
  const app = Fastify({
    logger: {
      level: config.NODE_ENV === "development" ? "debug" : "info",
      redact: ["req.headers.authorization", "req.headers.cookie", "res.headers.set-cookie", "body.password"],
    },
    trustProxy: config.TRUST_PROXY,
    requestIdHeader: "x-request-id",
  });
  const nextcloud = new NextcloudClient(config);

  await app.register(cookie);
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(rateLimit, { max: 240, timeWindow: "1 minute" });
  app.addContentTypeParser("application/octet-stream", (request, payload, done) => done(null, payload));
  app.decorateRequest("auth", null);
  app.addHook("onRequest", async (request) => {
    request.auth = await resolveSession(request, config);
  });

  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/readyz", async (request, reply) => {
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
  await uploadRoutes(app, config, nextcloud);
  await publicShareRoutes(app, nextcloud);

  app.setNotFoundHandler((request, reply) => reply.code(404).send({ error: { code: "NOT_FOUND", message: "Endpoint bulunamadı.", requestId: request.id } }));
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: { code: "VALIDATION_ERROR", message: "Gönderilen bilgiler geçersiz.", fields: error.flatten().fieldErrors, requestId: request.id } });
    }
    if (error instanceof AppError) {
      if (error.statusCode >= 500) request.log.error({ err: error, details: error.details }, "application error");
      return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message, details: error.statusCode < 500 ? error.details : undefined, requestId: request.id } });
    }
    request.log.error({ err: error }, "unhandled error");
    return reply.code(500).send({ error: { code: "INTERNAL_ERROR", message: "İşlem tamamlanamadı.", requestId: request.id } });
  });

  app.addHook("onClose", async () => prisma.$disconnect());
  return app;
}

