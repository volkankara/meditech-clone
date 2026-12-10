import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../../server/lib/prisma.js";

test("finding migration preserves a closed audit-sourced DÖF and enforces the scope and uniqueness of new links", async () => {
  const schema = "finding_migration_" + randomUUID().replaceAll("-", "");
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("schema", schema);
  await prisma.$executeRawUnsafe('CREATE SCHEMA "' + schema + '"');
  const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  const [actor, space, otherSpace, legacyCase, finding, linkedCase, event] = Array.from({ length: 7 }, () => randomUUID());
  try {
    await db.$executeRawUnsafe('CREATE TABLE "User" (id UUID PRIMARY KEY)');
    await db.$executeRawUnsafe('CREATE TABLE "SharedSpace" (id UUID PRIMARY KEY)');
    await db.$executeRawUnsafe('CREATE TABLE "QualityCase" (id UUID PRIMARY KEY, "spaceId" UUID NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL)');
    await db.$executeRawUnsafe('CREATE TABLE "QualityEvent" (id UUID PRIMARY KEY, "caseId" UUID REFERENCES "QualityCase"(id), "actorId" UUID REFERENCES "User"(id), note TEXT NOT NULL)');
    await db.$executeRaw`INSERT INTO "User" VALUES (${actor}::uuid)`;
    await db.$executeRaw`INSERT INTO "SharedSpace" VALUES (${space}::uuid), (${otherSpace}::uuid)`;
    await db.$executeRaw`INSERT INTO "QualityCase" VALUES (${legacyCase}::uuid, ${space}::uuid, 'İç denetim', 'CLOSED')`;
    await db.$executeRaw`INSERT INTO "QualityEvent" VALUES (${event}::uuid, ${legacyCase}::uuid, ${actor}::uuid, 'Etkinlik doğrulandı')`;
    const history = await db.$queryRaw`SELECT * FROM "QualityEvent"`;
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute",
      "--schema", "prisma/schema.prisma", "--file", "prisma/migrations/20261203000100_internal_audit_findings/migration.sql"],
      { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    assert.deepEqual(await db.$queryRaw`SELECT * FROM "QualityCase"`, [
      { id: legacyCase, spaceId: space, source: "İç denetim", status: "CLOSED", findingId: null },
    ]);
    assert.deepEqual(await db.$queryRaw`SELECT * FROM "QualityEvent"`, history);
    assert.deepEqual(await db.$queryRaw`SELECT * FROM "InternalAuditFinding"`, []);
    await db.$executeRaw`INSERT INTO "InternalAuditFinding" (id, "spaceId", "reporterId", "auditReference", title, description)
      VALUES (${finding}::uuid, ${space}::uuid, ${actor}::uuid, 'İD-17', 'Ara kontrol', 'Kayıt eksik')`;
    const insertCase = (id: string, area: string, source: string) => db.$executeRaw`
      INSERT INTO "QualityCase" (id, "spaceId", source, status, "findingId") VALUES (${id}::uuid, ${area}::uuid, ${source}, 'OPEN', ${finding}::uuid)`;
    const sqlState = (code: string) => (error: unknown) =>
      error instanceof Prisma.PrismaClientKnownRequestError && error.meta?.code === code;
    await assert.rejects(insertCase(randomUUID(), otherSpace, "İç denetim"), sqlState("23503"));
    await assert.rejects(insertCase(randomUUID(), space, "Saha"), sqlState("23514"));
    await insertCase(linkedCase, space, "İç denetim");
    await assert.rejects(insertCase(randomUUID(), space, "İç denetim"), sqlState("23505"));
    assert.deepEqual(await db.$queryRaw`SELECT id FROM "QualityCase" WHERE "findingId" = ${finding}::uuid`, [{ id: linkedCase }]);
  } finally {
    await db.$disconnect();
    await prisma.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE');
  }
});
