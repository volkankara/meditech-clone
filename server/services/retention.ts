import { createHash } from "node:crypto";
import { Prisma, type RetentionPolicySchema } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { loadDocumentAccess } from "../access/guard.js";
import { documentAccessFrom, documentVisibilitySql } from "../access/sql.js";
import { loadSubject } from "../access/subject.js";
import { assessRetention, retentionAssignment, retentionRule, retentionStart } from "../dms/retention.js";
import { documentCursor, parseDocumentCursor } from "../dms/search-query.js";
import { AppError, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { createActivityAudit, auditEntry } from "./audit.js";

export function policySchemaView(schema: RetentionPolicySchema) {
  return { id: schema.id, version: schema.version, rule: retentionRule.parse({ basis: schema.basis, disposition: schema.disposition, retentionDays: schema.retentionDays, requiredApprovals: schema.requiredApprovals }) };
}
export async function retentionCatalogue(includeInactive = false) {
  const policies = await prisma.retentionPolicy.findMany({ where: includeInactive ? {} : { active: true, type: { active: true } }, orderBy: { name: "asc" }, include: { type: { select: { name: true } }, schemas: { orderBy: { version: "desc" }, take: 1 } } });
  return { policies: policies.map(({ schemas, type, ...policy }) => ({ ...policy, typeName: type.name, schema: policySchemaView(schemas[0]) })), physicalDestructionEnabled: false as const };
}

export async function assignRetention(request: FastifyRequest, id: string, raw: unknown) {
  const input = retentionAssignment.parse(raw), userId = request.auth!.userId;
  await loadDocumentAccess(id, userId, "view", request);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Document" WHERE "id" = ${id}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "SharedSpace" WHERE "id" = (SELECT "spaceId" FROM "Document" WHERE "id" = ${id}::uuid) FOR SHARE`;
    const access = await loadDocumentAccess(id, userId, "view", request, tx);
    if (!access.isOwner) throw new AppError(403, "RETENTION_OWNER_REQUIRED", "Saklama politikasını yalnız alan sahibi bağlayabilir.");
    if (access.context.closedSpace) throw new AppError(409, "SPACE_CLOSED", "Bu ortak alan kapalıdır.");
    if (access.document.hold) throw new AppError(409, "DOCUMENT_ON_HOLD", "Saklama kilidi altında politika değiştirilemez.");
    if (access.document.revision !== input.revision) throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyin.");
    const schema = await tx.retentionPolicySchema.findUnique({ where: { id: input.schemaId }, include: { policy: { include: { type: true } } } });
    if (!schema) throw notFound("Saklama politikası bulunamadı.");
    await tx.$queryRaw`SELECT "id" FROM "RetentionPolicy" WHERE "id" = ${schema.policyId}::uuid FOR SHARE`;
    const policy = await tx.retentionPolicy.findUniqueOrThrow({ where: { id: schema.policyId }, include: { type: true } });
    if (!policy.active || !policy.type.active || policy.currentVersion !== schema.version) throw new AppError(409, "RETENTION_POLICY_CHANGED", "Politika kapalı veya sürümü değişti. Yenileyin.");
    if (policy.type.name !== access.document.type) throw new AppError(400, "RETENTION_TYPE_MISMATCH", "Politika belge türüyle eşleşmiyor.");
    const rule = policySchemaView(schema).rule;
    const startAt = retentionStart(rule.basis, access.document);
    const updated = await tx.document.updateMany({ where: { id, revision: input.revision }, data: { retentionSchemaId: schema.id, retentionStartAt: startAt, revision: { increment: 1 } } });
    if (!updated.count) throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyin.");
    await createActivityAudit(auditEntry(request, { action: "DOCUMENT_RETENTION_ASSIGNED", objectId: id, spaceId: access.space.id, actorRole: "Alan sahibi", documentVersion: access.document.currentVersion?.sequence, reason: input.reason,
      metadata: { previousSchemaId: access.document.retentionSchemaId, schemaId: schema.id, policyVersion: schema.version, startAt: startAt?.toISOString() ?? null, physicalDestructionEnabled: false } }), tx);
    return { schemaId: schema.id, startAt, revision: input.revision + 1, physicalDestructionEnabled: false };
  });
}

export async function documentRetention(userId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    const access = await loadDocumentAccess(id, userId, "view", undefined, tx);
    const schema = access.document.retentionSchemaId ? await tx.retentionPolicySchema.findUniqueOrThrow({ where: { id: access.document.retentionSchemaId }, include: { policy: { include: { type: true } } } }) : null;
    const pending = await tx.documentJob.count({ where: { version: { documentId: id }, status: { in: ["QUEUED", "PROCESSING"] } } });
    return { schema: schema ? { ...policySchemaView(schema), policyName: schema.policy.name, typeName: schema.policy.type.name } : null, startAt: access.document.retentionStartAt,
      assessment: assessRetention({ rule: schema ? policySchemaView(schema).rule : null, startAt: access.document.retentionStartAt, hold: access.document.hold, typeMatches: !schema || schema.policy.type.name === access.document.type, status: access.document.status, closed: access.context.closedSpace, pending: pending > 0 }),
      canAssign: access.isOwner && !access.context.closedSpace && !access.document.hold, canViewReviews: access.actions.includes("view_history") };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

// Entire authorized universe, no application candidate ceiling. Assessment is a read-only aid, never deletion authority.
export async function retentionDryRun(userId: string, query: { space?: string; type?: string; after?: string }) {
  return prisma.$transaction(async (tx) => {
    const now = new Date(), subject = await loadSubject(userId, { now }, tx);
    const fingerprint = createHash("sha256").update(JSON.stringify({ kind: "retention", userId, space: query.space ?? "", type: query.type ?? "", size: 30 })).digest("hex");
    const cursor = query.after ? parseDocumentCursor(query.after, fingerprint) : null;
    const where = Prisma.sql`${documentVisibilitySql(subject, now)} ${query.space ? Prisma.sql`AND d."spaceId" = ${query.space}::uuid` : Prisma.empty} ${query.type ? Prisma.sql`AND d."type" = ${query.type}` : Prisma.empty}`;
    const from = documentAccessFrom(userId);
    if (cursor) {
      const anchor = await tx.$queryRaw<Array<{ createdAt: Date }>>(Prisma.sql`SELECT d."createdAt" FROM ${from} WHERE ${where} AND d."id" = ${cursor.id}::uuid`);
      if (!anchor.length || anchor[0].createdAt.toISOString() !== cursor.at) throw notFound();
    }
    const totals = await tx.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`SELECT count(*) FROM ${from} WHERE ${where}`);
    const rows = await tx.$queryRaw<Array<{ id: string; title: string; number: string; type: string; status: string; hold: boolean; createdAt: Date; retentionStartAt: Date | null; closed: boolean; pending: boolean; schemaId: string | null; policyName: string | null; policyType: string | null; version: number | null; basis: string | null; disposition: string | null; retentionDays: number | null; requiredApprovals: number | null }>>(Prisma.sql`
      SELECT d."id", d."title", d."number", d."type", d."status", d."hold", d."createdAt", d."retentionStartAt", (s."closedAt" IS NOT NULL) AS closed,
        rs."id" AS "schemaId", rp."name" AS "policyName", dt."name" AS "policyType", rs."version", rs."basis", rs."disposition", rs."retentionDays", rs."requiredApprovals",
        EXISTS (SELECT 1 FROM "DocumentJob" j JOIN "DocumentVersion" v ON v."id" = j."versionId" WHERE v."documentId" = d."id" AND j."status" IN ('QUEUED', 'PROCESSING')) AS pending
      FROM ${from} LEFT JOIN "RetentionPolicySchema" rs ON rs."id" = d."retentionSchemaId"
        LEFT JOIN "RetentionPolicy" rp ON rp."id" = rs."policyId" LEFT JOIN "DocumentTypeDefinition" dt ON dt."id" = rp."typeId"
      WHERE ${where} ${cursor ? Prisma.sql`AND (d."createdAt", d."id") < (${cursor.at}::timestamp, ${cursor.id}::uuid)` : Prisma.empty}
      ORDER BY d."createdAt" DESC, d."id" DESC LIMIT 31
    `);
    const page = rows.slice(0, 30);
    return { evaluatedAt: now, physicalDestructionEnabled: false, total: Number(totals[0].count), nextCursor: rows.length > 30 ? documentCursor(page[29].id, page[29].createdAt, fingerprint) : null,
      documents: page.map((row) => {
        const rule = row.schemaId ? retentionRule.parse({ basis: row.basis, disposition: row.disposition, retentionDays: row.retentionDays, requiredApprovals: row.requiredApprovals }) : null;
        return { id: row.id, title: row.title, number: row.number, type: row.type, policyName: row.policyName, policyVersion: row.version, startAt: row.retentionStartAt,
          ...assessRetention({ rule, startAt: row.retentionStartAt, hold: row.hold, typeMatches: row.type === row.policyType, status: row.status, closed: row.closed, pending: row.pending }, now) };
      }) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
