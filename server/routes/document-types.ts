import { Prisma } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireSystemAdmin } from "../access/guard.js";
import { fieldDefinitionsSchema } from "../dms/dynamic-metadata.js";
import { formRulesSchema } from "../dms/form-rules.js";
import { AppError, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { documentTypeCatalogue } from "../services/document-types.js";

const name = z.string().trim().min(1).max(80);
const create = z.object({ name, fields: fieldDefinitionsSchema, formRules: formRulesSchema.default({}), active: z.boolean().default(true) }).strict();
const update = create.omit({ name: true }).extend({ revision: z.number().int().min(1), formRules: formRulesSchema.optional() });

export async function documentTypeRoutes(app: FastifyInstance) {
  app.get("/api/dms/document-types", { preHandler: [requireAuth] }, async () => documentTypeCatalogue());
  app.get("/api/admin/dms/document-types", { preHandler: [requireSystemAdmin] }, async () => documentTypeCatalogue(true));
  app.post("/api/admin/dms/document-types", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => {
    const body = create.parse(request.body);
    try {
      const result = await prisma.$transaction(async (tx) => {
        const definition = await tx.documentTypeDefinition.create({ data: { name: body.name, active: body.active } });
        const schema = await tx.documentTypeSchema.create({ data: { typeId: definition.id, version: 1, fields: body.fields, formRules: body.formRules, createdById: request.auth!.userId } });
        await createActivityAudit(auditEntry(request, { action: "DOCUMENT_TYPE_CREATED", objectType: "document_type", objectId: definition.id, objectName: definition.name, metadata: { schemaId: schema.id, version: 1, fields: body.fields } }), tx);
        return { ...definition, schema };
      });
      return reply.code(201).send(result);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new AppError(409, "DOCUMENT_TYPE_EXISTS", "Bu belge türü zaten tanımlı.");
      throw error;
    }
  });
  app.post("/api/admin/dms/document-types/:id", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = update.parse(request.body);
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; name: string; currentVersion: number }>>`SELECT "id", "name", "currentVersion" FROM "DocumentTypeDefinition" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const previous = rows[0];
      if (!previous) throw notFound("Belge türü bulunamadı.");
      if (previous.currentVersion !== body.revision) throw new AppError(409, "DOCUMENT_TYPE_CHANGED", "Belge türü başka bir yönetici tarafından değişti.");
      // Diğer is the safe fallback for legacy intake and unclassified documents.
      if (previous.name === "Diğer" && (!body.active || body.fields.some((field) => field.required))) throw new AppError(400, "DOCUMENT_TYPE_FALLBACK_REQUIRED", "Diğer türü açık kalmalı ve zorunlu dinamik alan içermemelidir.");
      const version = previous.currentVersion + 1;
      const oldSchema = await tx.documentTypeSchema.findUniqueOrThrow({ where: { typeId_version: { typeId: id, version: previous.currentVersion } } });
      const formRules = body.formRules ?? formRulesSchema.parse(oldSchema.formRules);
      if (previous.name === "Diğer" && Object.values(formRules).some((rule) => rule?.required)) throw new AppError(400, "DOCUMENT_TYPE_FALLBACK_REQUIRED", "Diğer türünde zorunlu ortak alan kullanılamaz.");
      const schema = await tx.documentTypeSchema.create({ data: { typeId: id, version, fields: body.fields, formRules, createdById: request.auth!.userId } });
      const definition = await tx.documentTypeDefinition.update({ where: { id }, data: { currentVersion: version, active: body.active } });
      await createActivityAudit(auditEntry(request, { action: "DOCUMENT_TYPE_REVISED", objectType: "document_type", objectId: id, objectName: previous.name, metadata: { previousVersion: previous.currentVersion, schemaId: schema.id, version, active: body.active, fields: body.fields } }), tx);
      return { ...definition, schema };
    });
  });
}
