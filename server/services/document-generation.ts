import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { parseDocumentMetadata, type DocumentMetadata } from "../dms/domain.js";
import { storageOperationLeaseMs } from "../dms/storage-operations.js";
import { AppError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { issueDocumentNumber } from "./document-codes.js";
import { assertMetadataSchemaCurrent, type ResolvedDocumentMetadata } from "./document-types.js";
import { storageBusy } from "./storage-operations.js";

const issuedSchema = z.object({ number: z.string(), schemaId: z.string().uuid().nullable(), department: z.string(), kind: z.string(), sequence: z.string().nullable(), reason: z.string() }).strict();
export type GenerationReservation = {
  id: string; leaseToken: string; templateVersionId: string;
  metadata: DocumentMetadata; issued: z.infer<typeof issuedSchema>;
};
type Input = { documentId: string; userId: string; spaceId: string; templateVersionId: string; fingerprint: string; resolved: ResolvedDocumentMetadata; systemAdmin: boolean; spaceDepartment: string | null };
type Replay = { replayed: true; id: string; versionId: string; duplicate: null };

async function assertCurrentTemplate(tx: Prisma.TransactionClient, templateVersionId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT v."id" FROM "DocumentTemplate" t JOIN "DocumentTemplateVersion" v ON v."templateId"=t."id"
    WHERE v."id"=${templateVersionId}::uuid AND t."active" AND t."currentVersion"=v."version" FOR SHARE OF t
  `;
  if (!rows.length) throw new AppError(409, "DOCUMENT_TEMPLATE_CHANGED", "Şablon değişti veya kullanıma kapatıldı. Yeniden seçin.");
}

/** Reserve once in a short transaction; waiting on another request holds no DB connection. */
export async function reserveDocumentGeneration(input: Input): Promise<GenerationReservation | Replay> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const result = await prisma.$transaction(async (tx): Promise<GenerationReservation | Replay | null> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`dms-generate:${input.documentId}`}, 0))`;
      const existing = await tx.document.findUnique({ where: { id: input.documentId }, include: { versions: { where: { sequence: 1 }, take: 1 } } });
      if (existing) {
        const first = existing.versions[0];
        if (existing.spaceId !== input.spaceId || existing.createdById !== input.userId || first?.generationHash !== input.fingerprint || first.generatedFromId !== input.templateVersionId) throw new AppError(409, "UPLOAD_ID_CONFLICT", "İşlem kimliği başka bir belge için kullanılmış.");
        return { replayed: true, id: existing.id, versionId: first.id, duplicate: null };
      }
      const previous = await tx.documentGenerationRequest.findUnique({ where: { id: input.documentId } });
      if (previous && (previous.userId !== input.userId || previous.spaceId !== input.spaceId || previous.templateVersionId !== input.templateVersionId || previous.fingerprint !== input.fingerprint)) throw new AppError(409, "UPLOAD_ID_CONFLICT", "İşlem kimliği başka bir belge için kullanılmış.");
      if (previous && previous.leaseExpiresAt > new Date()) return null;
      await assertCurrentTemplate(tx, input.templateVersionId);
      await assertMetadataSchemaCurrent(tx, input.resolved);
      const leaseToken = randomUUID(), leaseExpiresAt = new Date(Date.now() + storageOperationLeaseMs);
      if (previous) {
        await tx.documentGenerationRequest.update({ where: { id: previous.id }, data: { leaseToken, leaseExpiresAt } });
        return { id: previous.id, leaseToken, templateVersionId: previous.templateVersionId, metadata: parseDocumentMetadata(previous.metadata), issued: issuedSchema.parse(previous.issued) };
      }
      const issued = await issueDocumentNumber(tx, { metadata: input.resolved.metadata, documentId: input.documentId, userId: input.userId, systemAdmin: input.systemAdmin, spaceDepartment: input.spaceDepartment });
      const metadata = { ...input.resolved.metadata, number: issued.number, codeDepartment: issued.department };
      await tx.documentGenerationRequest.create({ data: { id: input.documentId, userId: input.userId, spaceId: input.spaceId, templateVersionId: input.templateVersionId, fingerprint: input.fingerprint, metadata: metadata as Prisma.InputJsonValue, issued, leaseToken, leaseExpiresAt } });
      return { id: input.documentId, leaseToken, templateVersionId: input.templateVersionId, metadata, issued };
    }, { maxWait: 10_000, timeout: 10_000 });
    if (result) return result;
    await delay(100);
  }
  throw storageBusy();
}

/** Fence an expired worker and recheck template state inside the final domain transaction. */
export async function assertGenerationReservation(tx: Prisma.TransactionClient, reservation: GenerationReservation) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "DocumentGenerationRequest" WHERE "id"=${reservation.id}::uuid
      AND "leaseToken"=${reservation.leaseToken}::uuid AND "leaseExpiresAt" > timezone('utc', now()) FOR UPDATE
  `;
  if (!rows.length) throw storageBusy();
  await assertCurrentTemplate(tx, reservation.templateVersionId);
}

export async function releaseGenerationReservation(reservation: GenerationReservation) {
  await prisma.documentGenerationRequest.updateMany({ where: { id: reservation.id, leaseToken: reservation.leaseToken }, data: { leaseExpiresAt: new Date(0) } });
}
