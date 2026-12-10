import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { assertManualCodeAllowed, codeConfigurationSchema, codeTemplate, maximumCodeSequence, renderDocumentCode } from "../dms/document-codes.js";
import type { DocumentMetadata } from "../dms/domain.js";
import { AppError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";

export async function documentCodeCatalogue(includeInactive = false) {
  const rows = await prisma.documentCodeDefinition.findMany({ where: includeInactive ? {} : { active: true }, orderBy: { name: "asc" }, include: { type: { select: { id: true, name: true } }, schemas: { orderBy: { version: "desc" }, take: 1 } } });
  return rows.map(({ schemas, ...definition }) => ({ ...definition, schema: { ...schemas[0], configuration: codeConfigurationSchema.parse(schemas[0].configuration) } }));
}
type NumberInput = {
  metadata: DocumentMetadata; documentId: string; userId: string; systemAdmin: boolean; spaceDepartment: string | null;
  existing?: { number: string; codeSchemaId: string | null; codeDepartment: string }; historicalNumber?: string;
};
export type IssuedNumber = { number: string; schemaId: string | null; department: string; kind: string; sequence: string | null; reason: string };
const conflict = () => new AppError(409, "DOCUMENT_NUMBER_EXISTS", "Bu belge numarası daha önce kullanılmış. Farklı numara seçin.", { fields: { number: ["Belge numarası tekrar kullanılamaz."] } });

/** Allocates together with the document/version write. Rollback also rolls back the counter and ledger. */
export async function issueDocumentNumber(tx: Prisma.TransactionClient, input: NumberInput): Promise<IssuedNumber> {
  const { metadata, existing } = input;
  const department = metadata.codeDepartment || existing?.codeDepartment || input.spaceDepartment || "";
  const reason = metadata.numberReason ?? "";
  if (existing && (!metadata.number || metadata.number === existing.number)) return { number: existing.number, schemaId: existing.codeSchemaId, department, kind: "PRESERVED", sequence: null, reason: "" };
  // Only a same-document version supplied by the server may restore a historical identifier.
  if (existing && metadata.number && metadata.number === input.historicalNumber) {
    const historical = await tx.documentCodeAllocation.findUnique({ where: { number: metadata.number } });
    if (historical && historical.documentId !== input.documentId && historical.kind !== "LEGACY") throw conflict();
    return { number: metadata.number, schemaId: historical?.schemaId ?? null, department, kind: "RESTORED", sequence: historical?.sequence?.toString() ?? null, reason };
  }
  const definitions = await tx.$queryRaw<Array<{ id: string; schemaId: string; configuration: Prisma.JsonValue }>>`
    SELECT d."id", s."id" AS "schemaId", s."configuration" FROM "DocumentCodeDefinition" d
    JOIN "DocumentCodeSchema" s ON s."definitionId" = d."id" AND s."version" = d."currentVersion"
    WHERE d."active" AND (d."typeId" IS NULL OR d."typeId" = (SELECT "id" FROM "DocumentTypeDefinition" WHERE "name" = ${metadata.type}))
    ORDER BY d."typeId" NULLS LAST LIMIT 1 FOR SHARE OF d
  `;
  const selected = definitions[0];
  if (!selected) throw new AppError(503, "DOCUMENT_CODE_SCHEMA_UNAVAILABLE", "Merkezi belge kod şeması kullanılamıyor.");
  if (metadata.numberSchemaId && metadata.numberSchemaId !== selected.schemaId) throw new AppError(409, "DOCUMENT_CODE_SCHEMA_CHANGED", "Belge kod şeması değişti. Formu yenileyin.");
  const configuration = codeConfigurationSchema.parse(selected.configuration);
  const context = { type: metadata.type, department, year: new Date().getUTCFullYear() };
  const reserve = async (number: string, kind: "AUTO" | "MANUAL", sequence: bigint | null, counterKey: string | null) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`dms-number:${number}`}, 0))`;
    if (await tx.documentCodeAllocation.findUnique({ where: { number }, select: { number: true } }) || await tx.document.findFirst({ where: { number }, select: { id: true } })) return false;
    await tx.documentCodeAllocation.create({ data: { number, documentId: input.documentId, schemaId: selected.schemaId, kind, sequence, counterKey, context, createdById: input.userId } });
    return true;
  };
  if (metadata.number) {
    assertManualCodeAllowed(configuration, input.systemAdmin, reason);
    if (!await reserve(metadata.number, "MANUAL", null, null)) throw conflict();
    return { number: metadata.number, schemaId: selected.schemaId, department, kind: "MANUAL", sequence: null, reason };
  }
  const template = codeTemplate(configuration, context);
  const counterKey = createHash("sha256").update(template).digest("hex");
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const counters = await tx.$queryRaw<Array<{ value: bigint; template: string }>>`
      INSERT INTO "DocumentCodeCounter" ("key", "template", "value") VALUES (${counterKey}, ${template}, ${BigInt(configuration.startAt)})
      ON CONFLICT ("key") DO UPDATE SET "value" = GREATEST("DocumentCodeCounter"."value" + 1, ${BigInt(configuration.startAt)})
      WHERE "DocumentCodeCounter"."value" < ${maximumCodeSequence} RETURNING "value", "template"
    `;
    if (!counters[0]) throw new AppError(409, "DOCUMENT_CODE_SEQUENCE_EXHAUSTED", "Belge kod sırası sınırına ulaştı.");
    if (counters[0].template !== template) throw new AppError(500, "DOCUMENT_CODE_NAMESPACE_INVALID", "Belge kod sayacı doğrulanamadı.");
    const sequence = counters[0].value;
    const number = renderDocumentCode(configuration, context, sequence);
    if (await reserve(number, "AUTO", sequence, counterKey)) return { number, schemaId: selected.schemaId, department, kind: "AUTO", sequence: sequence.toString(), reason: "" };
  }
  throw new AppError(409, "DOCUMENT_CODE_NAMESPACE_BLOCKED", "Kod şemasında çok sayıda eski numara çakışması var. Yönetici şemayı kontrol etmeli.");
}
