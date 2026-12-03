import { Prisma } from "@prisma/client";
import { loadDocumentAccess } from "../access/guard.js";
import { assigneeCandidates } from "../access/assignees.js";
import { documentAccessFrom, documentVisibilitySql } from "../access/sql.js";
import { loadSubject } from "../access/subject.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { Permission, hasPermission } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import { effectivePermissions } from "./access.js";
import { auditEntry, createActivityAudit, type AuditRequestContext } from "./audit.js";

export const person = { id: true, displayName: true, username: true } as const;
const versionInfo = { id: true, sequence: true, metadata: true, document: { select: { id: true, title: true, number: true } } } as const;
type DB = Prisma.TransactionClient;

function releasedVersion({ metadata, document, ...version }: Prisma.DocumentVersionGetPayload<{ select: typeof versionInfo }>) {
  const saved = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : {};
  return { ...version, document: { id: document.id,
    title: typeof saved.title === "string" && saved.title ? saved.title : document.title,
    number: typeof saved.number === "string" && saved.number ? saved.number : document.number } };
}

export async function qualitySpace(db: DB, spaceId: string, actor: string, write = false) {
  const space = await db.sharedSpace.findFirst({ where: { id: spaceId, kind: "SHARED", deletedAt: null, provisioningStatus: "ACTIVE" },
    include: { members: { where: { userId: actor }, select: { permissions: true } } } });
  if (!space) throw notFound("Kalite alanı bulunamadı.");
  const { permissions, isOwner } = effectivePermissions(space, space.members[0]?.permissions, actor);
  if ((!isOwner && space.closedAt) || !hasPermission(permissions, Permission.VIEW)) throw notFound("Kalite alanı bulunamadı.");
  if (write && space.closedAt) throw new AppError(409, "SPACE_CLOSED", "Kapalı alanda kalite kaydı değiştirilemez.");
  return { space, permissions };
}

export async function requireQualityWriter(db: DB, spaceId: string, actor: string) {
  const { permissions } = await qualitySpace(db, spaceId, actor, true);
  if (!hasPermission(permissions, Permission.UPLOAD)) throw forbidden("Bu alanda kalite kaydı açma yetkiniz yok.");
  return permissions;
}

export async function recordCaseOpening(db: DB, request: AuditRequestContext,
  record: { id: string; spaceId: string; description: string; reporterId: string }, source?: { findingId: string } | { complaintId: string } | { calibrationId: string }) {
  await db.qualityEvent.create({ data: {
    caseId: record.id, actorId: record.reporterId, kind: "Açıldı", note: record.description,
  } });
  await createActivityAudit(auditEntry(request, {
    objectType: "quality_case", objectId: record.id, spaceId: record.spaceId, action: "QUALITY_CASE_CREATED",
    metadata: source,
  }), db);
}

export async function versionAccess(db: DB, id: string, spaceId: string, actor: string, requireCurrent = false) {
  const version = await db.documentVersion.findUnique({ where: { id }, select: { id: true, documentId: true } });
  if (!version) throw notFound("Belge sürümü bulunamadı.");
  if (requireCurrent) await db.$queryRaw`SELECT id FROM "Document" WHERE id = ${version.documentId}::uuid FOR SHARE`;
  const access = await loadDocumentAccess(version.documentId, actor, undefined, undefined, db);
  if (access.space.id !== spaceId) throw notFound("Belge bu ortak alanda bulunamadı.");
  if (requireCurrent && (access.document.releasedVersionId !== id || ["ARCHIVED", "CANCELLED"].includes(access.document.status))) {
    throw new AppError(409, "RELEASE_CHANGED", "Güncel, yayımlanmış bir sürüm seçin.");
  }
  return access;
}

export async function caseCandidates(db: DB, spaceId: string, actor: string, versionId?: string | null) {
  const { space } = await qualitySpace(db, spaceId, actor);
  const eligible = versionId ? await assigneeCandidates(await versionAccess(db, versionId, spaceId, actor), null, true, db) : null;
  const members = space.visibility === "PRIVATE" ? await db.spaceMember.findMany({ where: { spaceId }, select: { userId: true, permissions: true } }) : null;
  const allowedIds = members && new Set([space.ownerId, ...members.filter(m => hasPermission(m.permissions, Permission.VIEW)).map(m => m.userId)]);
  const directory = await db.user.findMany({ where: {
    status: "ACTIVE", deletedAt: null, ...(eligible ? { id: { in: eligible.map(u => u.id) } } : {}),
    ...(allowedIds ? { AND: { id: { in: [...allowedIds] } } } : {}),
  }, select: person, orderBy: [{ displayName: "asc" }, { id: "asc" }] });
  return directory;
}

export async function requireCandidate(db: DB, spaceId: string, userId: string, versionId?: string | null) {
  const user = await db.user.findFirst({ where: { id: userId, status: "ACTIVE", deletedAt: null }, select: person });
  if (!user) throw forbidden("Etkin ve kayda erişimi olan bir sorumlu seçin.");
  await qualitySpace(db, spaceId, userId);
  if (versionId) await versionAccess(db, versionId, spaceId, userId);
}

export async function releasedChoices(spaceId: string, actor: string) {
  const subject = await loadSubject(actor);
  return prisma.$queryRaw(Prisma.sql`SELECT v.id, COALESCE(NULLIF(v.metadata->>'title',''),d.title) AS title,
    COALESCE(NULLIF(v.metadata->>'number',''),d.number) AS number, v.sequence FROM ${documentAccessFrom(actor)}
    JOIN "DocumentVersion" v ON v.id = d."releasedVersionId" WHERE d."spaceId" = ${spaceId}::uuid
    AND ${documentVisibilitySql(subject)} AND d.status NOT IN ('ARCHIVED','CANCELLED') ORDER BY title, number, v.id`);
}

export async function caseList(actor: string, spaceId?: string) {
  const subject = await loadSubject(actor);
  return prisma.$queryRaw(Prisma.sql`SELECT q.id, q.number, q.title, q.status, q."dueAt", s.name AS "spaceName", u."displayName" AS "ownerName",
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'description',a.description,'owner',au."displayName",'dueAt',a."dueAt",
      'overdue',a."dueAt" < (now() AT TIME ZONE 'Europe/Istanbul')::date) ORDER BY a."dueAt",a.id)
      FROM "QualityAction" a JOIN "User" au ON au.id = a."assigneeId" WHERE a."caseId" = q.id AND a."completedAt" IS NULL), '[]'::jsonb) AS "openActions",
    (q.status <> 'CLOSED' AND (q."dueAt" < (now() AT TIME ZONE 'Europe/Istanbul')::date OR EXISTS (
      SELECT 1 FROM "QualityAction" a WHERE a."caseId" = q.id AND a."completedAt" IS NULL AND a."dueAt" < (now() AT TIME ZONE 'Europe/Istanbul')::date))) AS overdue
    FROM "QualityCase" q JOIN "SharedSpace" s ON s.id = q."spaceId"
    JOIN "User" u ON u.id = q."ownerId" LEFT JOIN "SpaceMember" m ON m."spaceId" = s.id AND m."userId" = ${actor}::uuid
    WHERE s."deletedAt" IS NULL AND s."provisioningStatus" = 'ACTIVE' AND (s."closedAt" IS NULL OR s."ownerId" = ${actor}::uuid)
    AND (s."ownerId" = ${actor}::uuid OR s.visibility = 'COMPANY_PUBLIC' OR (COALESCE(m.permissions,0) & 1) <> 0)
    AND (q."versionId" IS NULL OR EXISTS (SELECT 1 FROM ${documentAccessFrom(actor)} JOIN "DocumentVersion" v ON v."documentId" = d.id
      WHERE v.id = q."versionId" AND d."spaceId" = q."spaceId" AND ${documentVisibilitySql(subject)}))
    ${spaceId ? Prisma.sql`AND q."spaceId" = ${spaceId}::uuid` : Prisma.empty}
    ORDER BY overdue DESC, (q.status = 'CLOSED'), q."dueAt", q.number DESC`);
}

export async function caseAccess(db: DB, id: string, actor: string, write = false) {
  if (write) await db.$queryRaw`SELECT id FROM "QualityCase" WHERE id = ${id}::uuid FOR UPDATE`;
  const record = await db.qualityCase.findUnique({ where: { id }, include: {
    owner: { select: person }, reporter: { select: person }, version: { select: versionInfo },
    finding: { select: { id: true, number: true, title: true } },
    complaint: { select: { id: true, number: true, title: true } },
    actions: { include: { assignee: { select: person } }, orderBy: { createdAt: "asc" } },
  } });
  if (!record) throw notFound("Uygunsuzluk kaydı bulunamadı.");
  const { space, permissions } = await qualitySpace(db, record.spaceId, actor, write);
  if (record.versionId) await versionAccess(db, record.versionId, record.spaceId, actor);
  const canPlan = !space.closedAt && (record.ownerId === actor || hasPermission(permissions, Permission.EDIT));
  const canVerify = !space.closedAt && hasPermission(permissions, Permission.APPROVE) && record.ownerId !== actor &&
    !record.actions.some(a => a.assigneeId === actor);
  return { record, canPlan, canVerify };
}

export async function visibleQualityEvidence(spaceId: string, actor: string, items: { evidenceVersionId: string | null }[]) {
  const evidenceIds = [...new Set(items.map(item => item.evidenceVersionId).filter((v): v is string => v !== null))];
  const visible = new Map<string, ReturnType<typeof releasedVersion>>();
  await Promise.all(evidenceIds.map(async evidenceVersionId => {
      try {
        await versionAccess(prisma, evidenceVersionId, spaceId, actor);
        const version = await prisma.documentVersion.findUnique({ where: { id: evidenceVersionId }, select: versionInfo });
        if (version) visible.set(evidenceVersionId, releasedVersion(version));
      } catch (error) {
        if (!(error instanceof AppError) || ![403, 404].includes(error.statusCode)) throw error;
      }
  }));
  return function withEvidence<T extends { evidenceVersionId: string | null }>({ evidenceVersionId, ...row }: T) {
    return { ...row, evidenceDocument: evidenceVersionId ? visible.get(evidenceVersionId) ?? null : null };
  };
}

export async function caseDetail(id: string, actor: string) {
  const { record, canPlan, canVerify } = await caseAccess(prisma, id, actor);
  const events = await prisma.qualityEvent.findMany({ where: { caseId: id }, include: { actor: { select: person } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const withEvidence = await visibleQualityEvidence(record.spaceId, actor, [...record.actions, ...events]);
  const calibration = await prisma.qualityCalibration.findUnique({ where: { caseId: id }, select: { id: true, device: { select: { id: true, name: true, serial: true } } } });
  return { ...record, calibration, version: record.version && releasedVersion(record.version),
    actions: record.actions.map(withEvidence), events: events.map(withEvidence), canPlan, canVerify, actor };
}

