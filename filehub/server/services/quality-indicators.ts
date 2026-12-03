import { Prisma } from "@prisma/client";
import { documentAccessFrom, documentPermissionSql, documentVisibilitySql } from "../access/sql.js";
import { loadSubject } from "../access/subject.js";
import { prisma } from "../lib/prisma.js";
import { qualitySpace } from "./quality.js";

export async function qualityIndicators(actor: string, spaceId: string) {
  const { space } = await qualitySpace(prisma, spaceId, actor);
  const subject = await loadSubject(actor);
  const now = new Date();
  const visible = documentVisibilitySql(subject, now);
  const canAssign = documentPermissionSql(subject, "document.assign", now);
  return prisma.$transaction(
    async (tx) => {
      const readings = space.closedAt
        ? []
        : await tx.$queryRaw<{ id: string; title: string; sequence: number; pending: number }[]>(Prisma.sql`
      SELECT d.id,COALESCE(NULLIF(v.metadata->>'title',''),d.title) AS title,v.sequence,COUNT(*)::int AS pending
      FROM ${documentAccessFrom(actor)} JOIN "DocumentVersion" v ON v.id=d."releasedVersionId"
      JOIN "ReleaseReadReceipt" r ON r."versionId"=v.id
      WHERE s.id=${spaceId}::uuid AND s."closedAt" IS NULL AND ${visible} AND d.status NOT IN ('ARCHIVED','CANCELLED')
        AND r."withdrawnAt" IS NULL AND r."acknowledgedAt" IS NULL AND (r."userId"=${actor}::uuid OR ${canAssign})
      GROUP BY d.id,v.id ORDER BY title,d.id`);
      const actions = space.closedAt
        ? []
        : await tx.$queryRaw<
            { id: string; caseId: string; number: number; description: string; dueAt: Date }[]
          >(Prisma.sql`
      SELECT a.id,q.id AS "caseId",q.number,a.description,a."dueAt" FROM "QualityAction" a JOIN "QualityCase" q ON q.id=a."caseId"
      WHERE q."spaceId"=${spaceId}::uuid AND q.status <> 'CLOSED' AND a."completedAt" IS NULL
        AND a."dueAt" < (now() AT TIME ZONE 'Europe/Istanbul')::date AND (q."versionId" IS NULL OR EXISTS (
          SELECT 1 FROM ${documentAccessFrom(actor)} JOIN "DocumentVersion" v ON v."documentId"=d.id
          WHERE v.id=q."versionId" AND d."spaceId"=q."spaceId" AND ${visible}))
      ORDER BY a."dueAt",q.number,a.id`);
      const responses = await tx.$queryRaw<{ id: string; number: number; title: string; days: number }[]>`
      SELECT c.id,c.number,c.title, MIN(e."respondedOn") - c."receivedOn" AS days
      FROM "CustomerComplaint" c JOIN "ComplaintEvent" e ON e."complaintId"=c.id AND e.kind='RESPONSE'
      WHERE c."spaceId"=${spaceId}::uuid GROUP BY c.id ORDER BY c.number DESC`;
      return {
        readings,
        pending: readings.reduce((n, r) => n + r.pending, 0),
        actions,
        responses,
        averageDays: responses.length ? responses.reduce((n, r) => n + r.days, 0) / responses.length : null,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
