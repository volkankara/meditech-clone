import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../../server/lib/prisma.js";

test("code migration preserves legacy numbers and reserves historical or ambiguous identifiers", async () => {
  const schemaName = `code_backfill_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("schema", schemaName);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schemaName}"`);
  const legacy = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    await legacy.$executeRawUnsafe('CREATE TABLE "DocumentTypeDefinition" ("id" UUID PRIMARY KEY)');
    await legacy.$executeRawUnsafe('CREATE TABLE "Document" ("id" UUID PRIMARY KEY, "number" VARCHAR(80) NOT NULL)');
    await legacy.$executeRawUnsafe('CREATE TABLE "DocumentVersion" ("id" UUID PRIMARY KEY, "documentId" UUID NOT NULL, "metadata" JSONB NOT NULL)');
    const first = randomUUID(); const second = randomUUID(); const third = randomUUID();
    await legacy.$executeRaw`INSERT INTO "Document" VALUES (${first}::uuid, 'SHARED-1'), (${second}::uuid, 'SHARED-1'), (${third}::uuid, 'BRY-LEGACY')`;
    const snapshot = { title: "Eski belge", number: "OLD-1", type: "Diğer" };
    await legacy.$executeRaw`INSERT INTO "DocumentVersion" VALUES (${randomUUID()}::uuid, ${first}::uuid, ${JSON.stringify(snapshot)}::jsonb)`;
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma", "--file", "prisma/migrations/20261005160000_document_code_schemas/migration.sql"], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    const documents = await legacy.$queryRaw<Array<{ number: string; codeSchemaId: string | null; codeDepartment: string }>>`SELECT "number", "codeSchemaId", "codeDepartment" FROM "Document" ORDER BY "number"`;
    assert.deepEqual(documents, [{ number: "BRY-LEGACY", codeSchemaId: null, codeDepartment: "" }, { number: "SHARED-1", codeSchemaId: null, codeDepartment: "" }, { number: "SHARED-1", codeSchemaId: null, codeDepartment: "" }]);
    const allocations = await legacy.$queryRaw<Array<{ number: string; documentId: string | null; kind: string }>>`SELECT "number", "documentId", "kind" FROM "DocumentCodeAllocation" ORDER BY "number"`;
    assert.deepEqual(allocations, [{ number: "BRY-LEGACY", documentId: third, kind: "LEGACY" }, { number: "OLD-1", documentId: first, kind: "LEGACY" }, { number: "SHARED-1", documentId: null, kind: "LEGACY" }]);
    const versions = await legacy.$queryRaw<Array<{ metadata: unknown; codeSchemaId: string | null }>>`SELECT "metadata", "codeSchemaId" FROM "DocumentVersion"`;
    assert.deepEqual(versions, [{ metadata: snapshot, codeSchemaId: null }]);
    await assert.rejects(legacy.$executeRaw`DELETE FROM "DocumentCodeAllocation" WHERE "number" = 'OLD-1'`);
  } finally {
    await legacy.$disconnect();
    await prisma.$executeRawUnsafe(`DROP SCHEMA "${schemaName}" CASCADE`);
  }
});
