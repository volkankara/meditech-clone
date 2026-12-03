import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../../server/lib/prisma.js";

test("archive manifest migration preserves legacy ZIP references without guessing safe contents", async () => {
  const schemaName = `archive_migration_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set("schema", schemaName);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schemaName}"`);
  const legacy = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    await legacy.$executeRawUnsafe('CREATE TABLE "ArchiveJob" ("id" UUID PRIMARY KEY, "status" TEXT NOT NULL, "resultRef" TEXT NOT NULL, "sizeBytes" BIGINT NOT NULL)');
    const id = randomUUID();
    await legacy.$executeRaw`INSERT INTO "ArchiveJob" VALUES (${id}::uuid, 'READY', 'preserved.zip', 123)`;
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma", "--file", "prisma/migrations/20261006010000_archive_document_manifest/migration.sql"], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    assert.deepEqual(await legacy.$queryRaw`SELECT * FROM "ArchiveJob"`, [{ id, status: "READY", resultRef: "preserved.zip", sizeBytes: 123n, dmsManifest: null }]);
  } finally {
    await legacy.$disconnect();
    await prisma.$executeRawUnsafe(`DROP SCHEMA "${schemaName}" CASCADE`);
  }
});
