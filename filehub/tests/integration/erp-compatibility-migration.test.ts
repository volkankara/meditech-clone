import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../../server/lib/prisma.js";

const bridge = "20261006050000_erp_compatibility_expand";
type ArchiveManifest = { migrations: Array<{ name: string; sha256: string }> };
const execute = async (url: string, file: string) => promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma", "--file", file], { env: { ...process.env, DATABASE_URL: url }, timeout: 30_000 });

async function withSchema(run: (db: PrismaClient, url: string) => Promise<void>) {
  const name = `erp_migration_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set("schema", name);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${name}"`);
  const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try { await run(db, url.toString()); }
  finally { await db.$disconnect(); await prisma.$executeRawUnsafe(`DROP SCHEMA "${name}" CASCADE`); }
}

// Each fixture invokes the real Prisma CLI repeatedly; shared production hosts
// need a larger overall budget without relaxing per-command timeouts/assertions.
test("ERP compatibility: local30 and legacy16 expand without data rewrites, preserve archived checksums and reject shape drift", { timeout: 300_000 }, async (t) => {
  const manifest = JSON.parse(await readFile("deploy/legacy-migrations/checksums.json", "utf8")) as ArchiveManifest;
  assert.equal(manifest.migrations.length, 9);
  for (const item of manifest.migrations) {
    const bytes = await readFile(`deploy/legacy-migrations/${item.name}/migration.sql`);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), item.sha256, `${item.name} is immutable legacy evidence`);
    assert.ok(!(await readdir("prisma/migrations")).includes(item.name), "Dangerous legacy rewrites must remain outside the active deployment chain");
  }
  const local30 = (await readdir("prisma/migrations")).filter((name) => /^\d{14}_/.test(name) && name < bridge).sort();
  assert.equal(local30.length, 30);
  const common7 = local30.filter((name) => name <= "20260810234500_activity_log_append_only");
  assert.equal(common7.length, 7);
  for (const profile of ["local30", "legacy16"] as const) await t.test(profile, async () => withSchema(async (db, url) => {
    for (const name of profile === "local30" ? local30 : common7) await execute(url, `prisma/migrations/${name}/migration.sql`);
    if (profile === "legacy16") for (const item of manifest.migrations) await execute(url, `deploy/legacy-migrations/${item.name}/migration.sql`);
    // db execute deliberately does not own Prisma history. Model the original applied
    // ledger so the bridge proves it neither rewrites checksums nor drops legacy rows.
    await db.$executeRawUnsafe('CREATE TABLE "_prisma_migrations" ("id" VARCHAR(36) PRIMARY KEY, "checksum" VARCHAR(64) NOT NULL, "finished_at" TIMESTAMPTZ, "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ, "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)');
    const historyFiles = profile === "local30" ? local30.map((name) => ({ name, file: `prisma/migrations/${name}/migration.sql` })) : [...common7.map((name) => ({ name, file: `prisma/migrations/${name}/migration.sql` })), ...manifest.migrations.map(({ name }) => ({ name, file: `deploy/legacy-migrations/${name}/migration.sql` }))];
    for (const entry of historyFiles) {
      const checksum = createHash("sha256").update(await readFile(entry.file)).digest("hex");
      await db.$executeRaw`INSERT INTO "_prisma_migrations" ("id", "checksum", "migration_name", "started_at", "finished_at", "applied_steps_count") VALUES (${randomUUID()}, ${checksum}, ${entry.name}, '2020-01-02'::timestamptz, '2020-01-03'::timestamptz, 1)`;
    }
    const history = await db.$queryRaw`SELECT * FROM "_prisma_migrations" ORDER BY "migration_name"`;
    const id = randomUUID(), deletedId = randomUUID(), spaceId = randomUUID(), sessionId = randomUUID(), uploadId = randomUUID(), auditId = randomUUID();
    await db.$executeRaw`INSERT INTO "User" ("id", "username", "email", "displayName", "passwordHash", "status", "updatedAt", "nextcloudUserId") VALUES (${id}::uuid, ${`fixture.${id}`}, 'fixture@example.test', 'Migration fixture', 'not-an-authenticating-hash', 'ACTIVE', '2020-01-02'::timestamp, 'preserved-nextcloud-fixture')`;
    await db.$executeRaw`INSERT INTO "User" ("id", "username", "email", "displayName", "passwordHash", "status", "updatedAt", "nextcloudUserId") VALUES (${deletedId}::uuid, ${`disabled.${deletedId}`}, 'disabled@example.test', 'Old fixture (Silindi)', 'not-an-authenticating-hash', 'DISABLED', '2020-01-03'::timestamp, 'preserved-disabled-nextcloud')`;
    if (profile === "legacy16") await db.$executeRaw`UPDATE "User" SET "deletedAt" = '2020-01-03'::timestamp, "erpUserId" = ${randomUUID()}::uuid, "erpTenantId" = ${randomUUID()}::uuid WHERE "id" = ${deletedId}::uuid`;
    await db.$executeRaw`INSERT INTO "SharedSpace" ("id", "name", "ownerId", "quotaBytes", "usedBytes", "updatedAt") VALUES (${spaceId}::uuid, 'Preserved space', ${id}::uuid, 4096, 42, '2020-01-02'::timestamp)`;
    await db.$executeRaw`INSERT INTO "Session" ("id", "userId", "tokenHash", "csrfTokenHash", "expiresAt") VALUES (${sessionId}::uuid, ${id}::uuid, ${"a".repeat(64)}, ${"b".repeat(64)}, '2030-01-01'::timestamp)`;
    await db.$executeRaw`INSERT INTO "UploadSession" ("id", "userId", "spaceId", "targetPath", "filename", "fileSize", "lastModified", "fingerprint", "nextcloudUploadId", "updatedAt", "expiresAt") VALUES (${uploadId}::uuid, ${id}::uuid, ${spaceId}::uuid, 'preserved.txt', 'preserved.txt', 5, 123, ${"c".repeat(64)}, ${`fixture-${uploadId}`}, '2020-01-02'::timestamp, '2030-01-01'::timestamp)`;
    if (profile === "legacy16") {
      await db.$executeRaw`UPDATE "UploadSession" SET "status" = 'FINALIZING', "conflictStrategy" = 'REPLACE' WHERE "id" = ${uploadId}::uuid`;
      await db.$executeRaw`INSERT INTO "ErpSsoGrant" ("jti", "userId", "expiresAt", "createdAt", "ipAddress") VALUES ('preserved-jti', ${id}::uuid, '2030-01-01'::timestamp, '2020-01-02'::timestamp, '127.0.0.1')`;
    }
    await db.$executeRaw`INSERT INTO "ActivityLog" ("id", "userId", "spaceId", "action", "objectType", "objectId") VALUES (${auditId}::uuid, ${id}::uuid, ${spaceId}::uuid, 'PRESERVED_FIXTURE', 'user', ${id})`;
    const users = await db.$queryRaw`SELECT "id", "username", "email", "displayName", "passwordHash", "status", "role", "quotaBytes", "nextcloudUserId", "updatedAt" FROM "User" ORDER BY "id"`;
    const sessions = await db.$queryRaw`SELECT "id", "userId", "tokenHash", "csrfTokenHash", "expiresAt", "revokedAt" FROM "Session"`;
    const uploads = await db.$queryRaw`SELECT "id", "status", "fileSize", "uploadedBytes", "targetPath", "fingerprint" FROM "UploadSession"`;
    const spaces = await db.$queryRaw`SELECT "id", "ownerId", "quotaBytes", "usedBytes" FROM "SharedSpace"`;
    const audits = await db.$queryRaw`SELECT * FROM "ActivityLog"`;
    const grants = profile === "legacy16" ? await db.$queryRaw`SELECT * FROM "ErpSsoGrant"` : [];
    const policyTriggers = await db.$queryRaw`SELECT tgname, pg_get_triggerdef(oid) AS definition FROM pg_trigger WHERE tgrelid IN ('"User"'::regclass, '"ActivityLog"'::regclass) AND NOT tgisinternal ORDER BY tgname`;
    const policyFunctions = await db.$queryRaw`SELECT proname, pg_get_functiondef(oid) AS definition FROM pg_proc WHERE oid IN (SELECT tgfoid FROM pg_trigger WHERE tgrelid IN ('"User"'::regclass, '"ActivityLog"'::regclass) AND NOT tgisinternal) ORDER BY proname`;
    const policyConstraints = await db.$queryRaw`SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = '"User"'::regclass AND contype = 'c' ORDER BY conname`;
    const existingMapping = profile === "legacy16" ? await db.$queryRaw`SELECT "id", "erpUserId", "erpTenantId", "deletedAt" FROM "User" ORDER BY "id"` : null;
    const existingStrategy = profile === "legacy16" ? await db.$queryRaw`SELECT "id", "conflictStrategy" FROM "UploadSession"` : null;
    await execute(url, `prisma/migrations/${bridge}/migration.sql`);
    await execute(url, `prisma/migrations/${bridge}/migration.sql`); // Duplicate-safe replay proves existing structures are checked, not recreated.
    assert.deepEqual(await db.$queryRaw`SELECT * FROM "_prisma_migrations" ORDER BY "migration_name"`, history, "Every original applied migration row and checksum is retained");
    assert.deepEqual(await db.$queryRaw`SELECT "id", "username", "email", "displayName", "passwordHash", "status", "role", "quotaBytes", "nextcloudUserId", "updatedAt" FROM "User" ORDER BY "id"`, users);
    assert.deepEqual(await db.$queryRaw`SELECT "id", "userId", "tokenHash", "csrfTokenHash", "expiresAt", "revokedAt" FROM "Session"`, sessions);
    assert.deepEqual(await db.$queryRaw`SELECT "id", "status", "fileSize", "uploadedBytes", "targetPath", "fingerprint" FROM "UploadSession"`, uploads);
    assert.deepEqual(await db.$queryRaw`SELECT "id", "ownerId", "quotaBytes", "usedBytes" FROM "SharedSpace"`, spaces);
    assert.deepEqual(await db.$queryRaw`SELECT * FROM "ActivityLog"`, audits);
    assert.deepEqual(await db.$queryRaw`SELECT * FROM "ErpSsoGrant"`, grants);
    assert.deepEqual(await db.$queryRaw`SELECT tgname, pg_get_triggerdef(oid) AS definition FROM pg_trigger WHERE tgrelid IN ('"User"'::regclass, '"ActivityLog"'::regclass) AND NOT tgisinternal ORDER BY tgname`, policyTriggers, "Named-admin and audit-exclusion trigger definitions are unchanged");
    assert.deepEqual(await db.$queryRaw`SELECT proname, pg_get_functiondef(oid) AS definition FROM pg_proc WHERE oid IN (SELECT tgfoid FROM pg_trigger WHERE tgrelid IN ('"User"'::regclass, '"ActivityLog"'::regclass) AND NOT tgisinternal) ORDER BY proname`, policyFunctions, "Named-admin and audit-exclusion function bodies are unchanged");
    assert.deepEqual(await db.$queryRaw`SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = '"User"'::regclass AND contype = 'c' ORDER BY conname`, policyConstraints, "Existing named-admin constraints are unchanged");
    if (profile === "legacy16") {
      assert.deepEqual(await db.$queryRaw`SELECT "id", "erpUserId", "erpTenantId", "deletedAt" FROM "User" ORDER BY "id"`, existingMapping);
      assert.deepEqual(await db.$queryRaw`SELECT "id", "conflictStrategy" FROM "UploadSession"`, existingStrategy);
    }
    const mapped = await db.$queryRaw<Array<{ deletedAt: Date | null; erpUserId: string | null }>>`SELECT "deletedAt", "erpUserId" FROM "User" WHERE "id" = ${deletedId}::uuid`;
    if (profile === "local30") { assert.equal(mapped[0].deletedAt, null, "No historical deletion backfill"); assert.equal(mapped[0].erpUserId, null, "No guessed ERP binding"); }
    else assert.equal(mapped[0].deletedAt!.toISOString(), "2020-01-03T00:00:00.000Z");
    const generated = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'Asia/Istanbul'");
      await tx.$executeRaw`INSERT INTO "ErpSsoGrant" ("jti", "userId", "expiresAt") VALUES ('utc-grant', ${id}::uuid, '2030-01-01'::timestamp)`;
      return tx.$queryRaw<Array<{ createdAt: Date }>>`SELECT "createdAt" FROM "ErpSsoGrant" WHERE "jti" = 'utc-grant'`;
    });
    assert.ok(Math.abs(generated[0].createdAt.getTime() - Date.now()) < 10_000);
    await assert.rejects(db.$executeRaw`INSERT INTO "ErpSsoGrant" ("jti", "userId", "expiresAt") VALUES ('utc-grant', ${id}::uuid, '2030-01-01'::timestamp)`, "JTI replay remains globally unique");
    await assert.rejects(db.$executeRaw`UPDATE "ActivityLog" SET "action" = 'REWRITE' WHERE "id" = ${auditId}::uuid`);
    await assert.rejects(db.$executeRaw`DELETE FROM "ActivityLog" WHERE "id" = ${auditId}::uuid`);
    const forbidden = await db.$queryRaw<Array<{ name: string }>>`SELECT tgname AS name FROM pg_trigger WHERE tgrelid = '"ActivityLog"'::regclass AND NOT tgisinternal AND tgname LIKE 'activity_log_exclude%'`;
    assert.equal(forbidden.length, profile === "legacy16" ? 1 : 0, "This bridge does not change audit-exclusion policy");
  }));

  for (const drift of ["uuid_column", "enum_labels", "index", "foreign_key", "conflict_default"] as const) await t.test(`reject ${drift}`, async () => withSchema(async (db, url) => {
    await db.$executeRawUnsafe('CREATE TABLE "User" ("id" UUID PRIMARY KEY)');
    await db.$executeRawUnsafe('CREATE TABLE "Session" ("id" UUID PRIMARY KEY)');
    await db.$executeRawUnsafe('CREATE TYPE "UploadStatus" AS ENUM (\'PENDING\', \'UPLOADING\', \'PAUSED\', \'COMPLETED\', \'FAILED\', \'CANCELLED\', \'EXPIRED\')');
    await db.$executeRawUnsafe('CREATE TABLE "UploadSession" ("id" UUID PRIMARY KEY, "status" "UploadStatus" NOT NULL DEFAULT \'PENDING\')');
    if (drift === "uuid_column") await db.$executeRawUnsafe('ALTER TABLE "User" ADD COLUMN "erpUserId" TEXT');
    if (drift === "enum_labels") await db.$executeRawUnsafe('CREATE TYPE "UploadConflictStrategy" AS ENUM (\'FAIL\', \'REPLACE\', \'UNEXPECTED\')');
    if (drift === "index") await db.$executeRawUnsafe('CREATE UNIQUE INDEX "User_erpUserId_key" ON "User"("id")');
    if (drift === "foreign_key") await db.$executeRawUnsafe('CREATE TABLE "ErpSsoGrant" ("jti" VARCHAR(100) PRIMARY KEY, "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT, "expiresAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "ipAddress" VARCHAR(64))');
    if (drift === "conflict_default") {
      await db.$executeRawUnsafe('CREATE TYPE "UploadConflictStrategy" AS ENUM (\'FAIL\', \'REPLACE\')');
      await db.$executeRawUnsafe('ALTER TABLE "UploadSession" ADD COLUMN "conflictStrategy" "UploadConflictStrategy" NOT NULL DEFAULT \'REPLACE\'');
    }
    await assert.rejects(execute(url, `prisma/migrations/${bridge}/migration.sql`), /ERP compatibility mismatch/);
    const rolledBack = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'User' AND column_name = 'erpTenantId'`;
    assert.equal(rolledBack[0].count, 0n, "A shape mismatch atomically rolls back all added structure");
  }));
});
