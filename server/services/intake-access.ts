import { Prisma } from "@prisma/client";
import { documentAccessFrom, documentVisibilitySql } from "../access/sql.js";
import { loadSubject } from "../access/subject.js";
import { AppError, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { getSpaceAccess, hasCoreFullAccess } from "./access.js";

/** DMS discovery does not confer FileHub membership or storage permissions. */
export async function listAccessibleIntakeSpaces(userId: string) {
  const now = new Date();
  const [subject, fullAccess] = await Promise.all([loadSubject(userId, { now }), hasCoreFullAccess(userId)]);
  return prisma.$queryRaw<Array<{ id: string; name: string; closedAt: Date | null }>>(Prisma.sql`
    SELECT i."id", i."name", i."closedAt" FROM "SharedSpace" i
    WHERE i."kind" = 'INTAKE' AND i."deletedAt" IS NULL AND i."provisioningStatus" = 'ACTIVE'
      AND (${fullAccess} OR i."ownerId" = ${userId}::uuid
        OR (i."closedAt" IS NULL AND (i."visibility" = 'COMPANY_PUBLIC'
          OR EXISTS (SELECT 1 FROM "SpaceMember" im WHERE im."spaceId" = i."id" AND im."userId" = ${userId}::uuid AND (im."permissions" & 1) <> 0)))
        OR EXISTS (SELECT 1 FROM ${documentAccessFrom(userId)}
          WHERE d."spaceId" = i."id" AND ${documentVisibilitySql(subject, now)}))
    ORDER BY i."name", i."id"`);
}

export async function getIntakeReadAccess(spaceId: string, userId: string) {
  try {
    const access = await getSpaceAccess(spaceId, userId);
    if (access.space.kind !== "INTAKE") throw notFound("Belge kabul alanı bulunamadı.");
    return { ...access, documentOnly: false };
  } catch (error) {
    if (!(error instanceof AppError) || error.statusCode !== 404) throw error;
  }
  const now = new Date();
  const subject = await loadSubject(userId, { now });
  const [visible] = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT d."id" FROM ${documentAccessFrom(userId)}
    WHERE d."spaceId" = ${spaceId}::uuid AND s."kind" = 'INTAKE' AND ${documentVisibilitySql(subject, now)} LIMIT 1`);
  if (!visible) throw notFound("Belge kabul alanı bulunamadı.");
  const space = await prisma.sharedSpace.findFirst({ where: { id: spaceId, kind: "INTAKE", deletedAt: null, provisioningStatus: "ACTIVE" } });
  if (!space) throw notFound("Belge kabul alanı bulunamadı.");
  return { space, permissions: 0, isOwner: false, documentOnly: true };
}
