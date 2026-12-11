import { Prisma } from "@prisma/client";
import type { AppConfig } from "../config.js";
import { pendingStatuses } from "../access/catalog.js";
import { documentAccessFrom, documentVisibilitySql } from "../access/sql.js";
import { loadSubject } from "../access/subject.js";
import { normalizeSearchText } from "../dms/domain.js";
import { fieldDefinitionsSchema, validateDynamicMetadata } from "../dms/dynamic-metadata.js";
import { documentCursor, documentListQuery, parseDocumentCursor, searchFingerprint, searchPattern, type DocumentListQuery } from "../dms/search-query.js";
import { AppError, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { activeTaskSql } from "./document-tasks.js";
import { flowPermissionSql } from "../access/flow-access.js";

const pageSize = 30;
export const documentMetadataSearchText = Prisma.sql`dms_document_search(d."title", d."number", d."project", d."company", d."tags", d."type", d."codeDepartment")`;
const trustedVersion = (config: Pick<AppConfig, "NODE_ENV">) => Prisma.sql`v."processing" = 'READY' AND v."malwareScan" = 'CLEAN' ${config.NODE_ENV === "production" ? Prisma.sql`AND v."scanEngine" = 'clamav-clamd'` : Prisma.empty}`;

/** Independent indexable branches avoid a correlated page lookup and metadata scan for every document. */
export function documentSearchPredicate(value: string, config: Pick<AppConfig, "NODE_ENV">): Prisma.Sql {
  const normalized = normalizeSearchText(value).trim();
  const tokens = normalized.split(/\s+/).filter(Boolean);
  return Prisma.sql`d."id" IN (
    SELECT d."id" FROM "Document" d WHERE d."deletedAt" IS NULL AND ${Prisma.join(tokens.map((token) => Prisma.sql`${documentMetadataSearchText} LIKE ${searchPattern(token)}`), " AND ")}
    UNION SELECT v."documentId" FROM "DocumentPage" p JOIN "DocumentVersion" v ON v."id" = p."versionId"
      JOIN "Document" current_doc ON current_doc."currentVersionId" = v."id" AND current_doc."deletedAt" IS NULL
      WHERE ${trustedVersion(config)} AND p."searchText" LIKE ${searchPattern(normalized)}
    UNION SELECT d."id" FROM "User" u JOIN "Document" d ON d."createdById" = u."id" WHERE d."deletedAt" IS NULL
      AND ${Prisma.join(tokens.map((token) => Prisma.sql`dms_normalize_search(u."username" || ' ' || u."displayName") LIKE ${searchPattern(token)}`), " AND ")}
    UNION SELECT d."id" FROM "SharedSpace" search_space JOIN "Document" d ON d."spaceId" = search_space."id" WHERE d."deletedAt" IS NULL
      AND ${Prisma.join(tokens.map((token) => Prisma.sql`dms_normalize_search(coalesce(search_space."department", '')) LIKE ${searchPattern(token)}`), " AND ")}
    UNION SELECT d."id" FROM "Document" d WHERE d."deletedAt" IS NULL
      AND (d."externalNumber" <> '' OR d."externalIssuer" <> '')
      AND ${Prisma.join(tokens.map((token) => Prisma.sql`dms_normalize_search(d."externalNumber" || ' ' || d."externalIssuer") LIKE ${searchPattern(token)}`), " AND ")}
  )`;
}

async function filters(tx: Prisma.TransactionClient, query: DocumentListQuery, config: Pick<AppConfig, "NODE_ENV">) {
  const parts: Prisma.Sql[] = [];
  const statuses = query.status?.split(",").map((value) => value.trim()).filter(Boolean) ?? [];
  if (query.queue === "pending") parts.push(Prisma.sql`d."status"::text IN (${Prisma.join([...pendingStatuses])})`);
  else if (statuses.length) parts.push(Prisma.sql`d."status"::text IN (${Prisma.join(statuses)})`);
  else parts.push(Prisma.sql`d."status" NOT IN ('ARCHIVED', 'CANCELLED')`);
  if (query.space) parts.push(Prisma.sql`d."spaceId" = ${query.space}::uuid`);
  if (query.type) parts.push(Prisma.sql`d."type" = ${query.type}`);
  if (query.confidentiality) parts.push(Prisma.sql`d."confidentiality" = ${query.confidentiality}::"DocumentConfidentiality"`);
  if (query.project) parts.push(Prisma.sql`dms_normalize_search(d."project") LIKE ${searchPattern(query.project)}`);
  if (query.company) parts.push(Prisma.sql`dms_normalize_search(d."company") LIKE ${searchPattern(query.company)}`);
  if (query.tags) parts.push(Prisma.sql`dms_normalize_search(d."tags") LIKE ${searchPattern(query.tags)}`);
  if (query.department) parts.push(Prisma.sql`(dms_normalize_search(s."department") LIKE ${searchPattern(query.department)} OR dms_normalize_search(d."codeDepartment") LIKE ${searchPattern(query.department)})`);
  if (query.owner) parts.push(Prisma.sql`EXISTS (SELECT 1 FROM "User" u WHERE u."id" = d."createdById" AND dms_normalize_search(u."username" || ' ' || u."displayName") LIKE ${searchPattern(query.owner)})`);
  if (query.dateFrom) parts.push(Prisma.sql`d."documentDate" >= ${query.dateFrom}`);
  if (query.dateTo) parts.push(Prisma.sql`d."documentDate" <> '' AND d."documentDate" <= ${query.dateTo}`);
  if (query.expiryFrom) parts.push(Prisma.sql`d."expiry" >= ${query.expiryFrom}`);
  if (query.expiryTo) parts.push(Prisma.sql`d."expiry" <> '' AND d."expiry" <= ${query.expiryTo}`);
  if (query.typeSchema) {
    const schema = await tx.documentTypeSchema.findUnique({ where: { id: query.typeSchema }, include: { definition: { select: { name: true } } } });
    if (!schema || (query.type && schema.definition.name !== query.type)) throw new AppError(400, "DOCUMENT_FILTER_SCHEMA_INVALID", "Alan filtresi şeması seçilen belge türüyle eşleşmiyor.");
    const fields = fieldDefinitionsSchema.parse(schema.fields).map((field) => ({ ...field, required: false }));
    const metadata = validateDynamicMetadata(query.metadata ?? {}, fields);
    parts.push(Prisma.sql`d."typeSchemaId" = ${schema.id}::uuid`);
    if (Object.keys(metadata).length) parts.push(Prisma.sql`d."dynamicMetadata" @> ${JSON.stringify(metadata)}::jsonb`);
  }
  if (normalizeSearchText(query.q ?? "").trim()) parts.push(documentSearchPredicate(query.q!, config));
  return Prisma.sql`(${Prisma.join(parts, " AND ")})`;
}

/** Full SQL-authorized result set, bounded hydration and cursor navigation; page numbers remain compatible. */
export async function listDocuments(userId: string, input: DocumentListQuery, config: Pick<AppConfig, "NODE_ENV">) {
  const query = documentListQuery.parse(input);
  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const subject = await loadSubject(userId, { now }, tx);
    const from = documentAccessFrom(userId);
    const mine=Prisma.sql`(d."assigneeId"=${userId}::uuid OR ${activeTaskSql(userId)} OR ${flowPermissionSql(subject.flowMember,"document.view")})`;
    const where = Prisma.sql`${documentVisibilitySql(subject, now)} AND ${await filters(tx, query, config)} ${query.queue === "mine" ? Prisma.sql`AND ${mine}` : Prisma.empty}`;
    const fingerprint = searchFingerprint(userId, query);
    const cursor = query.after ? parseDocumentCursor(query.after, fingerprint) : null;
    if (cursor) {
      const anchor = await tx.$queryRaw<Array<{ updatedAt: Date }>>(Prisma.sql`SELECT d."updatedAt" FROM ${from} WHERE ${where} AND d."id" = ${cursor.id}::uuid`);
      if (!anchor.length) throw notFound();
      if (anchor[0].updatedAt.toISOString() !== new Date(cursor.at).toISOString()) throw new AppError(409, "DOCUMENT_CURSOR_CHANGED", "Sayfa sınırındaki belge değişti. İlk sayfadan başlayın.");
    }
    // Evaluate policy and normalized filters once. Repeating the full scan for count
    // and IDs can exceed the transaction budget on large filtered inventories.
    const result = await tx.$queryRaw<Array<{ total: bigint; id: string | null; updatedAt: Date | null; mine: boolean | null }>>(Prisma.sql`
      WITH matches AS MATERIALIZED (SELECT d."id", d."updatedAt" FROM ${from} WHERE ${where}),
      totals AS (SELECT count(*) AS total FROM matches)
      SELECT totals.total, d."id", d."updatedAt", ${mine} AS mine
      FROM totals LEFT JOIN LATERAL (
        SELECT matches."id" FROM matches
        ${cursor ? Prisma.sql`WHERE (matches."updatedAt", matches."id") < (${cursor.at}::timestamp, ${cursor.id}::uuid)` : Prisma.empty}
        ORDER BY matches."updatedAt" DESC, matches."id" DESC LIMIT ${pageSize + 1}
        ${cursor ? Prisma.empty : Prisma.sql`OFFSET ((LEAST(${query.page}::bigint, GREATEST(1, (totals.total + ${pageSize - 1}) / ${pageSize})) - 1) * ${pageSize})`}
      ) selected ON TRUE LEFT JOIN "Document" d ON d."id" = selected."id" LEFT JOIN "SharedSpace" s ON s.id=d."spaceId"
      ORDER BY d."updatedAt" DESC, d."id" DESC
    `);
    const total = Number(result[0].total);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = cursor ? query.page : Math.min(query.page, pages);
    const ids = result.flatMap((row) => row.id === null ? [] : [{ id: row.id, updatedAt: row.updatedAt!, mine: Boolean(row.mine) }]);
    const selected = ids.slice(0, pageSize);
    const rows = selected.length ? await tx.document.findMany({ where: { id: { in: selected.map((row) => row.id) } }, include: {
      currentVersion: { select: { id: true, filename: true, mime: true, size: true, pageCount: true, processing: true, error: true, malwareScan: true, scanEngine: true } },
      space: { select: { id: true, name: true, kind: true, department: true } }, assignee: { select: { id: true, displayName: true } }, createdBy: { select: { id: true, displayName: true } },
    } }) : [];
    const versions = rows.flatMap((row) => row.currentVersion?.processing === "READY" && row.currentVersion.malwareScan === "CLEAN" && (config.NODE_ENV !== "production" || row.currentVersion.scanEngine === "clamav-clamd") ? [row.currentVersion.id] : []);
    const hits = query.q?.trim() && versions.length ? await tx.$queryRaw<Array<{ versionId: string; number: number; excerpt: string }>>(Prisma.sql`
      SELECT DISTINCT ON ("versionId") "versionId", "number", substring("text" FROM 1 FOR 240) AS excerpt FROM "DocumentPage"
      WHERE "versionId" IN (${Prisma.join(versions.map((id) => Prisma.sql`${id}::uuid`))}) AND "searchText" LIKE ${searchPattern(normalizeSearchText(query.q).trim())}
      ORDER BY "versionId", "number"
    `) : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    const byVersion = new Map(hits.map((row) => [row.versionId, row]));
    return {
      documents: selected.map(({ id, mine }) => {
        const row = byId.get(id)!; const hit = row.currentVersion ? byVersion.get(row.currentVersion.id) : undefined;
        return { ...row, currentVersion: row.currentVersion ? { ...row.currentVersion, size: row.currentVersion.size.toString() } : null, mine: Boolean(mine), matchPage: hit?.number ?? null, excerpt: hit?.excerpt ?? null };
      }),
      total, page, pages, nextCursor: ids.length > pageSize ? documentCursor(selected.at(-1)!.id, selected.at(-1)!.updatedAt, fingerprint) : null,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000, maxWait: 15_000 });
}

/** Exact aggregates over the same SQL policy; no 5,000-record ceiling or version/page hydration. */
export async function documentStats(userId: string) {
  return prisma.$transaction(async (tx) => {
    const now = new Date(); const subject = await loadSubject(userId, { now }, tx);
    const today = now.toISOString().slice(0, 10); const horizon = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
    const active = Prisma.sql`d."status" NOT IN ('ARCHIVED', 'CANCELLED')`;
    const [row] = await tx.$queryRaw<Array<Record<string, bigint>>>(Prisma.sql`
      SELECT count(*) FILTER (WHERE ${active}) AS total,
        count(*) FILTER (WHERE d."status"::text IN (${Prisma.join([...pendingStatuses])})) AS review,
        count(*) FILTER (WHERE (((d."assigneeId" = ${userId}::uuid OR ${activeTaskSql(userId)}) AND d."status" <> 'APPROVED') OR ${flowPermissionSql(subject.flowMember,"document.view")}) AND ${active}) AS assigned,
        count(*) FILTER (WHERE d."status" IN ('RETURNED', 'REJECTED')) AS returned,
        COALESCE(sum(v."pageCount"), 0)::bigint AS pages, COALESCE(sum(v."size"), 0)::bigint AS bytes,
        count(*) FILTER (WHERE ${active} AND d."expiry" >= ${today} AND d."expiry" <= ${horizon}) AS expiring,
        count(*) FILTER (WHERE v."id" IS NOT NULL AND v."processing" <> 'READY') AS pending,
        count(*) FILTER (WHERE d."status" = 'ARCHIVED') AS archived, count(*) FILTER (WHERE d."status" = 'CANCELLED') AS cancelled
      FROM ${documentAccessFrom(userId)} LEFT JOIN "DocumentVersion" v ON v."id" = d."currentVersionId" WHERE ${documentVisibilitySql(subject, now)}
    `);
    return { total: Number(row.total), review: Number(row.review), assigned: Number(row.assigned), returned: Number(row.returned), pages: Number(row.pages), bytes: row.bytes.toString(), expiring: Number(row.expiring), pending: Number(row.pending), archived: Number(row.archived), cancelled: Number(row.cancelled) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 });
}
