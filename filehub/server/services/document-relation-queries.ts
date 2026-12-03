import { Prisma, type Document, type DocumentRelation } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { loadDocumentAccess, type DocumentAccess } from "../access/guard.js";
import { documentAccessFrom, documentActionSql, documentVisibilitySql } from "../access/sql.js";
import { loadSubject } from "../access/subject.js";
import { relationCandidateQuery, relationCursor, relationFingerprint, relationQuery, parseRelationCursor } from "../dms/relation-query.js";
import { searchPattern } from "../dms/search-query.js";
import { notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { documentMetadataSearchText } from "./document-search.js";

type Summary = Pick<Document, "id" | "title" | "number" | "type" | "status" | "revision">;
type Link = Pick<DocumentRelation, "id" | "kind" | "sourceDocumentId" | "createdAt"> & { document: Summary; canRemove: boolean };
const summary = Prisma.sql`jsonb_build_object('id', d."id", 'title', d."title", 'number', d."number", 'type', d."type", 'status', d."status", 'revision', d."revision")`;
const transactionOptions = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000, maxWait: 15_000 };

/** Both indexed incident branches feed one SQL-authorized page, not N per-record guard queries. */
export async function listDocumentRelations(access: DocumentAccess, after?: string, request?: FastifyRequest) {
  const documentId = access.document.id, userId = access.subject.userId;
  relationQuery.parse({ after });
  const fingerprint = relationFingerprint("relations", userId, documentId);
  const cursor = after ? parseRelationCursor(after, fingerprint) : null;
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('statement_timeout', '5000', true)`;
    const source = await loadDocumentAccess(documentId, userId, undefined, request, tx);
    const now = new Date(), subject = await loadSubject(userId, { now }, tx);
    const incident = (id?: string, next = false) => Prisma.sql`(
      SELECT r.* FROM "DocumentRelation" r WHERE r."sourceDocumentId" = ${documentId}::uuid AND r."removedAt" IS NULL
        ${id ? next ? Prisma.sql`AND r."id" > ${id}::uuid` : Prisma.sql`AND r."id" = ${id}::uuid` : Prisma.empty}
      UNION ALL
      SELECT r.* FROM "DocumentRelation" r WHERE r."targetDocumentId" = ${documentId}::uuid AND r."removedAt" IS NULL
        ${id ? next ? Prisma.sql`AND r."id" > ${id}::uuid` : Prisma.sql`AND r."id" = ${id}::uuid` : Prisma.empty}
    ) r`;
    const from = (id?: string, next = false) => Prisma.sql`${documentAccessFrom(userId)} JOIN ${incident(id, next)}
      ON d."id" = CASE WHEN r."sourceDocumentId" = ${documentId}::uuid THEN r."targetDocumentId" ELSE r."sourceDocumentId" END`;
    const visible = documentVisibilitySql(subject, now);
    if (cursor) {
      const anchor = await tx.$queryRaw<Array<{ createdAt: Date }>>(Prisma.sql`SELECT r."createdAt" FROM ${from(cursor.id)} WHERE ${visible}`);
      if (!anchor.length || (cursor.at && anchor[0].createdAt.toISOString() !== cursor.at)) throw notFound();
    }
    const rows = await tx.$queryRaw<Link[]>(Prisma.sql`SELECT r."id", r."kind", r."sourceDocumentId", r."createdAt", ${summary} AS document,
      (${source.actions.includes("manage_relations")} AND ${documentActionSql(subject, "manage_relations", now)}) AS "canRemove"
      FROM ${from(cursor?.id, true)} WHERE ${visible} ORDER BY r."id" LIMIT 31`);
    const selected = rows.slice(0, 30);
    return {
      relations: selected.map(({ sourceDocumentId, ...row }) => ({ ...row, direction: row.kind === "RELATED" ? "UNDIRECTED" : sourceDocumentId === documentId ? "OUTGOING" : "INCOMING" })),
      nextCursor: rows.length > 30 ? relationCursor(selected.at(-1)!.id, selected.at(-1)!.createdAt, fingerprint) : null,
    };
  }, transactionOptions);
}

/** Reuse the metadata GIN index, then narrow to literal title/code and manageable targets before LIMIT. */
export async function relationCandidates(access: DocumentAccess, q: string, after?: string, request?: FastifyRequest) {
  const query = relationCandidateQuery.parse({ q, after });
  const documentId = access.document.id, userId = access.subject.userId;
  const fingerprint = relationFingerprint("candidates", userId, documentId, query.q);
  const cursor = after ? parseRelationCursor(after, fingerprint) : null;
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('statement_timeout', '5000', true)`;
    await loadDocumentAccess(documentId, userId, "manage_relations", request, tx);
    const now = new Date(), subject = await loadSubject(userId, { now }, tx);
    const from = documentAccessFrom(userId), pattern = searchPattern(query.q);
    const where = Prisma.sql`${documentActionSql(subject, "manage_relations", now)} AND d."id" <> ${documentId}::uuid
      AND ${documentMetadataSearchText} LIKE ${pattern}
      AND (dms_normalize_search(d."title") LIKE ${pattern} OR dms_normalize_search(d."number") LIKE ${pattern})`;
    if (cursor) {
      const anchor = await tx.$queryRaw<Array<{ updatedAt: Date }>>(Prisma.sql`SELECT d."updatedAt" FROM ${from} WHERE ${where} AND d."id" = ${cursor.id}::uuid`);
      if (!anchor.length || (cursor.at && anchor[0].updatedAt.toISOString() !== cursor.at)) throw notFound();
    }
    const rows = await tx.$queryRaw<Array<Summary & { updatedAt: Date }>>(Prisma.sql`
      SELECT d."id", d."title", d."number", d."type", d."status", d."revision", d."updatedAt" FROM ${from} WHERE ${where}
      ${cursor ? Prisma.sql`AND d."id" > ${cursor.id}::uuid` : Prisma.empty} ORDER BY d."id" LIMIT 21`);
    const selected = rows.slice(0, 20);
    return {
      documents: selected.map(({ updatedAt: _updatedAt, ...row }) => { void _updatedAt; return row; }),
      nextCursor: rows.length > 20 ? relationCursor(selected.at(-1)!.id, selected.at(-1)!.updatedAt, fingerprint) : null,
    };
  }, transactionOptions);
}
