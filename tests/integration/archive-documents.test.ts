import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { unzipSync } from "fflate";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { archiveManifestSchema } from "../../server/dms/archive.js";
import { DocumentStorage } from "../../server/dms/storage.js";
import { prisma } from "../../server/lib/prisma.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";
import { assertArchiveManifest } from "../../server/services/archive-documents.js";

test("shared ZIP preserves core files while enforcing DMS policy, quarantine, physical integrity and fresh download access", async (t) => {
  const config = loadConfig({ ...process.env, NODE_ENV: "test" });
  const app = await buildApp(config), nextcloud = new NextcloudClient(config);
  t.after(async () => { await app.close(); });
  const suffix = randomUUID().slice(0, 8);
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME! } });
  const owner = await prisma.user.create({ data: { username: `archive.owner.${suffix}`, displayName: "ZIP owner", passwordHash: admin.passwordHash, quotaBytes: BigInt(10 * 1024 ** 3) } });
  const successor = await prisma.user.create({ data: { username: `archive.next.${suffix}`, displayName: "ZIP next owner", passwordHash: admin.passwordHash } });
  t.after(async () => {
    await prisma.userPermissionOverride.deleteMany({ where: { userId: owner.id } });
    await prisma.document.updateMany({ where: { createdById: owner.id }, data: { deletedAt: new Date() } });
    await prisma.sharedSpace.updateMany({ where: { name: { startsWith: `ZIP ${suffix}` } }, data: { deletedAt: new Date() } });
    await prisma.user.updateMany({ where: { id: { in: [owner.id, successor.id] } }, data: { status: "DISABLED" } });
  });
  const login = async (username: string) => {
    const response = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password: process.env.SYSTEM_ADMIN_TEST_PASSWORD!, remember: false } });
    assert.equal(response.statusCode, 200, response.body);
    return { cookie: String(response.headers["set-cookie"]).split(";")[0], "x-csrf-token": response.json<{ csrfToken: string }>().csrfToken, host: "localhost:3002", origin: "http://localhost:3002" };
  };
  const headers = await login(owner.username), successorHeaders = await login(successor.username), adminHeaders = await login(admin.username);
  const createSpace = async (name: string) => {
    const response = await app.inject({ method: "POST", url: "/api/spaces", headers, payload: { name, quotaBytes: String(1024 ** 3), visibility: "PRIVATE" } });
    assert.equal(response.statusCode, 201, response.body);
    return prisma.sharedSpace.findUniqueOrThrow({ where: { id: response.json<{ id: string }>().id } });
  };
  const space = await createSpace(`ZIP ${suffix} source`), target = await createSpace(`ZIP ${suffix} target`);
  const boundary = `archive${randomUUID()}`, bytes = Buffer.from("Original verified DMS bytes");
  const response = await app.inject({ method: "POST", url: "/api/dms/documents", headers: { ...headers, "content-type": `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="spaceId"\r\n\r\n${space.id}\r\n--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify({ title: `ZIP document ${suffix}`, type: "Diğer" })}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="document.txt"\r\nContent-Type: text/plain\r\n\r\n`), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]) });
  assert.equal(response.statusCode, 201, response.body);
  const document = await prisma.document.findUniqueOrThrow({ where: { id: response.json<{ id: string }>().id } });
  const version = await prisma.documentVersion.findUniqueOrThrow({ where: { id: document.currentVersionId! } });
  const clone = await prisma.documentVersion.create({ data: { ...version, metadata: version.metadata as Prisma.InputJsonValue, id: randomUUID(), sequence: 2 } });
  await prisma.document.update({ where: { id: document.id }, data: { currentVersionId: clone.id } });
  await nextcloud.putFile(space.nextcloudMountPoint!, "ordinary.txt", Buffer.from("Existing core file"), "text/plain");
  const quotaBefore = (await prisma.sharedSpace.findUniqueOrThrow({ where: { id: space.id } })).usedBytes;
  const requestArchive = async (expected: "READY" | "FAILED" = "READY") => {
    const requested = await app.inject({ method: "POST", url: `/api/spaces/${space.id}/archives`, headers });
    assert.equal(requested.statusCode, 202, requested.body);
    assert.ok(!requested.body.includes("dmsManifest"));
    const id = requested.json<{ id: string }>().id;
    for (let attempt = 0; attempt < 150; attempt += 1) {
      const job = await prisma.archiveJob.findUniqueOrThrow({ where: { id } });
      if (["READY", "FAILED"].includes(job.status)) { assert.equal(job.status, expected, job.errorCode ?? "archive state"); return job; }
      await delay(100);
    }
    assert.fail("Archive worker did not reach a terminal state");
  };
  const job = await requestArchive();
  const manifest = archiveManifestSchema.parse(job.dmsManifest);
  assert.equal(manifest.entries.length, 1, "Logical copies share only one physical ZIP file");
  assert.equal(manifest.entries[0].versionId, clone.id);
  const download = (auth = headers, id = job.id) => app.inject({ method: "GET", url: `/api/archives/${id}/download`, headers: auth });
  assert.equal((await download(adminHeaders)).statusCode, 404, "System admin has no private-space backdoor");
  const downloaded = await download();
  assert.equal(downloaded.statusCode, 200, downloaded.body);
  const contents = unzipSync(downloaded.rawPayload);
  assert.deepEqual(Buffer.from(contents[`${space.name}/${version.storagePath}`]), bytes);
  assert.equal(Buffer.from(contents[`${space.name}/ordinary.txt`]).toString(), "Existing core file");
  assert.equal(Object.keys(contents).filter((name) => name.endsWith("_document.txt")).length, 1);
  const listed = await app.inject({ method: "GET", url: "/api/archives?limit=100", headers });
  assert.ok(!listed.body.includes("dmsManifest") && !listed.body.includes(version.storagePath) && !listed.body.includes(clone.id));
  // Reprocessing any logical version of the same physical file quarantines that file in old ZIPs.
  await prisma.documentVersion.update({ where: { id: version.id }, data: { malwareScan: "INFECTED" } });
  assert.equal((await download()).statusCode, 423);
  assert.equal((await requestArchive("FAILED")).errorCode, "DOCUMENT_QUARANTINED");
  await prisma.documentVersion.update({ where: { id: version.id }, data: { malwareScan: "CLEAN" } });
  const deny = await prisma.userPermissionOverride.create({ data: { userId: owner.id, permission: "document.download", effect: "DENY", scope: "ORGANIZATION", reason: "Synthetic ZIP regression" } });
  assert.equal((await download()).statusCode, 403, "Owner identity cannot override explicit DMS download DENY");
  assert.equal((await requestArchive("FAILED")).errorCode, "PERMISSION_DENIED");
  await prisma.userPermissionOverride.delete({ where: { id: deny.id } });
  await assert.rejects(assertArchiveManifest(manifest, space.id, owner.id, { ...config, NODE_ENV: "production" }), (error: unknown) => (error as { code: string }).code === "DOCUMENT_QUARANTINED", "Development evidence cannot authorize production ZIPs");
  await nextcloud.putFile(space.nextcloudMountPoint!, version.storagePath, Buffer.alloc(bytes.length, "x"), "text/plain");
  assert.equal((await requestArchive("FAILED")).errorCode, "ARCHIVE_DOCUMENT_CHECKSUM");
  await nextcloud.putFile(space.nextcloudMountPoint!, version.storagePath, bytes, "text/plain");
  const orphanPath = `.belge-merkezi/${randomUUID()}/${randomUUID()}_orphan.txt`;
  await nextcloud.ensureFolder(space.nextcloudMountPoint!, orphanPath.slice(0, orphanPath.lastIndexOf("/")));
  await nextcloud.putFile(space.nextcloudMountPoint!, orphanPath, Buffer.from("Unregistered bytes"), "text/plain");
  assert.equal((await requestArchive("FAILED")).errorCode, "ARCHIVE_DOCUMENT_CHANGED");
  await nextcloud.delete(space.nextcloudMountPoint!, orphanPath);
  // READY and its audit must commit together: an audit failure cannot leave a READY dangling ZIP.
  const trigger = `archive_ready_failure_${suffix}`;
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${trigger}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."action" = 'ARCHIVE_READY' AND NEW."spaceId" = '${space.id}'::uuid THEN RAISE EXCEPTION 'Synthetic archive-ready audit failure'; END IF; RETURN NEW; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${trigger}" BEFORE INSERT ON "ActivityLog" FOR EACH ROW EXECUTE FUNCTION "${trigger}"()`);
  try {
    const failed = await requestArchive("FAILED");
    assert.equal(failed.errorCode, "ARCHIVE_UNEXPECTED");
    assert.equal(failed.resultRef, null); assert.equal(failed.dmsManifest, null);
    await assert.rejects(nextcloud.downloadServiceFile(`Buray-File-Hub-Arsivleri/${failed.id}.zip`), (error: unknown) => (error as { code: string }).code === "NEXTCLOUD_404");
    assert.equal((await download()).statusCode, 200, "A different already-committed ZIP is preserved");
  } finally {
    await prisma.$executeRawUnsafe(`DROP TRIGGER "${trigger}" ON "ActivityLog"`);
    await prisma.$executeRawUnsafe(`DROP FUNCTION "${trigger}"()`);
  }
  // No bytes are deleted or fabricated for legacy archives; their safety must be proven by rebuilding.
  const legacy = await prisma.archiveJob.create({ data: { spaceId: space.id, requestedById: owner.id, status: "READY", resultRef: job.resultRef, sizeBytes: job.sizeBytes, expiresAt: job.expiresAt } });
  const old = await download(headers, legacy.id);
  assert.equal(old.statusCode, 409); assert.equal(old.json<{ error: { code: string } }>().error.code, "ARCHIVE_REBUILD_REQUIRED");
  assert.equal((await prisma.archiveJob.findUniqueOrThrow({ where: { id: legacy.id } })).resultRef, job.resultRef);
  await prisma.sharedSpace.update({ where: { id: space.id }, data: { closedAt: new Date() } });
  assert.equal((await download()).statusCode, 409);
  await prisma.sharedSpace.update({ where: { id: space.id }, data: { closedAt: null } });
  await prisma.document.update({ where: { id: document.id }, data: { deletedAt: new Date() } });
  assert.equal((await download()).statusCode, 404);
  await prisma.document.update({ where: { id: document.id }, data: { deletedAt: null } });
  await new DocumentStorage(nextcloud).moveDocumentFolder(space.nextcloudMountPoint!, document.id, target.nextcloudMountPoint!);
  await prisma.document.update({ where: { id: document.id }, data: { spaceId: target.id } });
  assert.equal((await download()).statusCode, 409, "Old ZIP does not retain access to a moved document");
  await prisma.sharedSpace.update({ where: { id: space.id }, data: { ownerId: successor.id } });
  assert.equal((await download()).statusCode, 403, "Former requesting owner cannot keep downloading raw core files");
  assert.equal((await download(successorHeaders)).statusCode, 404, "New space owner cannot inherit a private moved document from an old ZIP");
  assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: space.id } })).usedBytes, quotaBefore, "Archive operations do not change DMS quota");
});
