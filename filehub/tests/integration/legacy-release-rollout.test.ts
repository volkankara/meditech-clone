import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../../server/lib/prisma.js";

const cli = path.resolve("node_modules/prisma/build/index.js");
const run = (url: string, args: string[]) => promisify(execFile)(process.execPath, [cli, ...args], {
  env: { ...process.env, DATABASE_URL: url }, timeout: 60_000, maxBuffer: 2 * 1024 * 1024,
});
const coreTables = ["User", "Session", "SharedSpace", "SpaceMember", "UploadSession", "PublicShare", "ArchiveJob", "ActivityLog", "SystemSetting", "ErpSsoGrant"] as const;
type Row = Record<string, unknown>;

// Allow the real CLI migration rehearsal on a shared host; individual CLI
// calls remain bounded and all data/policy assertions are unchanged.
test("actual Prisma deploy upgrades the legacy16 fork without rewriting core data, applied history or protected account policy", { timeout: 300_000 }, async () => {
  const schema = `legacy_rollout_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set("schema", schema);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    const active = (await readdir("prisma/migrations")).filter((name) => /^\d{14}_/.test(name)).sort();
    const common = active.filter((name) => name <= "20260810234500_activity_log_append_only");
    const archived = JSON.parse(await readFile("deploy/legacy-migrations/checksums.json", "utf8")) as { migrations: Array<{ name: string; sha256: string }> };
    const legacy = [...common.map((name) => ({ name, file: `prisma/migrations/${name}/migration.sql` })), ...archived.migrations.map(({ name }) => ({ name, file: `deploy/legacy-migrations/${name}/migration.sql` }))];
    assert.equal(legacy.length, 16);
    for (const entry of legacy) await run(url.toString(), ["db", "execute", "--schema", "prisma/schema.prisma", "--file", entry.file]);
    await db.$executeRawUnsafe('CREATE TABLE "_prisma_migrations" ("id" VARCHAR(36) PRIMARY KEY, "checksum" VARCHAR(64) NOT NULL, "finished_at" TIMESTAMPTZ, "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ, "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)');
    for (const entry of legacy) {
      const checksum = createHash("sha256").update(await readFile(entry.file)).digest("hex");
      await db.$executeRaw`INSERT INTO "_prisma_migrations" ("id", "checksum", "migration_name", "started_at", "finished_at", "applied_steps_count") VALUES (${randomUUID()}, ${checksum}, ${entry.name}, '2020-01-02'::timestamptz, '2020-01-03'::timestamptz, 1)`;
    }
    const owner = randomUUID(), administrator = randomUUID(), secondAdministrator = randomUUID(), deleted = randomUUID(), space = randomUUID();
    for (const [id, username, role, status] of [[owner, "rollout.owner", "USER", "ACTIVE"], [administrator, "fyodor.dostoyevski", "SYSTEM_ADMIN", "ACTIVE"], [secondAdministrator, "bugra.korucu", "SYSTEM_ADMIN", "ACTIVE"], [deleted, "deleted.preserved", "USER", "DISABLED"]]) {
      await db.$executeRaw`INSERT INTO "User" ("id", "username", "displayName", "passwordHash", "role", "status", "quotaBytes", "updatedAt", "erpUserId", "erpTenantId") VALUES (${id}::uuid, ${username}, ${username}, 'synthetic-non-authenticating-hash', ${role}::"UserRole", ${status}::"UserStatus", 8192, '2020-01-02'::timestamp, ${randomUUID()}::uuid, ${randomUUID()}::uuid)`;
    }
    await db.$executeRaw`UPDATE "User" SET "deletedAt" = '2020-01-02'::timestamp WHERE "id" = ${deleted}::uuid`;
    await db.$executeRaw`INSERT INTO "SharedSpace" ("id", "name", "ownerId", "quotaBytes", "usedBytes", "provisioningStatus", "nextcloudMountPoint", "updatedAt") VALUES (${space}::uuid, 'Preserved private space', ${owner}::uuid, 4096, 42, 'ACTIVE', 'preserved-mount', '2020-01-02'::timestamp)`;
    await db.$executeRaw`INSERT INTO "SpaceMember" ("id", "spaceId", "userId", "role", "permissions", "updatedAt") VALUES (${randomUUID()}::uuid, ${space}::uuid, ${secondAdministrator}::uuid, 'VIEWER', 3, '2020-01-02'::timestamp)`;
    await db.$executeRaw`INSERT INTO "Session" ("id", "userId", "tokenHash", "csrfTokenHash", "expiresAt", "reauthenticatedAt") VALUES (${randomUUID()}::uuid, ${administrator}::uuid, ${"a".repeat(64)}, ${"b".repeat(64)}, '2030-01-01'::timestamp, '2020-01-02'::timestamp)`;
    await db.$executeRaw`INSERT INTO "UploadSession" ("id", "userId", "spaceId", "targetPath", "filename", "fileSize", "uploadedBytes", "lastModified", "fingerprint", "nextcloudUploadId", "status", "conflictStrategy", "updatedAt", "expiresAt") VALUES (${randomUUID()}::uuid, ${owner}::uuid, ${space}::uuid, 'preserved.txt', 'preserved.txt', 5, 5, 123, ${"c".repeat(64)}, 'rollout-upload', 'FINALIZING', 'REPLACE', '2020-01-02'::timestamp, '2020-01-03'::timestamp)`;
    await db.$executeRaw`INSERT INTO "PublicShare" ("id", "spaceId", "createdById", "path", "nextcloudShareId", "tokenHint") VALUES (${randomUUID()}::uuid, ${space}::uuid, ${owner}::uuid, 'preserved.txt', 123456, 'synthetic-hint')`;
    await db.$executeRaw`INSERT INTO "ArchiveJob" ("id", "spaceId", "requestedById", "status", "resultRef", "sizeBytes") VALUES (${randomUUID()}::uuid, ${space}::uuid, ${owner}::uuid, 'READY', 'preserved/private/archive.zip', 42)`;
    await db.$executeRaw`INSERT INTO "ActivityLog" ("id", "userId", "spaceId", "action", "objectType", "metadata") VALUES (${randomUUID()}::uuid, ${owner}::uuid, ${space}::uuid, 'PRESERVED_FIXTURE', 'space', '{"preserved":true}'::jsonb)`;
    await db.$executeRaw`INSERT INTO "ActivityLog" ("id", "action", "objectType") VALUES (${randomUUID()}::uuid, 'PRESERVED_SYSTEM_FIXTURE', 'system')`;
    await db.$executeRaw`INSERT INTO "SystemSetting" ("key", "value", "updatedAt", "updatedBy") VALUES ('rollout.fixture', '{"preserved":true}'::jsonb, '2020-01-02'::timestamp, ${administrator}::uuid)`;
    await db.$executeRaw`INSERT INTO "ErpSsoGrant" ("jti", "userId", "expiresAt") VALUES ('preserved-rollout-jti', ${administrator}::uuid, '2030-01-01'::timestamp)`;
    const snapshot = async () => new Map(await Promise.all(coreTables.map(async (table) => [table, await db.$queryRawUnsafe<Array<{ row: Row }>>(`SELECT to_jsonb(t) AS row FROM "${table}" AS t ORDER BY to_jsonb(t)::text`)] as const)));
    const before = await snapshot();
    const history = await db.$queryRaw<Array<Row>>`SELECT * FROM "_prisma_migrations" ORDER BY "migration_name"`;
    const policy = async () => ({
      triggers: await db.$queryRaw`SELECT tgname, pg_get_triggerdef(oid) AS definition FROM pg_trigger WHERE tgrelid IN ('"User"'::regclass, '"ActivityLog"'::regclass) AND NOT tgisinternal ORDER BY tgname`,
      functions: await db.$queryRaw`SELECT proname, pg_get_functiondef(oid) AS definition FROM pg_proc WHERE oid IN (SELECT tgfoid FROM pg_trigger WHERE tgrelid IN ('"User"'::regclass, '"ActivityLog"'::regclass) AND NOT tgisinternal) ORDER BY proname`,
      constraints: await db.$queryRaw`SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = '"User"'::regclass AND contype = 'c' ORDER BY conname`,
    });
    const originalPolicy = await policy();
    const deploy = await run(url.toString(), ["migrate", "deploy", "--schema", "prisma/schema.prisma"]);
    assert.match(deploy.stdout, /successfully applied/);
    const after = await snapshot();
    for (const table of coreTables) {
      const oldRows = before.get(table)!.map(({ row }) => row);
      const keys = Object.keys(oldRows[0] ?? {});
      const project = (row: Row) => Object.fromEntries(keys.map((key) => [key, row[key]]));
      const sort = (rows: Row[]) => rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      assert.deepEqual(sort(after.get(table)!.map(({ row }) => project(row))), sort(oldRows.map(project)), `${table}: every pre-existing value remains unchanged`);
    }
    const updatedPolicy = await policy();
    assert.deepEqual(updatedPolicy.triggers, originalPolicy.triggers, "Existing trigger definitions remain unchanged");
    assert.deepEqual(updatedPolicy.constraints, originalPolicy.constraints, "Existing account constraints remain unchanged");
    const exclusionFunction = "prevent_protected_system_admin_activity_log_insert";
    const unchangedFunctions = (functions: unknown) => (functions as Array<{ proname: string; definition: string }>).filter((row) => row.proname !== exclusionFunction);
    assert.deepEqual(unchangedFunctions(updatedPolicy.functions), unchangedFunctions(originalPolicy.functions), "Only the explicitly requested audit exclusion policy may change");
    const exclusion = (updatedPolicy.functions as Array<{ proname: string; definition: string }>).find((row) => row.proname === exclusionFunction)!;
    for (const username of ["fyodor.dostoyevski", "bugra.korucu", "volkankara", "sila.cakmak"]) assert.ok(exclusion.definition.includes(`'${username}'`));
    const applied = await db.$queryRaw<Array<Row & { migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }>>`SELECT * FROM "_prisma_migrations" ORDER BY "migration_name"`;
    assert.deepEqual(applied.filter((row) => legacy.some(({ name }) => name === row.migration_name)), history);
    assert.equal(applied.length, active.length + archived.migrations.length);
    assert.ok(applied.every((row) => row.finished_at && !row.rolled_back_at));
    await run(url.toString(), ["migrate", "deploy", "--schema", "prisma/schema.prisma"]);
    assert.deepEqual(await db.$queryRaw`SELECT * FROM "_prisma_migrations" ORDER BY "migration_name"`, applied, "Second real deploy is idempotent, without ledger rewrites");
    assert.equal(await db.document.count(), 0, "No invented documents or document ownership");
    assert.equal(await db.storageOperation.count(), 0, "No guessed file recovery intents");
    for (const user of [administrator, secondAdministrator]) await assert.rejects(db.$executeRaw`INSERT INTO "ActivityLog" ("id", "userId", "action", "objectType") VALUES (${randomUUID()}::uuid, ${user}::uuid, 'FORBIDDEN_FIXTURE', 'user')`);
    await assert.rejects(db.$executeRaw`UPDATE "User" SET "role" = 'USER' WHERE "id" = ${administrator}::uuid`);
    await assert.rejects(db.$executeRaw`UPDATE "ActivityLog" SET "action" = 'REWRITE'`);
    await assert.rejects(db.$executeRaw`DELETE FROM "ActivityLog"`);
  } finally {
    await db.$disconnect();
    await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
  }
});
