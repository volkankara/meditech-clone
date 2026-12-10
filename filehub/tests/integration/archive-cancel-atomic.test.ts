import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { prisma } from "../../server/lib/prisma.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";

test("archive cancellation persists intent atomically and never eagerly deletes a legacy ZIP", async (t) => {
  const config = loadConfig({ ...process.env, NODE_ENV: "test" });
  const app = await buildApp(config), nextcloud = new NextcloudClient(config);
  t.after(async () => { await app.close(); });
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const administrator = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME! } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: administrator.username, password: process.env.SYSTEM_ADMIN_TEST_PASSWORD!, remember: false } });
  assert.equal(login.statusCode, 200, login.body);
  const headers = { cookie: String(login.headers["set-cookie"]).split(";")[0], "x-csrf-token": login.json<{ csrfToken: string }>().csrfToken, host: "localhost:3002", origin: "http://localhost:3002" };
  const space = await prisma.sharedSpace.create({ data: { name: `Cancel fixture ${suffix}`, ownerId: administrator.id, quotaBytes: 1024n ** 3n, provisioningStatus: "ACTIVE", nextcloudMountPoint: `cancel-fixture-${suffix}` } });
  t.after(async () => { await prisma.sharedSpace.update({ where: { id: space.id }, data: { deletedAt: new Date() } }); });
  const id = randomUUID(), resultRef = `Buray-File-Hub-Arsivleri/${id}.zip`, bytes = Buffer.from(`Legacy archive bytes ${suffix}`);
  await nextcloud.ensureServiceFolder("Buray-File-Hub-Arsivleri");
  await nextcloud.uploadServiceFile(resultRef, Readable.from([bytes]), bytes.length);
  // Legacy result has no new verified hash/ownership evidence. Never invent that evidence.
  const job = await prisma.archiveJob.create({ data: { id, spaceId: space.id, requestedById: administrator.id, status: "READY", resultRef, sizeBytes: BigInt(bytes.length), expiresAt: new Date(Date.now() + 120_000) } });
  const trigger = `cancel_audit_failure_${suffix}`;
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${trigger}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."action" = 'ARCHIVE_CANCELLED' AND NEW."objectId" = '${id}' THEN RAISE EXCEPTION 'Fixture cancel audit failure'; END IF; RETURN NEW; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${trigger}" BEFORE INSERT ON "ActivityLog" FOR EACH ROW EXECUTE FUNCTION "${trigger}"()`);
  try {
    const failed = await app.inject({ method: "DELETE", url: `/api/archives/${id}`, headers });
    assert.equal(failed.statusCode, 500, failed.body);
    assert.deepEqual(await prisma.archiveJob.findUniqueOrThrow({ where: { id } }), job, "Audit failure rolls back cancellation and cleanup intent");
    assert.equal(await prisma.archiveObjectOperation.count({ where: { archiveJobId: id, kind: "DELETE" } }), 0, "Failed audit cannot leave a committed physical-delete intent");
    assert.deepEqual(Buffer.from(await (await nextcloud.downloadServiceFile(resultRef)).arrayBuffer()), bytes, "A failed DB transaction cannot remove the physical ZIP first");
    assert.equal(await prisma.activityLog.count({ where: { objectId: id, action: "ARCHIVE_CANCELLED" } }), 0);
  } finally {
    await prisma.$executeRawUnsafe(`DROP TRIGGER "${trigger}" ON "ActivityLog"`);
    await prisma.$executeRawUnsafe(`DROP FUNCTION "${trigger}"()`);
  }
  const cancelled = await app.inject({ method: "DELETE", url: `/api/archives/${id}`, headers });
  assert.equal(cancelled.statusCode, 204, cancelled.body);
  const current = await prisma.archiveJob.findUniqueOrThrow({ where: { id } });
  assert.equal(current.status, "CANCELLED"); assert.equal(current.resultRef, null);
  const cleanup = await prisma.archiveObjectOperation.findFirstOrThrow({ where: { archiveJobId: id, kind: "DELETE" } });
  assert.equal(cleanup.phase, "REVIEW_REQUIRED"); assert.equal(cleanup.errorCode, "LEGACY_ARCHIVE_UNVERIFIED");
  assert.equal((await app.inject({ method: "GET", url: `/api/archives/${id}/download`, headers })).statusCode, 409, "Cancelled content is hidden immediately even if physical cleanup is pending");
  assert.equal((await app.inject({ method: "DELETE", url: `/api/archives/${id}`, headers })).statusCode, 204);
  assert.equal(await prisma.activityLog.count({ where: { objectId: id, action: "ARCHIVE_CANCELLED" } }), 1, "Idempotent cancellation does not duplicate audit");
  await app.close();
  assert.deepEqual(Buffer.from(await (await nextcloud.downloadServiceFile(resultRef)).arrayBuffer()), bytes, "Unverified legacy ZIP survives bounded worker cleanup without fabricated ownership proof");
});
