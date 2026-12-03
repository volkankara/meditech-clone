import { Prisma } from "@prisma/client";
import { documentAccessFrom, documentVisibilitySql } from "../access/sql.js";
import { loadSubject } from "../access/subject.js";
import { prisma } from "../lib/prisma.js";

const localDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Istanbul" });

// Keep notices free of document content. Recheck the source and permissions whenever they are shown.
function openDeadlines(day: string) {
  return Prisma.sql`
    SELECT 'READ' AS kind, v.id AS source, r."userId" AS assignee, s."ownerId" AS manager, r."dueOn" AS due,
      d.id AS target, d."spaceId" AS area, d.id AS document, COALESCE(NULLIF(v.metadata->>'title',''),d.title) AS title, v.sequence AS number
    FROM "ReleaseReadReceipt" r JOIN "DocumentVersion" v ON v.id=r."versionId" JOIN "Document" d ON d."releasedVersionId"=v.id
    JOIN "SharedSpace" s ON s.id=d."spaceId"
    WHERE r."acknowledgedAt" IS NULL AND r."withdrawnAt" IS NULL AND r."dueOn" < ${day}::date
      AND d."deletedAt" IS NULL AND d.status NOT IN ('ARCHIVED','CANCELLED')
      AND s."closedAt" IS NULL AND s."deletedAt" IS NULL AND s."provisioningStatus"='ACTIVE'
    UNION ALL
    SELECT 'ACTION', a.id, a."assigneeId", q."ownerId", a."dueAt", q.id, q."spaceId", v."documentId", a.description, q.number
    FROM "QualityAction" a JOIN "QualityCase" q ON q.id=a."caseId" JOIN "SharedSpace" s ON s.id=q."spaceId"
    LEFT JOIN "DocumentVersion" v ON v.id=q."versionId"
    WHERE q.status <> 'CLOSED' AND a."completedAt" IS NULL AND a."dueAt" < ${day}::date
      AND s."closedAt" IS NULL AND s."deletedAt" IS NULL AND s."provisioningStatus"='ACTIVE'`;
}
export async function enqueueQualityDeadlines(now = new Date(), recipient?: string) {
  const day = localDay.format(now);
  return prisma.$executeRaw(Prisma.sql`WITH active AS (${openDeadlines(day)}), candidates AS (
    SELECT kind, source, assignee, due, assignee AS recipient FROM active
    UNION ALL SELECT kind, source, assignee, due, manager FROM active WHERE manager <> assignee AND due <= ${day}::date - 3
  )
  INSERT INTO "QualityDeadlineNotice" (kind,"sourceId","assigneeId","recipientId","dueOn")
  SELECT c.kind,c.source,c.assignee,c.recipient,c.due FROM candidates c
  JOIN "User" u ON u.id=c.recipient AND u.status='ACTIVE' AND u."deletedAt" IS NULL
  LEFT JOIN "NotificationPreference" p ON p."userId"=c.recipient
  WHERE COALESCE(p."remindersEnabled",true) ${recipient ? Prisma.sql`AND c.recipient=${recipient}::uuid` : Prisma.empty}
    AND NOT EXISTS (SELECT 1 FROM "QualityDeadlineNotice" n WHERE (n.kind,n."sourceId",n."assigneeId",n."recipientId",n."dueOn")=(c.kind,c.source,c.assignee,c.recipient,c.due))
  ORDER BY c.due,c.kind,c.source,c.recipient LIMIT 250 ON CONFLICT DO NOTHING`);
}

export async function qualityDeadlines(actor: string, now = new Date()) {
  const day = localDay.format(now);
  const exists = await prisma.qualityDeadlineNotice.findFirst({ where: { recipientId: actor }, select: { id: true } });
  if (!exists) return [];
  const subject = await loadSubject(actor);
  return prisma.$queryRaw<
    Array<{
      id: string;
      kind: string;
      target: string;
      title: string;
      number: number;
      dueOn: Date;
      createdAt: Date;
      escalated: boolean;
    }>
  >(Prisma.sql`WITH active AS (${openDeadlines(day)})
    SELECT n.id,n.kind,a.target,a.title,a.number,a.due AS "dueOn",n."createdAt",(n."recipientId" <> a.assignee) AS escalated
    FROM "QualityDeadlineNotice" n JOIN active a ON (n.kind,n."sourceId",n."assigneeId",n."dueOn")=(a.kind,a.source,a.assignee,a.due)
    JOIN "SharedSpace" sp ON sp.id=a.area LEFT JOIN "SpaceMember" sm ON sm."spaceId"=sp.id AND sm."userId"=${actor}::uuid
    LEFT JOIN "NotificationPreference" p ON p."userId"=${actor}::uuid
    WHERE n."recipientId"=${actor}::uuid AND COALESCE(p."remindersEnabled",true)
      AND (a.assignee=${actor}::uuid OR (a.manager=${actor}::uuid AND a.due <= ${day}::date - 3))
      AND (a.kind='READ' OR sp."ownerId"=${actor}::uuid OR sp.visibility='COMPANY_PUBLIC' OR (COALESCE(sm.permissions,0) & 1) <> 0)
      AND (a.document IS NULL OR EXISTS (SELECT 1 FROM ${documentAccessFrom(actor)} WHERE d.id=a.document AND ${documentVisibilitySql(subject)}))
    ORDER BY a.due,n.kind,n.id`);
}
