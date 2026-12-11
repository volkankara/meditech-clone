import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { documentAccessFrom, documentPermissionSql, documentVisibilitySql } from "../access/sql.js";
import { loadSubject } from "../access/subject.js";
import { createInventoryPdf, type InventoryRow } from "../dms/inventory-pdf.js";
import { createManifestFile, manifestCancelled, manifestLimits } from "../dms/manifest-file.js";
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

/** Bounded preparation of the PDF inventory plus a second, fresh policy snapshot before any artifact is served. */
export async function prepareDocumentManifest(userId: string, signal?: AbortSignal) {
  const file = await createManifestFile(signal);
  try {
    const result = await prisma.$transaction(async (tx) => {
      const now = new Date(); await materializeVisibility(tx, userId, now);
      const digest = createHash("sha256");
      const [counts] = await tx.$queryRaw<Array<{ documents: number; spaces: number }>>`SELECT count(*)::int AS "documents", count(DISTINCT "spaceId")::int AS "spaces" FROM dms_manifest_documents`;
      const exporter = await tx.user.findUnique({ where: { id: userId }, select: { displayName: true } });
      const pdf = createInventoryPdf({ exportedAt: now, exporterName: exporter?.displayName ?? "", total: counts.documents });
      let anchor: Anchor | undefined;
      while (true) {
        manifestCancelled(signal);
        const selected = await tx.$queryRaw<Array<Identity & Omit<InventoryRow, "confidentiality">>>(Prisma.sql`WITH batch AS MATERIALIZED (SELECT m.* FROM dms_manifest_documents m WHERE TRUE ${nextDocument(anchor)} ORDER BY m."createdAt", m."id" LIMIT ${manifestLimits.batchRows}) SELECT m.*, d."number", d."title", d."type", d."status",
            d."documentDate", d."expiry", s."name" AS "spaceName", v."sequence" AS "versionSequence"
          FROM batch m JOIN "Document" d ON d."id" = m."id" JOIN "SharedSpace" s ON s."id" = m."spaceId"
          LEFT JOIN "DocumentVersion" v ON v."id" = m."currentVersionId"
          ORDER BY m."createdAt", m."id"`);
        for (const row of selected) {
          digest.update(identity(row));
          pdf.addRow({ ...row, confidentiality: row.confidentiality as InventoryRow["confidentiality"] });
        }
        if (selected.length < manifestLimits.batchRows) break;
        anchor = selected.at(-1)!;
      }
      manifestCancelled(signal);
      await file.append(pdf.finish()); await file.finish();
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
