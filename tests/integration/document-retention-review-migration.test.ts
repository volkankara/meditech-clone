import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../../server/lib/prisma.js";

test("retention review migration is additive and append-only, with distinct actors and no destruction backfill", async () => {
  const schemaName = `retention_review_${randomUUID().replaceAll("-", "")}`, url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("schema", schemaName);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schemaName}"`);
  const isolated = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    await isolated.$executeRawUnsafe('CREATE TABLE "Document" ("id" UUID PRIMARY KEY, "number" TEXT NOT NULL)');
    const id = randomUUID(); await isolated.$executeRaw`INSERT INTO "Document" VALUES (${id}::uuid, 'UNCHANGED')`;
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma", "--file", "prisma/migrations/20261006030000_retention_review_evidence/migration.sql"], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    assert.deepEqual(await isolated.$queryRaw`SELECT * FROM "Document"`, [{ id, number: "UNCHANGED" }]);
    for (const table of ["RetentionReviewRequest", "RetentionReviewDecision", "RetentionReviewEvidence"]) assert.deepEqual(await isolated.$queryRawUnsafe(`SELECT * FROM "${table}"`), []);
    const requestId = randomUUID(), actorId = randomUUID();
    const create = (count: number) => isolated.$executeRaw`INSERT INTO "RetentionReviewRequest" ("id", "clientKey", "documentId", "requesterId", "requesterName", "schemaId", "snapshotHash", "snapshot", "requiredApprovals", "reason") VALUES (${requestId}::uuid, ${randomUUID()}::uuid, ${id}::uuid, ${id}::uuid, 'Requester', ${id}::uuid, ${"a".repeat(64)}, '{}'::jsonb, ${count}, 'Valid reason')`;
    await assert.rejects(create(1)); await create(2);
    await assert.rejects(isolated.$executeRaw`UPDATE "RetentionReviewRequest" SET "reason" = 'Changed reason' WHERE "id" = ${requestId}::uuid`);
    const decisionId = randomUUID();
    await isolated.$executeRaw`INSERT INTO "RetentionReviewDecision" ("id", "requestId", "actorId", "actorName", "decision", "reason") VALUES (${decisionId}::uuid, ${requestId}::uuid, ${actorId}::uuid, 'Separate actor', 'APPROVE', 'Valid reason')`;
    await assert.rejects(isolated.$executeRaw`INSERT INTO "RetentionReviewDecision" ("id", "requestId", "actorId", "actorName", "decision", "reason") VALUES (${randomUUID()}::uuid, ${requestId}::uuid, ${actorId}::uuid, 'Same actor', 'REJECT', 'Valid reason')`);
    await assert.rejects(isolated.$executeRaw`DELETE FROM "RetentionReviewDecision" WHERE "id" = ${decisionId}::uuid`);
    const evidenceId = randomUUID();
    await isolated.$executeRaw`INSERT INTO "RetentionReviewEvidence" ("id", "requestId", "manifest", "sha256") VALUES (${evidenceId}::uuid, ${requestId}::uuid, '{"destructionPerformed":false}'::jsonb, ${"b".repeat(64)})`;
    await assert.rejects(isolated.$executeRaw`UPDATE "RetentionReviewEvidence" SET "sha256" = ${"c".repeat(64)} WHERE "id" = ${evidenceId}::uuid`);
  } finally {
    await isolated.$disconnect();
    // UUID-owned isolated test schema only; never application/public data.
    await prisma.$executeRawUnsafe(`DROP SCHEMA "${schemaName}" CASCADE`);
  }
});
