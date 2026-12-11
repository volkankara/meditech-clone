import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { LightMyRequestResponse } from "fastify";
import type { User } from "@prisma/client";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { randomToken, sha256 } from "../../server/lib/crypto.js";
import { prisma } from "../../server/lib/prisma.js";
import { AUDIT_EXCLUDED_USERNAMES } from "../../server/lib/privileged-system-admins.js";

test("legacy privileged audit policy preserves history, filters readers and keeps ordinary mutations audit-atomic", async (t) => {
  const config = loadConfig({ ...process.env, NODE_ENV: "test" });
  const app = await buildApp(config);
  t.after(async () => { await app.close(); });
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const administrator = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME! } });
  assert.ok(!AUDIT_EXCLUDED_USERNAMES.some((name) => name === administrator.username), "Ordinary administrator fixture must remain audited");
  const privileged: User[] = [];
  for (const username of AUDIT_EXCLUDED_USERNAMES) {
    const existing = await prisma.user.findUnique({ where: { username } });
    const user = existing ?? await prisma.user.create({ data: { username, displayName: `Privileged fixture ${username}`, role: "SYSTEM_ADMIN", status: "ACTIVE", passwordHash: administrator.passwordHash } });
    assert.equal(user.role, "SYSTEM_ADMIN"); assert.equal(user.status, "ACTIVE"); assert.equal(user.deletedAt, null);
    privileged.push(user);
  }
  const headersFor = async (userId: string) => {
    const token = randomToken(), csrfToken = randomToken();
    const session = await prisma.session.create({ data: { userId, tokenHash: sha256(token), csrfTokenHash: sha256(csrfToken), expiresAt: new Date(Date.now() + 120_000), reauthenticatedAt: new Date() } });
    t.after(async () => { await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } }); });
    return { cookie: `${config.SESSION_COOKIE_NAME}=${token}`, "x-csrf-token": csrfToken, host: "localhost:3002", origin: "http://localhost:3002" };
  };
  const ordinaryHeaders = await headersFor(administrator.id), specialHeaders = await headersFor(privileged[0].id);
  const protectedBefore = await prisma.user.findUniqueOrThrow({ where: { id: privileged[0].id } });
  for (const payload of [{ role: "USER" }, { status: "DISABLED" }]) {
    const response: LightMyRequestResponse = await app.inject({ method: "PATCH", url: `/api/admin/users/${privileged[0].id}`, headers: ordinaryHeaders, payload });
    assert.equal(response.statusCode, 403, response.body); assert.equal(response.json<{ error: { code: string } }>().error.code, "PROTECTED_SYSTEM_ADMIN");
  }
  assert.equal((await app.inject({ method: "DELETE", url: `/api/admin/users/${privileged[0].id}`, headers: ordinaryHeaders })).statusCode, 403);
  assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: privileged[0].id } }), protectedBefore, "Protected account IDs, bindings, role, quota and status remain untouched");

  const space = await prisma.sharedSpace.create({ data: { name: `Audit fixture ${suffix}`, ownerId: administrator.id, provisioningStatus: "ACTIVE", nextcloudMountPoint: `audit-fixture-${suffix}`, quotaBytes: 1024n ** 3n } });
  const document = await prisma.document.create({ data: { spaceId: space.id, createdById: administrator.id, number: `AUD-${suffix}`, title: `Audit document ${suffix}`, type: "Diğer" } });
  t.after(async () => {
    await prisma.document.update({ where: { id: document.id }, data: { deletedAt: new Date() } });
    await prisma.sharedSpace.update({ where: { id: space.id }, data: { deletedAt: new Date() } });
  });
  const action = `HISTORICAL_FIXTURE_${suffix}`;
  const ordinaryRow = await prisma.activityLog.create({ data: { userId: administrator.id, spaceId: space.id, action, objectType: "document", objectId: document.id } });
  const nullRow = await prisma.activityLog.create({ data: { spaceId: space.id, action, objectType: "document", objectId: document.id } });
  // Rehearse rows that predate exclusion. The fixture-only suspension and inserts
  // are atomic, so a failure cannot leave the live insert guard disabled.
  const hidden = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('ALTER TABLE "ActivityLog" DISABLE TRIGGER activity_log_exclude_protected_system_admins');
    const rows = await Promise.all(privileged.map((user) => tx.activityLog.create({ data: { userId: user.id, spaceId: space.id, action, objectType: "document", objectId: document.id } })));
    await tx.$executeRawUnsafe('ALTER TABLE "ActivityLog" ENABLE TRIGGER activity_log_exclude_protected_system_admins');
    return rows;
  });
  for (const user of privileged) await assert.rejects(prisma.activityLog.create({ data: { userId: user.id, action: "FORBIDDEN_FIXTURE", objectType: "user" } }), /Protected system administrator activity must not be logged/);
  for (const url of ["/api/activity?limit=200", `/api/admin/activity?action=${action}&limit=200`, `/api/admin/activity/export?action=${action}&limit=200`, `/api/dms/documents/${document.id}/activity`, `/api/admin/users/${privileged[0].id}`]) {
    const response = await app.inject({ method: "GET", url, headers: ordinaryHeaders });
    assert.equal(response.statusCode, 200, response.body);
    for (const row of hidden) assert.ok(!response.body.includes(row.id), `${url} must filter legacy exempt-actor history before projection/pagination`);
    if (!url.startsWith("/api/admin/users/")) {
      assert.ok(response.body.includes(ordinaryRow.id), `${url} retains ordinary actors`);
      assert.ok(response.body.includes(nullRow.id), `${url} retains system/null actors`);
    }
  }
  assert.equal(await prisma.activityLog.count({ where: { id: { in: hidden.map((row) => row.id) } } }), privileged.length, "Filtering never purges existing append-only history");
  const filtered = await app.inject({ method: "GET", url: `/api/admin/activity?userId=${privileged[0].id}&action=${action}`, headers: ordinaryHeaders });
  assert.deepEqual(filtered.json<{ items: unknown[] }>().items, [], "An explicit actor filter cannot bypass exclusion");

  // A fixture-scoped DB failure proves both domain and ActivityLog commit together for ordinary actors.
  const trigger = `fixture_audit_failure_${suffix}`, objectName = `Audit rollback ${suffix}`;
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${trigger}"() RETURNS trigger AS $$ BEGIN IF NEW."objectName" = '${objectName}' THEN RAISE EXCEPTION 'fixture audit failure'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${trigger}" BEFORE INSERT ON "ActivityLog" FOR EACH ROW EXECUTE FUNCTION "${trigger}"()`);
  t.after(async () => {
    await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trigger}" ON "ActivityLog"`);
    await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${trigger}"()`);
  });
  const payload = { username: `audit.rollback.${suffix}`, displayName: objectName, password: "AuditFixture!Safe2026", role: "USER" };
  const failed = await app.inject({ method: "POST", url: "/api/admin/users", headers: ordinaryHeaders, payload });
  assert.equal(failed.statusCode, 500, failed.body);
  assert.equal(await prisma.user.count({ where: { username: payload.username } }), 0, "Audit failure rolls back user creation");
  const failedType = await app.inject({ method: "POST", url: "/api/admin/dms/document-types", headers: ordinaryHeaders, payload: { name: objectName, fields: [] } });
  assert.equal(failedType.statusCode, 500, failedType.body);
  assert.equal(await prisma.documentTypeDefinition.count({ where: { name: objectName } }), 0, "Audit failure rolls back definition and immutable schema creation");
  const created = await app.inject({ method: "POST", url: "/api/admin/users", headers: specialHeaders, payload });
  assert.equal(created.statusCode, 201, created.body);
  const specialType = await app.inject({ method: "POST", url: "/api/admin/dms/document-types", headers: specialHeaders, payload: { name: objectName, fields: [] } });
  assert.equal(specialType.statusCode, 201, specialType.body);
  assert.equal(await prisma.activityLog.count({ where: { objectName } }), 0, "Canonical exempt actor skips only ActivityLog insert; domain rows still commit");
  assert.equal(await prisma.documentTypeSchema.count({ where: { typeId: specialType.json<{ id: string }>().id } }), 1, "Immutable domain schema evidence is not exempted");
  assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: privileged[0].id } }), protectedBefore, "No privileged account profile is rewritten during API operations");
  t.after(async () => { await prisma.user.update({ where: { id: created.json<{ id: string }>().id }, data: { status: "DISABLED" } }); });
});
