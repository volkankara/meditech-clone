import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../../server/lib/prisma.js";

test("search expand migration indexes existing data without rewriting documents, page text or snapshots", async () => {
  const schemaName = `search_migration_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("schema", schemaName);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schemaName}"`);
  const legacy = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    await legacy.$executeRawUnsafe('CREATE TABLE "Document" ("id" UUID PRIMARY KEY, "spaceId" UUID, "title" TEXT, "number" TEXT, "project" TEXT, "company" TEXT, "tags" TEXT, "type" TEXT, "codeDepartment" TEXT, "typeSchemaId" UUID, "deletedAt" TIMESTAMP, "updatedAt" TIMESTAMP)');
    await legacy.$executeRawUnsafe('CREATE TABLE "DocumentPage" ("id" UUID PRIMARY KEY, "text" TEXT, "searchText" TEXT)');
    await legacy.$executeRawUnsafe('CREATE TABLE "DocumentVersion" ("id" UUID PRIMARY KEY, "metadata" JSONB)');
    await legacy.$executeRawUnsafe('CREATE TABLE "User" ("id" UUID PRIMARY KEY, "username" TEXT, "displayName" TEXT)');
    await legacy.$executeRawUnsafe('CREATE TABLE "SharedSpace" ("id" UUID PRIMARY KEY, "department" TEXT)');
    const id = randomUUID();
    const original = { title: "İŞLEM %_", type: "Eski tür", secret: "Snapshot unchanged" };
    await legacy.$executeRaw`INSERT INTO "Document" ("id", "title", "type", "updatedAt") VALUES (${id}::uuid, ${original.title}, ${original.type}, timestamp '2025-02-01')`;
    await legacy.$executeRaw`INSERT INTO "DocumentVersion" VALUES (${id}::uuid, ${JSON.stringify(original)}::jsonb)`;
    await legacy.$executeRaw`INSERT INTO "DocumentPage" VALUES (${id}::uuid, 'Özgün metin', 'ozgun metin')`;
    const before = await legacy.$queryRaw`SELECT row_to_json(d) AS document FROM "Document" d`;
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma", "--file", "prisma/migrations/20261005180000_document_search_indexes/migration.sql"], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    assert.deepEqual(await legacy.$queryRaw`SELECT row_to_json(d) AS document FROM "Document" d`, before);
    assert.deepEqual(await legacy.$queryRaw`SELECT "metadata" FROM "DocumentVersion"`, [{ metadata: original }]);
    assert.deepEqual(await legacy.$queryRaw`SELECT "text", "searchText" FROM "DocumentPage"`, [{ text: "Özgün metin", searchText: "ozgun metin" }]);
    assert.deepEqual(await legacy.$queryRaw`SELECT "id" FROM "Document" WHERE dms_document_search("title", "number", "project", "company", "tags", "type", "codeDepartment") LIKE '%islem%'`, [{ id }]);
    const indexes = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_indexes WHERE schemaname = ${schemaName} AND indexname LIKE '%search%'`;
    assert.equal(indexes[0].count, 4n);
    await legacy.$executeRawUnsafe('ALTER TABLE "Document" ADD COLUMN "createdAt" TIMESTAMP DEFAULT NOW()');
    await legacy.$executeRawUnsafe('CREATE TABLE "DocumentJob" ("id" UUID PRIMARY KEY, "status" TEXT, "createdAt" TIMESTAMP, "error" TEXT)');
    await legacy.$executeRaw`INSERT INTO "DocumentJob" VALUES (${id}::uuid, 'QUEUED', timestamp '2025-02-01', 'original error')`;
    const documentsBefore = await legacy.$queryRaw`SELECT row_to_json(d) AS document FROM "Document" d`;
    const jobsBefore = await legacy.$queryRaw`SELECT row_to_json(j) AS job FROM "DocumentJob" j`;
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma", "--file", "prisma/migrations/20261005190000_document_queue_indexes/migration.sql"], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    assert.deepEqual(await legacy.$queryRaw`SELECT row_to_json(d) AS document FROM "Document" d`, documentsBefore);
    assert.deepEqual(await legacy.$queryRaw`SELECT row_to_json(j) AS job FROM "DocumentJob" j`, jobsBefore);
    const fifo = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_indexes WHERE schemaname = ${schemaName} AND indexname LIKE '%fifo_idx'`;
    assert.equal(fifo[0].count, 2n);
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma", "--file", "prisma/migrations/20261005200000_document_export_index/migration.sql"], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    assert.deepEqual(await legacy.$queryRaw`SELECT row_to_json(d) AS document FROM "Document" d`, documentsBefore);
    assert.deepEqual(await legacy.$queryRaw`SELECT row_to_json(j) AS job FROM "DocumentJob" j`, jobsBefore);
    const globalFifo = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_indexes WHERE schemaname = ${schemaName} AND indexname = 'Document_export_fifo_idx'`;
    assert.equal(globalFifo[0].count, 1n);
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma", "--file", "prisma/migrations/20261005200100_document_export_materialized_snapshot/migration.sql"], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    assert.deepEqual(await legacy.$queryRaw`SELECT row_to_json(d) AS document FROM "Document" d`, documentsBefore);
    const removedGlobal = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_indexes WHERE schemaname = ${schemaName} AND indexname = 'Document_export_fifo_idx'`;
    assert.equal(removedGlobal[0].count, 0n);
  } finally {
    await legacy.$disconnect();
    await prisma.$executeRawUnsafe(`DROP SCHEMA "${schemaName}" CASCADE`);
    await prisma.$disconnect();
  }
});
