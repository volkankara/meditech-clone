import { Prisma } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireSystemAdmin } from "../access/guard.js";
import { codeConfigurationSchema } from "../dms/document-codes.js";
import { AppError, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { documentCodeCatalogue } from "../services/document-codes.js";

const create = z.object({ name: z.string().trim().min(1).max(100), typeId: z.string().uuid(), configuration: codeConfigurationSchema }).strict();
const revise = z.object({ revision: z.number().int().min(1), configuration: codeConfigurationSchema, active: z.boolean().default(true) }).strict();
export async function documentCodeRoutes(app: FastifyInstance) {
  app.get("/api/dms/document-codes", { preHandler: [requireAuth] }, async () => documentCodeCatalogue());
  app.get("/api/admin/dms/document-codes", { preHandler: [requireSystemAdmin] }, async () => documentCodeCatalogue(true));
  app.post("/api/admin/dms/document-codes", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => {
    const body = create.parse(request.body);
    try {
      const result = await prisma.$transaction(async (tx) => {
        const type = await tx.documentTypeDefinition.findUnique({ where: { id: body.typeId } });
        if (!type?.active) throw new AppError(400, "DOCUMENT_TYPE_INVALID", "Açık bir belge türü seçin.");
        const definition = await tx.documentCodeDefinition.create({ data: { name: body.name, typeId: body.typeId } });
        const schema = await tx.documentCodeSchema.create({ data: { definitionId: definition.id, version: 1, configuration: body.configuration, createdById: request.auth!.userId } });
        await createActivityAudit(auditEntry(request, { action: "DOCUMENT_CODE_SCHEMA_CREATED", objectType: "document_code", objectId: definition.id, objectName: definition.name, metadata: { schemaId: schema.id, typeId: type.id, configuration: body.configuration } }), tx);
        return { ...definition, type: { id: type.id, name: type.name }, schema };
      });
      return reply.code(201).send(result);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new AppError(409, "DOCUMENT_CODE_SCHEMA_EXISTS", "Bu belge türü için kod şeması zaten var.");
      throw error;
    }
  });
  app.post("/api/admin/dms/document-codes/:id", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = revise.parse(request.body);
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ name: string; currentVersion: number; typeId: string | null }>>`SELECT "name", "currentVersion", "typeId" FROM "DocumentCodeDefinition" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const previous = rows[0];
      if (!previous) throw notFound("Kod şeması bulunamadı.");
      if (previous.currentVersion !== body.revision) throw new AppError(409, "DOCUMENT_CODE_SCHEMA_CHANGED", "Kod şeması başka bir yönetici tarafından değişti.");
      if (!previous.typeId && !body.active) throw new AppError(400, "DOCUMENT_CODE_DEFAULT_REQUIRED", "Kurumsal varsayılan kod şeması açık kalmalıdır.");
      const version = previous.currentVersion + 1;
      const schema = await tx.documentCodeSchema.create({ data: { definitionId: id, version, configuration: body.configuration, createdById: request.auth!.userId } });
      const definition = await tx.documentCodeDefinition.update({ where: { id }, data: { currentVersion: version, active: body.active }, include: { type: { select: { id: true, name: true } } } });
      await createActivityAudit(auditEntry(request, { action: "DOCUMENT_CODE_SCHEMA_REVISED", objectType: "document_code", objectId: id, objectName: previous.name, metadata: { schemaId: schema.id, previousVersion: previous.currentVersion, version, active: body.active, configuration: body.configuration } }), tx);
      return { ...definition, schema };
    });
  });
}
