import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../../server/lib/prisma.js";

test("storage journal expand migrations preserve legacy records, enforce durable document locks and use UTC defaults", async () => {
  const schemaName = `storage_migration_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set("schema", schemaName);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schemaName}"`);
  const legacy = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    await legacy.$executeRawUnsafe('CREATE TABLE "SharedSpace" ("id" UUID PRIMARY KEY, "usedBytes" BIGINT NOT NULL, "quotaBytes" BIGINT NOT NULL)');
    await legacy.$executeRawUnsafe('CREATE TABLE "Document" ("id" UUID PRIMARY KEY, "revision" INTEGER NOT NULL, "currentVersionId" UUID)');
    const spaceId = randomUUID(), documentId = randomUUID(), versionId = randomUUID();
    await legacy.$executeRaw`INSERT INTO "SharedSpace" VALUES (${spaceId}::uuid, 123, 456)`;
    await legacy.$executeRaw`INSERT INTO "Document" VALUES (${documentId}::uuid, 7, ${versionId}::uuid)`;
    for (const name of ["20261006020000_storage_operations", "20261006040000_storage_operation_utc_defaults"]) await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma", "--file", `prisma/migrations/${name}/migration.sql`], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    assert.deepEqual(await legacy.$queryRaw`SELECT * FROM "SharedSpace"`, [{ id: spaceId, usedBytes: 123n, quotaBytes: 456n }]);
    assert.deepEqual(await legacy.$queryRaw`SELECT * FROM "Document"`, [{ id: documentId, revision: 7, currentVersionId: versionId }]);
    const insert = (status = "PENDING", bytes = 1n) => legacy.$executeRaw`INSERT INTO "StorageOperation" ("id", "documentId", "kind", "status", "targetSpaceId", "targetMount", "storagePath", "versionId", "bytes", "leaseToken", "leaseExpiresAt", "updatedAt") VALUES (${randomUUID()}::uuid, ${documentId}::uuid, 'PUT', ${status}, ${spaceId}::uuid, 'preserved-mount', 'fixture-only', ${versionId}::uuid, ${bytes}, ${randomUUID()}::uuid, timezone('utc', now()) + interval '5 minutes', timezone('utc', now()))`;
    await insert(); await assert.rejects(insert("WRITTEN"));
    await legacy.$executeRaw`UPDATE "StorageOperation" SET "status" = 'REVIEW_REQUIRED'`;
    await assert.rejects(insert(), "An expired/uncertain intent cannot lose its durable document lock");
    await legacy.$executeRaw`UPDATE "StorageOperation" SET "status" = 'ROLLED_BACK'`;
    await insert(); await assert.rejects(insert("COMMITTED", -1n)); await assert.rejects(insert("EXECUTE_DELETE"));
    const times = await legacy.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'Asia/Istanbul'");
      await tx.$executeRaw`INSERT INTO "StorageOperation" ("id", "documentId", "kind", "status", "targetSpaceId", "targetMount", "storagePath", "versionId", "bytes", "leaseToken", "leaseExpiresAt", "updatedAt") VALUES (${randomUUID()}::uuid, ${randomUUID()}::uuid, 'PUT', 'COMMITTED', ${spaceId}::uuid, 'preserved-mount', 'utc-fixture', ${randomUUID()}::uuid, 0, ${randomUUID()}::uuid, timezone('utc', now()), timezone('utc', now()))`;
      return tx.$queryRaw<Array<{ createdAt: Date; nextAttemptAt: Date }>>`SELECT "createdAt", "nextAttemptAt" FROM "StorageOperation" WHERE "storagePath" = 'utc-fixture'`;
    });
    assert.ok(Math.abs(times[0].createdAt.getTime() - Date.now()) < 10_000);
    assert.ok(Math.abs(times[0].nextAttemptAt.getTime() - Date.now()) < 10_000);
  } finally { await legacy.$disconnect(); await prisma.$executeRawUnsafe(`DROP SCHEMA "${schemaName}" CASCADE`); }
});
