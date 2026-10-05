import { Prisma } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireSystemAdmin } from "../access/guard.js";
import { retentionPolicyInput, retentionPolicyRevision, retentionReportQuery } from "../dms/retention.js";
import { AppError, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { assignRetention, documentRetention, policySchemaView, retentionCatalogue, retentionDryRun } from "../services/retention.js";
import { retentionReviewQuery } from "../dms/retention-review.js";
import { decideRetentionReview, requestRetentionReview, retentionReviews } from "../services/retention-reviews.js";

export async function retentionRoutes(app: FastifyInstance) {
  app.get("/api/dms/retention-policies", { preHandler: [requireAuth] }, async () => retentionCatalogue());
  app.get("/api/admin/dms/retention-policies", { preHandler: [requireSystemAdmin] }, async () => retentionCatalogue(true));
  app.post("/api/admin/dms/retention-policies", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => {
    const input = retentionPolicyInput.parse(request.body);
    try {
      const created = await prisma.$transaction(async (tx) => {
        const type = await tx.documentTypeDefinition.findUnique({ where: { id: input.typeId } });
        if (!type) throw notFound("Belge türü bulunamadı.");
        const policy = await tx.retentionPolicy.create({ data: { name: input.name, typeId: type.id, active: input.active } });
        const schema = await tx.retentionPolicySchema.create({ data: { policyId: policy.id, version: 1, ...input.rule, createdById: request.auth!.userId } });
        await createActivityAudit(auditEntry(request, { action: "RETENTION_POLICY_CREATED", objectType: "retention_policy", objectId: policy.id, objectName: policy.name, metadata: { schemaId: schema.id, version: 1, typeId: type.id, active: input.active, rule: input.rule, physicalDestructionEnabled: false } }), tx);
        return { ...policy, typeName: type.name, schema: policySchemaView(schema), physicalDestructionEnabled: false };
      });
      return reply.code(201).send(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new AppError(409, "RETENTION_POLICY_EXISTS", "Bu tür veya politika adı için kayıt zaten var.");
      throw error;
    }
  });
  app.post("/api/admin/dms/retention-policies/:id", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params), input = retentionPolicyRevision.parse(request.body);
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "RetentionPolicy" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const previous = await tx.retentionPolicy.findUnique({ where: { id }, include: { type: true } });
      if (!previous) throw notFound();
      if (previous.currentVersion !== input.revision) throw new AppError(409, "RETENTION_POLICY_CHANGED", "Politika başka bir yönetici tarafından değişti.");
      const version = previous.currentVersion + 1;
      const schema = await tx.retentionPolicySchema.create({ data: { policyId: id, version, ...input.rule, createdById: request.auth!.userId } });
      const policy = await tx.retentionPolicy.update({ where: { id }, data: { currentVersion: version, active: input.active } });
      await createActivityAudit(auditEntry(request, { action: "RETENTION_POLICY_REVISED", objectType: "retention_policy", objectId: id, objectName: policy.name, metadata: { previousVersion: previous.currentVersion, schemaId: schema.id, version, active: input.active, rule: input.rule, physicalDestructionEnabled: false } }), tx);
      return { ...policy, typeName: previous.type.name, schema: policySchemaView(schema), physicalDestructionEnabled: false };
    });
  });
  app.get("/api/dms/retention/dry-run", { preHandler: [requireAuth] }, async (request) => retentionDryRun(request.auth!.userId, retentionReportQuery.parse(request.query)));
  app.get("/api/dms/documents/:id/retention", { preHandler: [requireAuth] }, async (request) => documentRetention(request.auth!.userId, z.object({ id: z.string().uuid() }).parse(request.params).id));
  app.post("/api/dms/documents/:id/retention", { preHandler: [requireAuth, requireCsrf] }, async (request) => assignRetention(request, z.object({ id: z.string().uuid() }).parse(request.params).id, request.body));
  app.get("/api/dms/documents/:id/retention/reviews", { preHandler: [requireAuth] }, async (request) => retentionReviews(request.auth!.userId, z.object({ id: z.string().uuid() }).parse(request.params).id, retentionReviewQuery.parse(request.query)));
  app.post("/api/dms/documents/:id/retention/reviews", { preHandler: [requireAuth, requireCsrf] }, async (request) => requestRetentionReview(request, z.object({ id: z.string().uuid() }).parse(request.params).id, request.body));
  app.post("/api/dms/documents/:id/retention/reviews/:reviewId/decisions", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id, reviewId } = z.object({ id: z.string().uuid(), reviewId: z.string().uuid() }).parse(request.params);
    return decideRetentionReview(request, id, reviewId, request.body);
  });
}
