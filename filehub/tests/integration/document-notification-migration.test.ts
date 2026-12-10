import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../../server/lib/prisma.js";

test("notification expand migration preserves users, documents, versions, audit and undelivered routing events", async () => {
  const schemaName = `notification_migration_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set("schema", schemaName);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schemaName}"`);
  const legacy = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    await legacy.$executeRawUnsafe('CREATE TABLE "User" ("id" UUID PRIMARY KEY, "username" TEXT NOT NULL)');
    await legacy.$executeRawUnsafe('CREATE TABLE "Document" ("id" UUID PRIMARY KEY, "number" TEXT NOT NULL)');
    await legacy.$executeRawUnsafe('CREATE TABLE "DocumentVersion" ("id" UUID PRIMARY KEY, "metadata" JSONB NOT NULL)');
    await legacy.$executeRawUnsafe('CREATE TABLE "ActivityLog" ("id" UUID PRIMARY KEY, "metadata" JSONB NOT NULL)');
    await legacy.$executeRawUnsafe('CREATE TABLE "DmsOutbox" ("id" UUID PRIMARY KEY, "eventName" TEXT NOT NULL, "payload" JSONB NOT NULL, "status" TEXT NOT NULL, "nextAttemptAt" TIMESTAMP NOT NULL, "createdAt" TIMESTAMP NOT NULL)');
    const id = randomUUID();
    const snapshot = { number: "OLD-01", privateField: "Preserved" };
    const payload = { documentId: id, versionId: randomUUID(), actorId: id };
    await legacy.$executeRaw`INSERT INTO "User" VALUES (${id}::uuid, 'legacy')`;
    await legacy.$executeRaw`INSERT INTO "Document" VALUES (${id}::uuid, 'OLD-01')`;
    await legacy.$executeRaw`INSERT INTO "DocumentVersion" VALUES (${id}::uuid, ${JSON.stringify(snapshot)}::jsonb)`;
    await legacy.$executeRaw`INSERT INTO "ActivityLog" VALUES (${id}::uuid, ${JSON.stringify(snapshot)}::jsonb)`;
    await legacy.$executeRaw`INSERT INTO "DmsOutbox" VALUES (${id}::uuid, 'INTAKE_PROCESSING_COMPLETED', ${JSON.stringify(payload)}::jsonb, 'QUEUED', '2026-10-01'::timestamp, '2026-10-01'::timestamp)`;
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma", "--file", "prisma/migrations/20261005220000_document_notifications/migration.sql"], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    assert.deepEqual(await legacy.$queryRaw`SELECT * FROM "User"`, [{ id, username: "legacy" }]);
    assert.deepEqual(await legacy.$queryRaw`SELECT * FROM "Document"`, [{ id, number: "OLD-01" }]);
    assert.deepEqual(await legacy.$queryRaw`SELECT "metadata" FROM "DocumentVersion"`, [{ metadata: snapshot }]);
    assert.deepEqual(await legacy.$queryRaw`SELECT "metadata" FROM "ActivityLog"`, [{ metadata: snapshot }]);
    assert.deepEqual(await legacy.$queryRaw`SELECT "payload", "status", "deliveryCursor" FROM "DmsOutbox"`, [{ payload, status: "QUEUED", deliveryCursor: null }]);
    assert.deepEqual(await legacy.$queryRaw`SELECT * FROM "Notification"`, []);
    assert.deepEqual(await legacy.$queryRaw`SELECT * FROM "NotificationPreference"`, []);
    await legacy.$executeRaw`INSERT INTO "NotificationPreference" ("userId", "updatedAt") VALUES (${id}::uuid, timezone('utc', now()))`;
    assert.deepEqual(await legacy.$queryRaw`SELECT "workflowEnabled", "processingEnabled", "remindersEnabled" FROM "NotificationPreference"`, [{ workflowEnabled: true, processingEnabled: true, remindersEnabled: true }]);
  } finally {
    await legacy.$disconnect();
    // Only this test's validated UUID-named schema; no public tables or application data are dropped.
    await prisma.$executeRawUnsafe(`DROP SCHEMA "${schemaName}" CASCADE`);
  }
});
