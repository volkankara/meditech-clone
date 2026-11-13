import { Prisma } from "@prisma/client";
import type { DocumentMetadata } from "../dms/domain.js";
import { fieldDefinitionsSchema, validateDynamicMetadata } from "../dms/dynamic-metadata.js";
import { formRulesSchema, validateCommonFields } from "../dms/form-rules.js";
import { AppError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";

export async function documentTypeCatalogue(includeInactive = false) {
  const rows = await prisma.documentTypeDefinition.findMany({ where: includeInactive ? {} : { active: true }, orderBy: { name: "asc" }, include: { schemas: { orderBy: { version: "desc" }, take: 1 } } });
  return rows.map(({ schemas, ...definition }) => ({ ...definition, schema: { ...schemas[0], fields: fieldDefinitionsSchema.parse(schemas[0].fields), formRules: formRulesSchema.parse(schemas[0].formRules) } }));
}

type ExistingMetadata = { type: string; typeSchemaId: string | null; dynamicMetadata: Prisma.JsonValue };
export async function resolveDocumentMetadata(metadata: DocumentMetadata, options: { existing?: ExistingMetadata; historicalSchemaId?: string | null } = {}) {
  const definition = await prisma.documentTypeDefinition.findUnique({ where: { name: metadata.type } });
  if (!definition) throw new AppError(400, "DOCUMENT_TYPE_INVALID", "Katalogda tanımlı belge türü seçin.");
  const sameType = options.existing?.type === metadata.type;
  const requestedId = metadata.typeSchemaId ?? (sameType ? options.existing!.typeSchemaId : null);
  const schema = requestedId
    ? await prisma.documentTypeSchema.findUnique({ where: { id: requestedId } })
    : await prisma.documentTypeSchema.findUnique({ where: { typeId_version: { typeId: definition.id, version: definition.currentVersion } } });
  if (!schema || schema.typeId !== definition.id) throw new AppError(400, "DOCUMENT_TYPE_SCHEMA_INVALID", "Alan şeması belge türüyle eşleşmiyor.");
  const pinned = Boolean(requestedId && ((sameType && requestedId === options.existing!.typeSchemaId) || requestedId === options.historicalSchemaId));
  if (!pinned && (!definition.active || schema.version !== definition.currentVersion)) throw new AppError(409, "DOCUMENT_TYPE_SCHEMA_CHANGED", "Belge türü kapatılmış veya alanları değişmiş. Formu yenileyin.");
  const fields = fieldDefinitionsSchema.parse(schema.fields);
  validateCommonFields(metadata, formRulesSchema.parse(schema.formRules));
  const dynamicMetadata = validateDynamicMetadata(metadata.dynamicMetadata ?? (sameType ? options.existing!.dynamicMetadata : {}), fields);
  const previousSchema = options.existing?.typeSchemaId && options.existing.typeSchemaId !== schema.id
    ? await prisma.documentTypeSchema.findUnique({ where: { id: options.existing.typeSchemaId } })
    : null;
  const previousFields = options.existing?.typeSchemaId === schema.id ? fields : previousSchema ? fieldDefinitionsSchema.parse(previousSchema.fields) : [];
  return { metadata: { ...metadata, typeSchemaId: schema.id, dynamicMetadata }, schema, fields, previousFields, requireCurrent: !pinned };
}

export type ResolvedDocumentMetadata = Awaited<ReturnType<typeof resolveDocumentMetadata>>;

/** Locks the catalogue row so disabling/revising a type cannot race a new-schema document write. */
export async function assertMetadataSchemaCurrent(tx: Prisma.TransactionClient, resolved: ResolvedDocumentMetadata): Promise<void> {
  if (!resolved.requireCurrent) return;
  const rows = await tx.$queryRaw<Array<{ active: boolean; currentVersion: number }>>(Prisma.sql`
    SELECT "active", "currentVersion" FROM "DocumentTypeDefinition" WHERE "id" = ${resolved.schema.typeId}::uuid FOR SHARE
  `);
  if (!rows[0]?.active || rows[0].currentVersion !== resolved.schema.version) throw new AppError(409, "DOCUMENT_TYPE_SCHEMA_CHANGED", "Belge türü değişti. Formu yenileyip tekrar deneyin.");
}
