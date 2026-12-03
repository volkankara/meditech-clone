import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../../server/lib/prisma.js";

test("retention migration is expand-only, legacy data unassigned, rules checked and policy revisions immutable", async () => {
  const schemaName = `retention_migration_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set("schema", schemaName);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schemaName}"`);
  const legacy = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    await legacy.$executeRawUnsafe('CREATE TABLE "DocumentTypeDefinition" ("id" UUID PRIMARY KEY, "name" TEXT NOT NULL)');
    await legacy.$executeRawUnsafe('CREATE TABLE "Document" ("id" UUID PRIMARY KEY, "number" TEXT NOT NULL, "hold" BOOLEAN NOT NULL)');
    await legacy.$executeRawUnsafe('CREATE TABLE "DocumentVersion" ("id" UUID PRIMARY KEY, "metadata" JSONB NOT NULL)');
    await legacy.$executeRawUnsafe('CREATE TABLE "ActivityLog" ("id" UUID PRIMARY KEY, "metadata" JSONB NOT NULL)');
    const id = randomUUID(), policyId = randomUUID(), ruleId = randomUUID(), snapshot = { number: "LEGACY", privateField: "kept" };
    await legacy.$executeRaw`INSERT INTO "DocumentTypeDefinition" VALUES (${id}::uuid, 'Legacy')`;
    await legacy.$executeRaw`INSERT INTO "Document" VALUES (${id}::uuid, 'LEGACY', true)`;
    await legacy.$executeRaw`INSERT INTO "DocumentVersion" VALUES (${id}::uuid, ${JSON.stringify(snapshot)}::jsonb)`;
    await legacy.$executeRaw`INSERT INTO "ActivityLog" VALUES (${id}::uuid, ${JSON.stringify(snapshot)}::jsonb)`;
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma", "--file", "prisma/migrations/20261005230000_document_retention_policies/migration.sql"], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    assert.deepEqual(await legacy.$queryRaw`SELECT * FROM "Document"`, [{ id, number: "LEGACY", hold: true, retentionSchemaId: null, retentionStartAt: null }]);
    for (const table of ["DocumentVersion", "ActivityLog"]) assert.deepEqual(await legacy.$queryRawUnsafe(`SELECT "metadata" FROM "${table}"`), [{ metadata: snapshot }]);
    assert.deepEqual(await legacy.$queryRaw`SELECT * FROM "RetentionPolicy"`, []);
    await legacy.$executeRaw`INSERT INTO "RetentionPolicy" ("id", "name", "typeId") VALUES (${policyId}::uuid, 'Policy', ${id}::uuid)`;
    assert.deepEqual(await legacy.$queryRaw`SELECT "active", "currentVersion" FROM "RetentionPolicy"`, [{ active: false, currentVersion: 1 }]);
    const insert = (days: number | null, approvals: number) => legacy.$executeRaw`INSERT INTO "RetentionPolicySchema" ("id", "policyId", "version", "basis", "disposition", "retentionDays", "requiredApprovals", "createdById") VALUES (${ruleId}::uuid, ${policyId}::uuid, 1, 'CREATED', 'REVIEW', ${days}, ${approvals}, ${id}::uuid)`;
    await assert.rejects(insert(null, 2)); await assert.rejects(insert(0, 2)); await assert.rejects(insert(1, 1));
    await insert(1, 2);
    await assert.rejects(legacy.$executeRaw`UPDATE "RetentionPolicySchema" SET "retentionDays" = 5 WHERE "id" = ${ruleId}::uuid`);
    await assert.rejects(legacy.$executeRaw`DELETE FROM "RetentionPolicySchema" WHERE "id" = ${ruleId}::uuid`);
  } finally {
    await legacy.$disconnect();
    // Only this test's UUID-owned isolated schema; never the application/public schema.
    await prisma.$executeRawUnsafe(`DROP SCHEMA "${schemaName}" CASCADE`);
  }
});
