import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { z, ZodError } from "zod";
import type { AppConfig } from "./config.js";
import { AppError } from "./lib/errors.js";
import { UnsafePathError } from "./lib/path.js";
import { prisma } from "./lib/prisma.js";
import { serializeRequestForLog } from "./lib/request-log.js";
import { NextcloudClient } from "./nextcloud/client.js";
import { accessRoutes } from "./routes/access.js";
import { authRoutes } from "./routes/auth.js";
import { contractReviewRoutes } from "./routes/contract-reviews.js";
import { documentRoutes } from "./routes/documents.js";
import { documentTypeRoutes } from "./routes/document-types.js";
import { documentTemplateRoutes } from "./routes/document-templates.js";
import { documentCodeRoutes } from "./routes/document-codes.js";
import { documentRelationRoutes } from "./routes/document-relations.js";
import { documentTaskRoutes } from "./routes/document-tasks.js";
import { distributionRoutes } from "./routes/distribution.js";
import { readingFlowRoutes } from "./routes/reading-flows.js";
import { qualityRoutes } from "./routes/quality.js";
import { calibrationRoutes } from "./routes/calibration.js";
import { supplierRoutes } from "./routes/supplier-quality.js";
import { complaintRoutes } from "./routes/complaints.js";
import { auditFindingRoutes } from "./routes/audit-findings.js";
import { auditChecklistRoutes } from "./routes/audit-checklists.js";
import { auditPlanRoutes } from "./routes/audit-plans.js";
import { documentViewRoutes } from "./routes/document-views.js";
import { erpCompanyRoutes } from "./routes/erp-companies.js";
import { fileRoutes } from "./routes/files.js";
import { intakeRoutes } from "./routes/intake.js";
import { managementRoutes } from "./routes/management.js";
import { notificationRoutes } from "./routes/notifications.js";
import { retentionRoutes } from "./routes/retention.js";
import { publicShareRoutes } from "./routes/public-shares.js";
import { spaceRoutes } from "./routes/spaces.js";
import { uploadRoutes } from "./routes/uploads.js";
import { ArchiveWorker } from "./services/archives.js";
import { createActivityAudit } from "./services/audit.js";
import { resolveSession } from "./services/auth.js";

z.config(z.locales.tr());

import { withFlowAccess } from './access/flow-access.js';
export async function buildApp(config: AppConfig) {
  const app = Fastify({
    logger: {
      level: config.NODE_ENV === "development" ? "debug" : "info",
      serializers: { req: serializeRequestForLog },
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
          "req.body.apiKey",
          "body.apiKey",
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
  await app.register(rateLimit, { max: config.RATE_LIMIT_GLOBAL_MAX, timeWindow: "1 minute" });
  // Belge Merkezi yüklemeleri: tek dosya, bellekte doğrulama (imza, DOCX yapısı, SHA-256), ardından Nextcloud'a yazım.
  await app.register(multipart, {
    attachFieldsToBody: true,
    limits: { files: 1, fields: 12, fieldSize: 64 * 1024, fileSize: config.DMS_MAX_DOCUMENT_BYTES },
  });
  app.addContentTypeParser("application/octet-stream", (request, payload, done) => done(null, payload));
  app.decorateRequest("auth", null);
  app.decorateRequest("accessDenial", null);
  app.addHook("onRequest", (_request,_reply,done)=>withFlowAccess(config,done));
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
  await documentRoutes(app, config, nextcloud);
  await documentTypeRoutes(app);
  await documentTemplateRoutes(app, config, nextcloud);
  await documentCodeRoutes(app);
  await documentRelationRoutes(app);
  await documentTaskRoutes(app);
  await distributionRoutes(app);
  await readingFlowRoutes(app,config);
  await qualityRoutes(app, config);
  await calibrationRoutes(app);
  await supplierRoutes(app, config);
  await complaintRoutes(app, config);
  await auditFindingRoutes(app);
  await auditChecklistRoutes(app);
  await auditPlanRoutes(app);
  await documentViewRoutes(app, config);
  await erpCompanyRoutes(app, config);
  await contractReviewRoutes(app, config, nextcloud);
  await intakeRoutes(app, config, nextcloud);
  await accessRoutes(app, config);
  await notificationRoutes(app);
  await retentionRoutes(app);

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
    const frameworkError = error as { statusCode?: number; code?: string };
    if (typeof frameworkError.statusCode === "number" && frameworkError.statusCode >= 400 && frameworkError.statusCode < 500) {
      const tooLarge = frameworkError.statusCode === 413 || frameworkError.code === "FST_REQ_FILE_TOO_LARGE";
      const rateLimited = frameworkError.statusCode === 429;
      return reply.code(frameworkError.statusCode).send({
        error: {
          code: tooLarge ? "PAYLOAD_TOO_LARGE" : rateLimited ? "RATE_LIMITED" : frameworkError.code ?? "BAD_REQUEST",
          message: tooLarge ? "Gönderilen dosya veya içerik izin verilen boyutu aşıyor." : rateLimited ? "Çok fazla istek gönderildi. Lütfen kısa bir süre sonra yeniden deneyin." : "İstek işlenemedi.",
          requestId: request.id,
        },
      });
    }
    request.log.error({ err: error }, "unhandled error");
    return reply.code(500).send({ error: { code: "INTERNAL_ERROR", message: "İşlem tamamlanamadı.", requestId: request.id } });
  });

  const pendingRequestAudits = new Set<Promise<void>>();
  app.addHook("onResponse", async (request, reply) => {
    if (reply.statusCode < 400 || !request.auth) return;
    const task = (async () => {
      try {
        const rawId = (request.params as { id?: unknown } | null)?.id;
        const possibleSpaceId = typeof rawId === "string" && /^[0-9a-f-]{36}$/i.test(rawId) ? rawId : null;
        const space = possibleSpaceId ? await prisma.sharedSpace.findUnique({ where: { id: possibleSpaceId }, select: { id: true } }) : null;
        await createActivityAudit({
          userId: request.auth!.userId,
          spaceId: space?.id,
          action: reply.statusCode === 401 || reply.statusCode === 403 ? "REQUEST_DENIED" : "REQUEST_FAILED",
          objectType: "http_request",
          objectName: `${request.method} ${request.routeOptions.url}`.slice(0, 500),
          outcome: reply.statusCode === 401 || reply.statusCode === 403 ? "DENIED" : "FAILED",
          ipAddress: request.ip,
          requestId: request.id,
          metadata: { statusCode: reply.statusCode, ...(request.accessDenial ? { denial: request.accessDenial } : {}) },
        });
      } catch (error) {
        request.log.error({ err: error, requestId: request.id }, "failed to persist request audit event");
      }
    })();
    pendingRequestAudits.add(task);
    void task.finally(() => pendingRequestAudits.delete(task));
    return task;
  });

  app.addHook("onClose", async () => {
    await archiveWorker.stop();
    // The response may reach the client before onResponse has persisted a denial.
    // Drain those writes before disconnecting Prisma during graceful shutdown.
    while (pendingRequestAudits.size) await Promise.all([...pendingRequestAudits]);
    await prisma.$disconnect();
  });
  return app;
}
