import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../../server/lib/prisma.js";

test("relation migration adds an empty graph without changing old document rows or snapshots", async () => {
  const schemaName = `relation_migration_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set("schema", schemaName);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schemaName}"`);
  const legacy = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    await legacy.$executeRawUnsafe('CREATE TABLE "Document" ("id" UUID PRIMARY KEY, "number" TEXT NOT NULL, "status" TEXT NOT NULL)');
    await legacy.$executeRawUnsafe('CREATE TABLE "DocumentVersion" ("id" UUID PRIMARY KEY, "documentId" UUID NOT NULL, "metadata" JSONB NOT NULL)');
    const id = randomUUID(); const snapshot = { title: "Eski prosedür", number: "PR-SAT-001", dynamicMetadata: { supplier: "Legacy" } };
    await legacy.$executeRaw`INSERT INTO "Document" VALUES (${id}::uuid, 'PR-SAT-001', 'APPROVED')`;
    await legacy.$executeRaw`INSERT INTO "DocumentVersion" VALUES (${randomUUID()}::uuid, ${id}::uuid, ${JSON.stringify(snapshot)}::jsonb)`;
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma", "--file", "prisma/migrations/20261005170000_document_relations/migration.sql"], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    assert.deepEqual(await legacy.$queryRaw`SELECT * FROM "Document"`, [{ id, number: "PR-SAT-001", status: "APPROVED" }]);
    assert.deepEqual(await legacy.$queryRaw`SELECT "metadata" FROM "DocumentVersion"`, [{ metadata: snapshot }]);
    assert.deepEqual(await legacy.$queryRaw`SELECT "id" FROM "DocumentRelation"`, []);
  } finally {
    await legacy.$disconnect();
    await prisma.$executeRawUnsafe(`DROP SCHEMA "${schemaName}" CASCADE`);
  }
});
