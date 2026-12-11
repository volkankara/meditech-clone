// SQL projection of the existing Subject/catalogue policy, not a second role/permission store.
// Aliases d (Document), s (SharedSpace), m (this user's SpaceMember) are fixed internal identifiers.
import { Prisma } from "@prisma/client";
import { flowPermissionSql } from "./flow-access.js";
import { confidentialityRank, confidentialPermissionThreshold, documentActions, legacyPermissionMap, type DocumentAction, type PermissionKey } from "./catalog.js";
import { holdBlockedActions, readOnlyActions, type GrantScope } from "./policy.js";
import { unitPath, type SubjectDetails } from "./subject.js";

const or = (parts: Prisma.Sql[]) => parts.length ? Prisma.sql`(${Prisma.join(parts, " OR ")})` : Prisma.sql`FALSE`;
const own = (userId: string) => Prisma.sql`(d."createdById" = ${userId}::uuid OR COALESCE(d."assigneeId" = ${userId}::uuid, FALSE))`;
const bitPermissions = () => Prisma.sql`(COALESCE(m."permissions", 0) | CASE WHEN s."visibility" = 'COMPANY_PUBLIC' THEN 3 ELSE 0 END)`;

function covers(entry: { scope: GrantScope; unitIds: readonly string[] | null; spaceId?: string; documentId?: string }, subject: SubjectDetails): Prisma.Sql {
  switch (entry.scope) {
    case "OWN": return Prisma.sql`d."createdById" = ${subject.userId}::uuid`;
    case "ASSIGNED": return own(subject.userId);
    case "ORGANIZATION": return Prisma.sql`TRUE`;
    case "SPACE": return entry.spaceId ? Prisma.sql`d."spaceId" = ${entry.spaceId}::uuid` : Prisma.sql`FALSE`;
    case "DOCUMENT": return entry.documentId ? Prisma.sql`d."id" = ${entry.documentId}::uuid` : Prisma.sql`FALSE`;
    case "TEAM":
    case "UNIT":
    case "UNITS": {
      if (entry.unitIds === null) return Prisma.sql`(${own(subject.userId)} OR s."unitId" IS NOT NULL)`;
      const ids = entry.scope === "TEAM" ? [...entry.unitIds] : [...new Set([
        ...entry.unitIds,
        ...[...subject.units.keys()].filter((id) => unitPath(subject.units, id).some((ancestor) => entry.unitIds!.includes(ancestor))),
      ])];
      const units = ids.length ? Prisma.sql`COALESCE(s."unitId" IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}), FALSE)` : Prisma.sql`FALSE`;
      return Prisma.sql`(${own(subject.userId)} OR ${units})`;
    }
    default: return Prisma.sql`FALSE`;
  }
}
function legacyPermission(permission: PermissionKey, userId: string): Prisma.Sql {
  const bits = legacyPermissionMap.filter((entry) => entry.permissions.includes(permission)).reduce((mask, entry) => mask | entry.bit, 0);
  const member = permission === "document.view_confidential" ? Prisma.sql`(${bitPermissions()} & 64) <> 0` : bits ? Prisma.sql`(${bitPermissions()} & ${bits}) <> 0` : Prisma.sql`FALSE`;
  const owner = bits || permission === "document.view_confidential" || permission === "document.manage_access" ? Prisma.sql`s."ownerId" = ${userId}::uuid` : Prisma.sql`FALSE`;
  return Prisma.sql`(${owner} OR ${member})`;
}
function documentGrant(userId: string, now: Date, predicate: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`EXISTS (SELECT 1 FROM "DocumentAccessGrant" dg WHERE dg."documentId" = d."id" AND dg."userId" = ${userId}::uuid
    AND dg."revokedAt" IS NULL AND (dg."expiresAt" IS NULL OR dg."expiresAt" > ${now.toISOString()}::timestamp) AND ${predicate})`;
}
/** Same matching DENY wins as findGrant; document grants implicitly include view and clearance >=4 includes confidential. */
export function documentPermissionSql(subject: SubjectDetails, permission: PermissionKey, now: Date): Prisma.Sql {
  const deny = or(subject.denials.filter((entry) => entry.permission === permission).map((entry) => covers(entry, subject)));
  const grants = subject.grants.filter((entry) => entry.permission === permission).map((entry) => covers(entry, subject));
  const granted = permission === "document.view" ? Prisma.sql`TRUE` : permission === "document.view_confidential"
    ? Prisma.sql`(dg."clearance" >= 4 OR dg."permissions" @> ${JSON.stringify([permission])}::jsonb)`
    : Prisma.sql`dg."permissions" @> ${JSON.stringify([permission])}::jsonb`;
  return Prisma.sql`(NOT ${deny} AND ${or([...grants, legacyPermission(permission, subject.userId), documentGrant(subject.userId, now, granted), flowPermissionSql(subject.flowMember,permission)])})`;
}
/** Join only this user's membership; no candidate document universe or record ceiling is materialized in Node. */
export function documentAccessFrom(userId: string): Prisma.Sql {
  return Prisma.sql`"Document" d JOIN "SharedSpace" s ON s."id" = d."spaceId"
    LEFT JOIN "SpaceMember" m ON m."spaceId" = s."id" AND m."userId" = ${userId}::uuid`;
}
/** canSee + guard's deleted/provisioning checks; closed spaces retain read access exactly as document detail does. */
export function documentVisibilitySql(subject: SubjectDetails, now = new Date()): Prisma.Sql {
  const level = Prisma.sql`CASE d."confidentiality" ${Prisma.join(Object.entries(confidentialityRank).map(([name, rank]) => Prisma.sql`WHEN ${name}::"DocumentConfidentiality" THEN ${rank}`), " ")} END`;
  const legacyClearance = Prisma.sql`CASE WHEN s."ownerId" = ${subject.userId}::uuid THEN 5
    WHEN (${bitPermissions()} & 64) <> 0 THEN 4 WHEN (${bitPermissions()} & 8) <> 0 THEN 3 ELSE 2 END`;
  const clearance = or([
    ...subject.grants.filter((entry) => entry.permission === "document.view").map((entry) => Prisma.sql`(${covers(entry, subject)} AND ${entry.clearance} >= ${level})`),
    Prisma.sql`(${legacyPermission("document.view", subject.userId)} AND ${legacyClearance} >= ${level})`,
    documentGrant(subject.userId, now, Prisma.sql`dg."clearance" >= ${level}`),
    flowPermissionSql(subject.flowMember,"document.view",level),
  ]);
  return Prisma.sql`(d."deletedAt" IS NULL AND s."deletedAt" IS NULL AND s."provisioningStatus" = 'ACTIVE'
    AND ${documentPermissionSql(subject, "document.view", now)}
    AND (${own(subject.userId)} OR (${clearance} AND (${level} < ${confidentialPermissionThreshold} OR ${documentPermissionSql(subject, "document.view_confidential", now)}))))`;
}

/** Project evaluate's catalogue and shared state rules; never infer actions from a role name. */
export function documentActionSql(subject: SubjectDetails, action: DocumentAction, now = new Date()): Prisma.Sql {
  const parts = [documentVisibilitySql(subject, now)];
  if (action === "view") return parts[0];
  const spec = documentActions[action];
  parts.push(documentPermissionSql(subject, spec.permission, now));
  if (spec.statuses.length) parts.push(Prisma.sql`d."status"::text IN (${Prisma.join([...spec.statuses])})`);
  if (action === "edit") parts.push(Prisma.sql`NOT (d."status" = 'APPROVED' AND s."kind" = 'SHARED' AND s."unitId" IS NOT NULL)`);
  if (!readOnlyActions.has(action)) parts.push(Prisma.sql`s."closedAt" IS NULL`);
  if (holdBlockedActions.has(action)) parts.push(Prisma.sql`NOT d."hold"`);
  return Prisma.sql`(${Prisma.join(parts, " AND ")})`;
}
