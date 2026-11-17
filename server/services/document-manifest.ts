import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { documentAccessFrom, documentPermissionSql, documentVisibilitySql } from "../access/sql.js";
import { loadSubject } from "../access/subject.js";
import { createManifestFile, manifestCancelled, manifestLimits, manifestTooLarge } from "../dms/manifest-file.js";
import { AppError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";

type Anchor = { id: string; createdAt: Date };
type Identity = Anchor & { spaceId: string; unitId: string | null; confidentiality: string; createdById: string; assigneeId: string | null; currentVersionId: string | null; canHistory: boolean };
const identity = (row: Identity) => `${JSON.stringify([row.id, row.spaceId, row.unitId, row.confidentiality, row.createdById, row.assigneeId, row.currentVersionId, row.canHistory])}\n`;
const nextDocument = (anchor: Anchor | undefined) => anchor ? Prisma.sql`AND (m."createdAt", m."id") > (${anchor.createdAt.toISOString()}::timestamp, ${anchor.id}::uuid)` : Prisma.empty;
const transactionOptions = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: manifestLimits.timeoutMs, maxWait: 5000 };
async function materializeVisibility(tx: Prisma.TransactionClient, userId: string, now: Date) {
  const subject = await loadSubject(userId, { now }, tx);
  await tx.$executeRaw`SET LOCAL statement_timeout = '15s'`;
  await tx.$executeRaw`SET LOCAL work_mem = '8MB'`;
  // Transaction-local identifiers, no persistent shadow ACL; both commit and rollback remove this table.
  await tx.$executeRaw(Prisma.sql`CREATE TEMP TABLE dms_manifest_documents ON COMMIT DROP AS
    SELECT d."id", d."createdAt", d."spaceId", s."unitId", d."confidentiality", d."createdById", d."assigneeId", d."currentVersionId",
      ${documentPermissionSql(subject, "document.view_history", now)} AS "canHistory"
    FROM ${documentAccessFrom(userId)} WHERE ${documentVisibilitySql(subject, now)}`);
  await tx.$executeRaw`CREATE UNIQUE INDEX ON dms_manifest_documents ("id")`;
  await tx.$executeRaw`CREATE INDEX ON dms_manifest_documents ("createdAt", "id")`;
  await tx.$executeRaw`ANALYZE dms_manifest_documents`;
}

/** Bounded preparation plus a second, fresh policy snapshot before any artifact is served. */
export async function prepareDocumentManifest(userId: string, signal?: AbortSignal) {
  const file = await createManifestFile(signal);
  try {
    const result = await prisma.$transaction(async (tx) => {
      const now = new Date(); await materializeVisibility(tx, userId, now);
      const digest = createHash("sha256");
      const counts = { documents: 0, versions: 0, spaces: 0 };
      await file.append(`{"format":"buray-file-hub-document-manifest-v1","exportedAt":${JSON.stringify(now.toISOString())},"spaces":[`);
      let spaceAnchor: string | undefined;
      while (true) {
        manifestCancelled(signal);
        const rows = await tx.$queryRaw<Array<{ id: string; name: string; kind: string }>>(Prisma.sql`SELECT DISTINCT s."id", s."name", s."kind" FROM dms_manifest_documents m JOIN "SharedSpace" s ON s."id" = m."spaceId" WHERE TRUE
          ${spaceAnchor ? Prisma.sql`AND s."id" > ${spaceAnchor}::uuid` : Prisma.empty} ORDER BY s."id" LIMIT ${manifestLimits.batchRows}`);
        for (const row of rows) { await file.append(`${counts.spaces++ ? "," : ""}${JSON.stringify(row)}`); }
        if (rows.length < manifestLimits.batchRows) break;
        spaceAnchor = rows.at(-1)!.id;
      }
      await file.append('],"documents":[');
      let anchor: Anchor | undefined;
      while (true) {
        manifestCancelled(signal);
        const selected = await tx.$queryRaw<Array<Identity & { bytes: number }>>(Prisma.sql`SELECT m.*, octet_length(row_to_json(d)::text) AS bytes
          FROM dms_manifest_documents m JOIN "Document" d ON d."id" = m."id" WHERE TRUE ${nextDocument(anchor)} ORDER BY m."createdAt", m."id" LIMIT ${manifestLimits.batchRows}`);
        if (selected.some((row) => row.bytes > manifestLimits.rowBytes)) throw manifestTooLarge();
        const documents = selected.length ? await tx.document.findMany({ where: { id: { in: selected.map((row) => row.id) } } }) : [];
        const byId = new Map(documents.map((row) => [row.id, row]));
        for (const row of selected) {
          digest.update(identity(row));
          await file.append(`${counts.documents++ ? "," : ""}${JSON.stringify(byId.get(row.id)!)}`);
        }
        if (selected.length < manifestLimits.batchRows) break;
        anchor = selected.at(-1)!;
      }
      await file.append('],"versions":[');
      let versionAnchor: { documentId: string; sequence: number } | undefined;
      while (true) {
        manifestCancelled(signal);
        const selected = await tx.$queryRaw<Array<{ id: string; documentId: string; sequence: number; bytes: number }>>(Prisma.sql`
          SELECT v."id", v."documentId", v."sequence", octet_length(row_to_json(v)::text) AS bytes
          FROM dms_manifest_documents m JOIN "DocumentVersion" v ON v."documentId" = m."id" WHERE (m."canHistory" OR v."id" = m."currentVersionId")
          ${versionAnchor ? Prisma.sql`AND (v."documentId", v."sequence") > (${versionAnchor.documentId}::uuid, ${versionAnchor.sequence})` : Prisma.empty}
          ORDER BY v."documentId", v."sequence" LIMIT ${manifestLimits.batchRows}`);
        if (selected.some((row) => row.bytes > manifestLimits.rowBytes)) throw manifestTooLarge();
        const versions = selected.length ? await tx.documentVersion.findMany({ where: { id: { in: selected.map((row) => row.id) } } }) : [];
        const byId = new Map(versions.map((row) => [row.id, row]));
        for (const row of selected) {
          const { storagePath: _storagePath, size, ...rest } = byId.get(row.id)!; void _storagePath;
          await file.append(`${counts.versions++ ? "," : ""}${JSON.stringify({ ...rest, size: size.toString() })}`);
        }
        if (selected.length < manifestLimits.batchRows) break;
        versionAnchor = selected.at(-1)!;
      }
      await file.append("]}"); await file.finish();
      return { ...counts, exportedAt: now.toISOString(), digest: digest.digest("hex") };
    }, transactionOptions);
    const validateVisibility = async () => {
      manifestCancelled(signal);
      const digest = await prisma.$transaction(async (tx) => {
        const now = new Date(); await materializeVisibility(tx, userId, now);
        const digest = createHash("sha256"); let anchor: Anchor | undefined;
        while (true) {
          manifestCancelled(signal);
          const rows = await tx.$queryRaw<Identity[]>(Prisma.sql`SELECT m.* FROM dms_manifest_documents m WHERE TRUE
            ${nextDocument(anchor)} ORDER BY m."createdAt", m."id" LIMIT 1000`);
          for (const row of rows) digest.update(identity(row));
          if (rows.length < 1000) break;
          anchor = rows.at(-1)!;
        }
        return digest.digest("hex");
      }, transactionOptions);
      if (digest !== result.digest) throw new AppError(409, "DOCUMENT_EXPORT_CHANGED", "Envanter hazırlanırken erişilebilir belge kümesi değişti. Dışa aktarımı yeniden başlatın.");
    };
    return { ...result, bytes: file.bytes, path: file.path, stream: file.stream, dispose: file.dispose, validateVisibility };
  } catch (error) { await file.dispose(); throw error; }
}
