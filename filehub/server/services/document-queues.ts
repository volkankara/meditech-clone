import { Prisma } from "@prisma/client";
import type { AppConfig } from "../config.js";
import { documentAccessFrom, documentPermissionSql, documentVisibilitySql } from "../access/sql.js";
import { loadSubject } from "../access/subject.js";
import { parseQueueCursor, queueCursor, queueFingerprint, queueQuery, type QueueQuery } from "../dms/queue-query.js";
import { notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { documentSearchPredicate } from "./document-search.js";

const pageInfo = (total: number, query: QueueQuery, size: number) => {
  const pages = Math.max(1, Math.ceil(total / size));
  return { total, pages, page: query.after ? query.page : Math.min(query.page, pages) };
};

/** FIFO pagination after SQL authorization, not a capped candidate universe followed by a memory filter. */
export async function listIntakeDocuments(userId: string, spaceId: string, input: QueueQuery = { page: 1 }, config: Pick<AppConfig, "NODE_ENV"> = { NODE_ENV: "production" }) {
  const query = queueQuery.parse(input); const size = query.paged ? 30 : 100;
  const fingerprint = queueFingerprint("intake", userId, spaceId, query);
  const cursor = query.after ? parseQueueCursor(query.after, fingerprint) : null;
  return prisma.$transaction(async (tx) => {
    const now = new Date(); const subject = await loadSubject(userId, { now }, tx);
    const from = documentAccessFrom(userId);
    const where = Prisma.sql`${documentVisibilitySql(subject, now)} AND d."spaceId" = ${spaceId}::uuid AND s."kind" = 'INTAKE'
      ${query.q ? Prisma.sql`AND ${documentSearchPredicate(query.q, config)}` : Prisma.empty}`;
    if (cursor) {
      const anchor = await tx.$queryRaw<Array<{ createdAt: Date }>>(Prisma.sql`SELECT d."createdAt" FROM ${from} WHERE ${where} AND d."id" = ${cursor.id}::uuid`);
      if (!anchor.length || anchor[0].createdAt.toISOString() !== cursor.at) throw notFound();
    }
    const [count] = await tx.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`SELECT count(*) AS total FROM ${from} WHERE ${where}`);
    const info = pageInfo(Number(count.total), query, size);
    const selected = await tx.$queryRaw<Array<{ id: string; createdAt: Date }>>(Prisma.sql`SELECT d."id", d."createdAt" FROM ${from} WHERE ${where}
      ${cursor ? Prisma.sql`AND (d."createdAt", d."id") > (${cursor.at}::timestamp, ${cursor.id}::uuid)` : Prisma.empty}
      ORDER BY d."createdAt", d."id" LIMIT ${size + 1} ${cursor ? Prisma.empty : Prisma.sql`OFFSET ${(info.page - 1) * size}`}`);
    const ids = selected.slice(0, size);
    const rows = ids.length ? await tx.document.findMany({ where: { id: { in: ids.map((row) => row.id) } }, include: { currentVersion: true, intakeRecord: { include: { targetSpace: { select: { id: true, name: true } } } } } }) : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    return { ...info, documents: ids.map((row) => byId.get(row.id)!), nextCursor: selected.length > size ? queueCursor(ids.at(-1)!.id, ids.at(-1)!.createdAt, fingerprint) : null };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000, maxWait: 15_000 });
}

/** The worker backlog is filtered through each job's document policy before LIMIT and COUNT. */
export async function pendingJobs(userId: string, input: QueueQuery = { page: 1 }, config: Pick<AppConfig, "NODE_ENV"> = { NODE_ENV: "production" }) {
  const query = queueQuery.parse(input); const size = query.paged ? 30 : 100;
  const fingerprint = queueFingerprint("jobs", userId, query.space, query);
  const cursor = query.after ? parseQueueCursor(query.after, fingerprint) : null;
  return prisma.$transaction(async (tx) => {
    const now = new Date(); const subject = await loadSubject(userId, { now }, tx);
    const from = Prisma.sql`${documentAccessFrom(userId)} JOIN "DocumentVersion" v ON v."documentId" = d."id" JOIN "DocumentJob" j ON j."versionId" = v."id"`;
    const where = Prisma.sql`${documentVisibilitySql(subject, now)} AND j."status" <> 'READY'
      ${query.space ? Prisma.sql`AND d."spaceId" = ${query.space}::uuid` : Prisma.empty}
      ${query.q ? Prisma.sql`AND ${documentSearchPredicate(query.q, config)}` : Prisma.empty}`;
    if (cursor) {
      const anchor = await tx.$queryRaw<Array<{ createdAt: Date }>>(Prisma.sql`SELECT j."createdAt" FROM ${from} WHERE ${where} AND j."id" = ${cursor.id}::uuid`);
      if (!anchor.length || anchor[0].createdAt.toISOString() !== cursor.at) throw notFound();
    }
    const [count] = await tx.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`SELECT count(*) AS total FROM ${from} WHERE ${where}`);
    const info = pageInfo(Number(count.total), query, size);
    const selected = await tx.$queryRaw<Array<{ id: string; createdAt: Date; canProcess: boolean }>>(Prisma.sql`
      SELECT j."id", j."createdAt", (${documentPermissionSql(subject, "document.edit", now)} AND s."closedAt" IS NULL AND v."malwareScan" <> 'INFECTED'
        AND NOT (j."status" = 'PROCESSING' AND COALESCE(j."leaseUntil" > ${now.toISOString()}::timestamp, FALSE))) AS "canProcess"
      FROM ${from} WHERE ${where} ${cursor ? Prisma.sql`AND (j."createdAt", j."id") > (${cursor.at}::timestamp, ${cursor.id}::uuid)` : Prisma.empty}
      ORDER BY j."createdAt", j."id" LIMIT ${size + 1} ${cursor ? Prisma.empty : Prisma.sql`OFFSET ${(info.page - 1) * size}`}`);
    const ids = selected.slice(0, size);
    const rows = ids.length ? await tx.documentJob.findMany({ where: { id: { in: ids.map((row) => row.id) } }, include: { version: { select: { id: true, filename: true, mime: true, sequence: true, document: { select: { id: true, title: true, spaceId: true, currentVersionId: true } } } } } }) : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    return { ...info, jobs: ids.map(({ id, canProcess }) => {
      const job = byId.get(id)!; const doc = job.version.document;
      return { id: job.id, status: job.status, attempts: job.attempts, error: job.error, createdAt: job.createdAt, leaseUntil: job.leaseUntil, nextAttemptAt: job.nextAttemptAt, deadLetterAt: job.deadLetterAt,
        versionId: job.version.id, filename: job.version.filename, mime: job.version.mime, sequence: job.version.sequence, documentId: doc.id, title: doc.title, spaceId: doc.spaceId, isCurrent: doc.currentVersionId === job.version.id, canProcess };
    }), nextCursor: selected.length > size ? queueCursor(ids.at(-1)!.id, ids.at(-1)!.createdAt, fingerprint) : null };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000, maxWait: 15_000 });
}
