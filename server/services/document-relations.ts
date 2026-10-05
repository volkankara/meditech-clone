import { Prisma, type DocumentRelation } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { loadDocumentAccess, type DocumentAccess } from "../access/guard.js";
import { describeGrant } from "../access/subject.js";
import { relationEndpoints, relationKindSchema, type RelationKind } from "../dms/document-relations.js";
import { AppError, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { auditEntry } from "./audit.js";

const pageSize = 30;
const candidatePageSize = 20;
async function visibleTarget(id: string, userId: string) {
  try { return await loadDocumentAccess(id, userId); }
  catch (error) { if (error instanceof AppError && error.statusCode === 404) return null; throw error; }
}
function targetSummary(access: DocumentAccess) {
  const { id, title, number, type, status, revision } = access.document;
  return { id, title, number, type, status, revision };
}
function relationView(row: DocumentRelation, source: DocumentAccess, target: DocumentAccess) {
  const direction = row.kind === "RELATED" ? "UNDIRECTED" : row.sourceDocumentId === source.document.id ? "OUTGOING" : "INCOMING";
  return { id: row.id, kind: relationKindSchema.parse(row.kind), direction, createdAt: row.createdAt, document: targetSummary(target), canRemove: source.actions.includes("manage_relations") && target.actions.includes("manage_relations") };
}
function incident(documentId: string) { return { OR: [{ sourceDocumentId: documentId }, { targetDocumentId: documentId }], removedAt: null }; }

/** Hidden links contribute neither counts, placeholders nor pagination tokens. */
export async function listDocumentRelations(access: DocumentAccess, after?: string) {
  const documentId = access.document.id;
  if (after) {
    const cursor = await prisma.documentRelation.findFirst({ where: { ...incident(documentId), id: after } });
    if (!cursor || !await visibleTarget(cursor.sourceDocumentId === documentId ? cursor.targetDocumentId : cursor.sourceDocumentId, access.subject.userId)) throw notFound();
  }
  const relations: ReturnType<typeof relationView>[] = [];
  let scanned = after;
  while (relations.length <= pageSize) {
    const batch = await prisma.documentRelation.findMany({ where: { ...incident(documentId), ...(scanned ? { id: { gt: scanned } } : {}) }, orderBy: { id: "asc" }, take: 64 });
    if (!batch.length) break;
    for (const row of batch) {
      scanned = row.id;
      const target = await visibleTarget(row.sourceDocumentId === documentId ? row.targetDocumentId : row.sourceDocumentId, access.subject.userId);
      if (target) relations.push(relationView(row, access, target));
      if (relations.length > pageSize) break;
    }
    if (batch.length < 64 || relations.length > pageSize) break;
  }
  const more = relations.length > pageSize;
  return { relations: relations.slice(0, pageSize), nextCursor: more ? relations[pageSize - 1].id : null };
}

/** The target selector uses the same ABAC guard and never returns unmanageable/hidden records. */
export async function relationCandidates(access: DocumentAccess, q: string, after?: string) {
  if (after) {
    const cursor = await visibleTarget(after, access.subject.userId);
    if (!cursor?.actions.includes("manage_relations")) throw notFound();
  }
  const documents: ReturnType<typeof targetSummary>[] = [];
  let scanned = after;
  while (documents.length <= candidatePageSize) {
    const batch = await prisma.document.findMany({
      where: { deletedAt: null, id: { not: access.document.id, ...(scanned ? { gt: scanned } : {}) }, OR: [{ number: { contains: q, mode: "insensitive" } }, { title: { contains: q, mode: "insensitive" } }], space: { deletedAt: null, provisioningStatus: "ACTIVE", closedAt: null } },
      select: { id: true }, orderBy: { id: "asc" }, take: 64,
    });
    if (!batch.length) break;
    for (const row of batch) {
      scanned = row.id;
      const target = await visibleTarget(row.id, access.subject.userId);
      if (target?.actions.includes("manage_relations")) documents.push(targetSummary(target));
      if (documents.length > candidatePageSize) break;
    }
    if (batch.length < 64 || documents.length > candidatePageSize) break;
  }
  const more = documents.length > candidatePageSize;
  return { documents: documents.slice(0, candidatePageSize), nextCursor: more ? documents[candidatePageSize - 1].id : null };
}

async function lockGraphAndDocuments(tx: Prisma.TransactionClient, source: string, target: string) {
  // Take the graph lock in a separate statement before the cycle query (fresh READ COMMITTED snapshot).
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('dms-document-relations-v1', 0))`;
  await tx.$queryRaw`SELECT "id" FROM "Document" WHERE "id" IN (${source}::uuid, ${target}::uuid) ORDER BY "id" FOR UPDATE`;
  // Match the existing document -> space lock order; close/ownership changes cannot race the guards.
  await tx.$queryRaw`
    SELECT "id" FROM "SharedSpace" WHERE "id" IN (
      SELECT "spaceId" FROM "Document" WHERE "id" IN (${source}::uuid, ${target}::uuid)
    ) ORDER BY "id" FOR SHARE
  `;
}
async function assertNoCycle(tx: Prisma.TransactionClient, source: string, target: string, kind: RelationKind) {
  if (kind !== "CONTAINS" && kind !== "SUPERSEDES") return;
  const cycle = await tx.$queryRaw<Array<{ exists: boolean }>>`
    WITH RECURSIVE reachable(id) AS (
      SELECT ${target}::uuid
      UNION
      SELECT r."targetDocumentId" FROM "DocumentRelation" r JOIN reachable p ON r."sourceDocumentId" = p.id
      WHERE r."removedAt" IS NULL AND r."kind" IN ('CONTAINS', 'SUPERSEDES')
    ) SELECT EXISTS(SELECT 1 FROM reachable WHERE id = ${source}::uuid)
  `;
  if (cycle[0]?.exists) throw new AppError(409, "DOCUMENT_RELATION_CYCLE", "Bu ilişki belge hiyerarşisinde döngü oluşturur.");
}
async function relationAudits(tx: Prisma.TransactionClient, request: FastifyRequest, action: string, kind: RelationKind, source: DocumentAccess, target: DocumentAccess) {
  for (const [access, direction] of [[source, kind === "RELATED" ? "UNDIRECTED" : "OUTGOING"], [target, kind === "RELATED" ? "UNDIRECTED" : "INCOMING"]] as const) {
    // Each endpoint's audit intentionally omits the other endpoint's id/title/number and edge id.
    // A later loss of target access must not leak its metadata through the visible document's activity.
    await tx.activityLog.create({ data: auditEntry(request, {
      action, objectId: access.document.id, spaceId: access.space.id, actorRole: describeGrant(access.grant),
      documentVersion: access.document.currentVersion?.sequence, onBehalfOfUserId: access.grant?.onBehalfOf?.userId,
      metadata: { kind, direction },
    }) });
  }
}

export async function createDocumentRelation(request: FastifyRequest, id: string, input: { targetDocumentId: string; kind: RelationKind; sourceRevision: number; targetRevision: number }) {
  const userId = request.auth!.userId;
  const initialSource = await loadDocumentAccess(id, userId, "manage_relations", request);
  const initialTarget = await loadDocumentAccess(input.targetDocumentId, userId, "manage_relations", request);
  const endpoints = relationEndpoints(initialSource.document.id, initialTarget.document.id, input.kind);
  try {
    return await prisma.$transaction(async (tx) => {
      await lockGraphAndDocuments(tx, endpoints.sourceDocumentId, endpoints.targetDocumentId);
      const source = await loadDocumentAccess(initialSource.document.id, userId, "manage_relations", request, tx);
      const target = await loadDocumentAccess(initialTarget.document.id, userId, "manage_relations", request, tx);
      if (source.document.revision !== input.sourceRevision || target.document.revision !== input.targetRevision) throw new AppError(409, "DOCUMENT_CHANGED", "Kaynak veya hedef belge değişti. Yenileyin.");
      if (await tx.documentRelation.findFirst({ where: { ...endpoints, kind: input.kind, removedAt: null } })) throw new AppError(409, "DOCUMENT_RELATION_EXISTS", "Bu belge ilişkisi zaten var.");
      await assertNoCycle(tx, endpoints.sourceDocumentId, endpoints.targetDocumentId, input.kind);
      const row = await tx.documentRelation.create({ data: { ...endpoints, kind: input.kind, createdById: userId } });
      await relationAudits(tx, request, "DOCUMENT_RELATION_ADDED", input.kind, source, target);
      return relationView(row, source, target);
    }, { timeout: 15_000, maxWait: 15_000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new AppError(409, "DOCUMENT_RELATION_EXISTS", "Bu belge ilişkisi zaten var.");
    throw error;
  }
}

export async function removeDocumentRelation(request: FastifyRequest, id: string, relationId: string) {
  const userId = request.auth!.userId;
  const source = await loadDocumentAccess(id, userId, "manage_relations", request);
  const initial = await prisma.documentRelation.findFirst({ where: { ...incident(source.document.id), id: relationId } });
  if (!initial) throw notFound();
  const other = initial.sourceDocumentId === source.document.id ? initial.targetDocumentId : initial.sourceDocumentId;
  await loadDocumentAccess(other, userId, "manage_relations", request);
  return prisma.$transaction(async (tx) => {
    await lockGraphAndDocuments(tx, initial.sourceDocumentId, initial.targetDocumentId);
    const row = await tx.documentRelation.findFirst({ where: { ...incident(source.document.id), id: relationId } });
    if (!row) throw notFound();
    const from = await loadDocumentAccess(row.sourceDocumentId, userId, "manage_relations", request, tx);
    const to = await loadDocumentAccess(row.targetDocumentId, userId, "manage_relations", request, tx);
    await tx.documentRelation.update({ where: { id: row.id }, data: { removedAt: new Date(), removedById: userId } });
    await relationAudits(tx, request, "DOCUMENT_RELATION_REMOVED", relationKindSchema.parse(row.kind), from, to);
    return { removed: true };
  }, { timeout: 15_000, maxWait: 15_000 });
}
