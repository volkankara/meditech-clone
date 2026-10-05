import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../../server/lib/prisma.js";

test("type catalogue migration preserves legacy labels and version snapshots", async () => {
  // A private schema models precisely the columns consumed by this expand migration.
  // It cannot alter the application's public tables or migration history.
  const schemaName = `catalogue_backfill_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("schema", schemaName);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schemaName}"`);
  const legacy = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    await legacy.$executeRawUnsafe('CREATE TABLE "Document" ("id" UUID PRIMARY KEY, "type" TEXT NOT NULL)');
    await legacy.$executeRawUnsafe('CREATE TABLE "DocumentVersion" ("id" UUID PRIMARY KEY, "metadata" JSONB NOT NULL)');
    const documentId = randomUUID();
    const versionId = randomUUID();
    const original = { type: "Eski sürüme özgü tür", title: "Özgün başlık", notes: "Snapshot değişmemeli", tags: "eski" };
    await legacy.$executeRaw`INSERT INTO "Document" VALUES (${documentId}::uuid, 'Eski özel tür')`;
    await legacy.$executeRaw`INSERT INTO "DocumentVersion" VALUES (${versionId}::uuid, ${JSON.stringify(original)}::jsonb)`;
    await promisify(execFile)(process.execPath, [
      path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma",
      "--file", "prisma/migrations/20261005150000_document_type_catalog/migration.sql",
    ], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    const rows = await legacy.$queryRaw<Array<{ type: string; name: string; fields: unknown; dynamicMetadata: unknown }>>`
      SELECT d."type", t."name", s."fields", d."dynamicMetadata" FROM "Document" d
      JOIN "DocumentTypeSchema" s ON s."id" = d."typeSchemaId"
      JOIN "DocumentTypeDefinition" t ON t."id" = s."typeId"`;
    assert.deepEqual(rows, [{ type: "Eski özel tür", name: "Eski özel tür", fields: [], dynamicMetadata: {} }]);
    const versions = await legacy.$queryRaw<Array<{ metadata: unknown; name: string; version: number }>>`
      SELECT v."metadata", t."name", s."version" FROM "DocumentVersion" v
      JOIN "DocumentTypeSchema" s ON s."id" = v."typeSchemaId"
      JOIN "DocumentTypeDefinition" t ON t."id" = s."typeId"`;
    assert.deepEqual(versions, [{ metadata: original, name: original.type, version: 1 }]);
    const count = await legacy.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM "DocumentTypeDefinition"`;
    assert.equal(count[0].count, 11n, "Nine built-ins and both distinct legacy labels survive");
  } finally {
    await legacy.$disconnect();
    await prisma.$executeRawUnsafe(`DROP SCHEMA "${schemaName}" CASCADE`);
  }
});
