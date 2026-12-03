import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { Prisma, PrismaClient } from "@prisma/client";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { loadDocumentAccess } from "../../server/access/guard.js";
import { DocumentStorage } from "../../server/dms/storage.js";
import { AppError } from "../../server/lib/errors.js";
import { randomToken, sha256 } from "../../server/lib/crypto.js";
import { prisma } from "../../server/lib/prisma.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";
import { effectivePermissions, getSpaceAccess, requireSpaceOwner, requireSpacePermission } from "../../server/services/access.js";
import { Permission, RolePermissions } from "../../server/lib/permissions.js";
import { recoverStorageOperations } from "../../server/services/storage-recovery.js";
import { resolveStorageReceipt } from "../../server/services/storage-resolution.js";
import { createActivityAudit } from "../../server/services/audit.js";
import { startFakeNextcloud } from "../support/fake-nextcloud.js";

test("technical receipt migration rejects TRUNCATE and retains UTC defaults in an owned isolated schema", async () => {
  const name = `receipt_migration_${randomUUID().replaceAll("-", "")}`, url = new URL(process.env.DATABASE_URL!); url.searchParams.set("schema", name);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${name}"`);
  const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "execute", "--schema", "prisma/schema.prisma", "--file", "prisma/migrations/20261006060000_storage_commit_receipt/migration.sql"], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 30_000 });
    const row = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'Asia/Istanbul'");
      return tx.storageCommitReceipt.create({ data: { operationId: randomUUID(), documentId: randomUUID(), targetSpaceId: randomUUID(), currentVersionId: randomUUID(), kind: "PUT", bytes: 5n, documentRevision: 1, snapshot: {}, sha256: "a".repeat(64) } });
    });
    assert.ok(Math.abs(row.committedAt.getTime() - Date.now()) < 10_000);
    await assert.rejects(db.$executeRawUnsafe('TRUNCATE TABLE "StorageCommitReceipt"'));
    assert.equal(await db.storageCommitReceipt.count(), 1);
  } finally { await db.$disconnect(); await prisma.$executeRawUnsafe(`DROP SCHEMA "${name}" CASCADE`); }
});

test("privileged FileHub ownership stays separate from DMS policy; actor-free receipts recover exempt commits atomically", { timeout: 60_000 }, async (t) => {
  const suffix = randomUUID().slice(0, 8), admin = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME! } });
  const actors = [];
  for (const username of ["fyodor.dostoyevski", "bugra.korucu"]) {
    let actor = await prisma.user.findUnique({ where: { username } });
    if (!actor) {
      try { actor = await prisma.user.create({ data: { username, role: "SYSTEM_ADMIN", displayName: "Privileged compatibility fixture", passwordHash: admin.passwordHash } }); }
      catch (error) { if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error; actor = await prisma.user.findUniqueOrThrow({ where: { username } }); }
    }
    assert.equal(actor.role, "SYSTEM_ADMIN"); assert.equal(actor.status, "ACTIVE"); assert.equal(actor.deletedAt, null);
    actors.push(actor); // Existing account rows are read-only: never change names, role, status, quota or credentials.
  }
  const originals = actors.map((actor) => ({ ...actor }));
  const owner = await prisma.user.create({ data: { username: `privileged.owner.${suffix}`, displayName: "Unrelated space owner", passwordHash: admin.passwordHash } });
  const ordinaryAdmin = await prisma.user.create({ data: { username: `privileged.ordinary-admin.${suffix}`, role: "SYSTEM_ADMIN", displayName: "Ordinary admin fixture", passwordHash: admin.passwordHash } });
  const existing = await prisma.sharedSpace.aggregate({ _max: { nextcloudFolderId: true } });
  const fake = await startFakeNextcloud({ serviceUser: process.env.NEXTCLOUD_SERVICE_USER, firstGroupFolderId: Math.max(3_000_000, (existing._max.nextcloudFolderId ?? 0) + 1) });
  const config = loadConfig({ ...process.env, NODE_ENV: "test", NEXTCLOUD_URL: fake.url, DMS_PROCESSING_MODE: "legacy" });
  const nextcloud = new NextcloudClient(config), storage = new DocumentStorage(nextcloud), app = await buildApp(config);
  const sessions: string[] = [], spaces: string[] = [], documents: string[] = [];
  t.after(async () => {
    for (const id of sessions) await prisma.session.update({ where: { id }, data: { revokedAt: new Date() } });
    for (const id of documents) await prisma.document.updateMany({ where: { id }, data: { deletedAt: new Date() } });
    for (const id of spaces) await prisma.sharedSpace.update({ where: { id }, data: { deletedAt: new Date() } });
    await prisma.user.update({ where: { id: owner.id }, data: { status: "DISABLED" } });
    await prisma.user.update({ where: { id: ordinaryAdmin.id }, data: { status: "DISABLED" } });
    await app.close(); await fake.close();
  });
  const headersFor = async (userId: string) => {
    const token = randomToken(), csrf = randomToken();
    const session = await prisma.session.create({ data: { userId, tokenHash: sha256(token), csrfTokenHash: sha256(csrf), expiresAt: new Date(Date.now() + 120_000) } }); sessions.push(session.id);
    return { cookie: `${config.SESSION_COOKIE_NAME}=${token}`, "x-csrf-token": csrf, host: "localhost:3002", origin: "http://localhost:3002" };
  };
  const makeSpace = async (userId: string, patch: { closedAt?: Date; provisioningStatus?: "FAILED" } = {}) => {
    const id = randomUUID(), folder = await nextcloud.ensureGroupFolder(`Privileged ${id}`, 4096n);
    const space = await prisma.sharedSpace.create({ data: { id, ownerId: userId, name: `Privileged fixture ${id}`, visibility: "PRIVATE", quotaBytes: 4096n, provisioningStatus: "ACTIVE", nextcloudMountPoint: folder.mountPoint, nextcloudFolderId: folder.id, ...patch } }); spaces.push(id); return space;
  };
  const unrelated = await makeSpace(owner.id), closed = await makeSpace(owner.id, { closedAt: new Date() }), failed = await makeSpace(owner.id, { provisioningStatus: "FAILED" });
  const hiddenDocument = await prisma.document.create({ data: { spaceId: unrelated.id, createdById: owner.id, title: "Private unrelated DMS document", type: "Diğer", number: `PRIVATE-${suffix}` } }); documents.push(hiddenDocument.id);
  const actorHeaders = [];
  for (const actor of actors) {
    const headers = await headersFor(actor.id); actorHeaders.push(headers);
    const access = await getSpaceAccess(unrelated.id, actor.id); assert.equal(access.isOwner, true); assert.equal(access.permissions, RolePermissions.OWNER);
    assert.equal(access.space.ownerId, owner.id, "Virtual core owner never replaces the true owner");
    assert.equal((await requireSpaceOwner(closed.id, actor.id, { allowClosed: true })).ownerId, owner.id);
    await assert.rejects(requireSpacePermission(closed.id, actor.id, Permission.DOWNLOAD), (error: unknown) => error instanceof AppError && error.code === "SPACE_CLOSED");
    await assert.rejects(getSpaceAccess(failed.id, actor.id));
    const listed = await app.inject({ method: "GET", url: "/api/spaces", headers }); assert.equal(listed.statusCode, 200, listed.body);
    for (const id of [unrelated.id, closed.id, failed.id]) {
      const dto = listed.json<Array<{ id: string; ownerId: string; isOwner: boolean; permissions: string[]; membershipAccess: { isOwner: boolean; permissions: string[] } }>>().find((item) => item.id === id)!;
      assert.ok(dto); assert.equal(dto.ownerId, owner.id); assert.equal(dto.isOwner, true); assert.ok(dto.permissions.includes("UPLOAD"));
      assert.deepEqual(dto.membershipAccess, { isOwner: false, permissions: [] }, "Quality uses actual membership in a private area");
    }
    assert.equal(effectivePermissions(unrelated, null, actor.id).permissions, 0, "Pure permissions never acquire the core override");
    await assert.rejects(loadDocumentAccess(hiddenDocument.id, actor.id), (error: unknown) => error instanceof AppError && error.statusCode === 404);
  }
  await assert.rejects(getSpaceAccess(unrelated.id, ordinaryAdmin.id), (error: unknown) => error instanceof AppError && error.statusCode === 404, "Ordinary SYSTEM_ADMIN does not receive the named override");

  const source = await makeSpace(actors[0].id), headers = actorHeaders[0];
  const upload = async (id = randomUUID()) => {
    const boundary = randomUUID(), payload = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="spaceId"\r\n\r\n${source.id}\r\n--${boundary}\r\nContent-Disposition: form-data; name="uploadId"\r\n\r\n${id}\r\n--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify({ title: `Receipt ${id}`, type: "Diğer" })}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="private-receipt.txt"\r\nContent-Type: text/plain\r\n\r\nbytes\r\n--${boundary}--\r\n`);
    return app.inject({ method: "POST", url: "/api/dms/documents", headers: { ...headers, "content-type": `multipart/form-data; boundary=${boundary}` }, payload });
  };
  const created = await upload(); assert.equal(created.statusCode, 201, created.body);
  const documentId = created.json<{ id: string }>().id; documents.push(documentId);
  const operation = await prisma.storageOperation.findFirstOrThrow({ where: { documentId, status: "COMMITTED" } });
  const receipt = await prisma.storageCommitReceipt.findUniqueOrThrow({ where: { operationId: operation.id } });
  assert.equal(receipt.bytes, 5n); assert.equal(receipt.documentRevision, 1);
  const receiptText = JSON.stringify(receipt.snapshot);
  assert.ok(!receiptText.includes(actors[0].id) && !receiptText.includes(actors[0].username) && !receiptText.includes("private-receipt"));
  assert.equal(await prisma.activityLog.count({ where: { userId: actors[0].id, objectId: documentId } }), 0, "No synthetic activity log substitutes for the exemption");
  await assert.rejects(prisma.storageCommitReceipt.update({ where: { operationId: operation.id }, data: { sha256: "b".repeat(64) } }));
  await assert.rejects(prisma.storageCommitReceipt.delete({ where: { operationId: operation.id } }));

  // Emulate pre-migration commit evidence without deleting immutable new receipts.
  const legacy = await prisma.storageOperation.create({ data: { ...operation, id: randomUUID(), actorId: owner.id, status: "REVIEW_REQUIRED", leaseToken: randomUUID(), completedAt: null } });
  const legacyAudit = await createActivityAudit({ userId: owner.id, spaceId: source.id, action: "DOCUMENT_CREATED", objectType: "document", objectId: documentId, metadata: { storageOperationId: legacy.id, migrationFixture: true } });
  assert.ok(legacyAudit, "Ordinary legacy actor retains its original atomic audit proof");
  await resolveStorageReceipt(storage, nextcloud, legacy.id, actors[0].id, "Eski atomik audit makbuzu geriye uyumlu doğrulandı");
  assert.equal((await prisma.storageOperation.findUniqueOrThrow({ where: { id: legacy.id } })).status, "COMMITTED");
  assert.equal(await prisma.storageCommitReceipt.findUnique({ where: { operationId: legacy.id } }), null, "Resolver never fabricates a historical technical receipt");

  const missing = await prisma.storageOperation.create({ data: { ...operation, id: randomUUID(), status: "REVIEW_REQUIRED", leaseToken: randomUUID(), completedAt: null } });
  await assert.rejects(resolveStorageReceipt(storage, nextcloud, missing.id, actors[0].id, "Eksik makbuz kanıtı reddedilmeli"), (error: unknown) => error instanceof AppError && error.code === "STORAGE_RECEIPT_UNPROVEN");
  assert.equal((await prisma.storageOperation.findUniqueOrThrow({ where: { id: missing.id } })).status, "REVIEW_REQUIRED");
  await prisma.storageOperation.update({ where: { id: missing.id }, data: { status: "ROLLED_BACK", nextAttemptAt: new Date(Date.now() + 60_000) } }); // Retire only this synthetic, no-write intent.

  const mismatched = await prisma.storageOperation.create({ data: { ...operation, id: randomUUID(), actorId: owner.id, status: "REVIEW_REQUIRED", leaseToken: randomUUID(), completedAt: null } });
  await createActivityAudit({ userId: owner.id, spaceId: source.id, action: "DOCUMENT_CREATED", objectType: "document", objectId: documentId, metadata: { storageOperationId: mismatched.id, migrationFixture: true } });
  await prisma.storageCommitReceipt.create({ data: { ...receipt, operationId: mismatched.id, snapshot: receipt.snapshot as Prisma.InputJsonValue } });
  await assert.rejects(resolveStorageReceipt(storage, nextcloud, mismatched.id, actors[0].id, "Başka intentten kopyalanmış teknik makbuz reddedilmeli"), (error: unknown) => error instanceof AppError && error.code === "STORAGE_RECEIPT_UNPROVEN");
  assert.equal((await prisma.storageOperation.findUniqueOrThrow({ where: { id: mismatched.id } })).status, "REVIEW_REQUIRED", "Corrupt technical evidence cannot silently downgrade to a valid-looking old audit");
  await prisma.storageOperation.update({ where: { id: mismatched.id }, data: { status: "ROLLED_BACK", nextAttemptAt: new Date(Date.now() + 60_000) } });
  await prisma.storageOperation.update({ where: { id: operation.id }, data: { status: "RECOVERING", leaseExpiresAt: new Date(0), nextAttemptAt: new Date(0) } });
  assert.equal((await recoverStorageOperations(storage, { operationId: operation.id })).reviewRequired, 1);
  await resolveStorageReceipt(storage, nextcloud, operation.id, actors[0].id, "Teknik makbuz ve fiziksel hash doğrulaması");
  assert.equal((await prisma.storageOperation.findUniqueOrThrow({ where: { id: operation.id } })).status, "COMMITTED");
  assert.deepEqual(await prisma.storageCommitReceipt.findUniqueOrThrow({ where: { operationId: operation.id } }), receipt);
  assert.equal(await prisma.activityLog.count({ where: { userId: actors[0].id, objectId: documentId } }), 0);

  const rejectedId = randomUUID(), trigger = `receipt_failure_${suffix}`;
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${trigger}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."documentId" = '${rejectedId}'::uuid THEN RAISE EXCEPTION 'Synthetic immutable receipt failure'; END IF; RETURN NEW; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${trigger}" BEFORE INSERT ON "StorageCommitReceipt" FOR EACH ROW EXECUTE FUNCTION "${trigger}"()`);
  try {
    const rejected = await upload(rejectedId); assert.equal(rejected.statusCode, 500, rejected.body);
    assert.equal(await prisma.document.findUnique({ where: { id: rejectedId } }), null);
    assert.equal(await prisma.storageCommitReceipt.count({ where: { documentId: rejectedId } }), 0);
    assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: source.id } })).usedBytes, 5n, "Domain, quota and technical receipt roll back together");
  } finally { await prisma.$executeRawUnsafe(`DROP TRIGGER "${trigger}" ON "StorageCommitReceipt"`); await prisma.$executeRawUnsafe(`DROP FUNCTION "${trigger}"()`); }
  const rejectedOperation = await prisma.storageOperation.findFirstOrThrow({ where: { documentId: rejectedId } });
  await prisma.storageOperation.update({ where: { id: rejectedOperation.id }, data: { leaseExpiresAt: new Date(0), nextAttemptAt: new Date(0) } });
  assert.equal((await recoverStorageOperations(storage, { operationId: rejectedOperation.id })).recovered, 1);
  const target = await makeSpace(actors[0].id), unit = await prisma.organizationUnit.create({ data: { name: `Receipt target ${suffix}` } });
  await prisma.sharedSpace.update({ where: { id: target.id }, data: { unitId: unit.id } });
  const moved = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/transfer`, headers, payload: { revision: 1, targetSpaceId: target.id, reason: "Teknik MOVE makbuz doğrulaması" } });
  assert.equal(moved.statusCode, 200, moved.body);
  const move = await prisma.storageOperation.findFirstOrThrow({ where: { documentId, kind: "MOVE", status: "COMMITTED" } });
  const moveReceipt = await prisma.storageCommitReceipt.findUniqueOrThrow({ where: { operationId: move.id } });
  assert.equal(moveReceipt.sourceSpaceId, source.id); assert.equal(moveReceipt.targetSpaceId, target.id); assert.equal(moveReceipt.documentRevision, 2); assert.equal(moveReceipt.bytes, 5n);
  await prisma.storageOperation.update({ where: { id: move.id }, data: { status: "RECOVERING", leaseExpiresAt: new Date(0), nextAttemptAt: new Date(0) } });
  assert.equal((await recoverStorageOperations(storage, { operationId: move.id })).reviewRequired, 1);
  await resolveStorageReceipt(storage, nextcloud, move.id, actors[0].id, "MOVE fiziksel yerleşimi ve atomik teknik makbuzu doğrulandı");
  assert.equal((await prisma.storageOperation.findUniqueOrThrow({ where: { id: move.id } })).status, "COMMITTED");
  assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: source.id } })).usedBytes, 0n);
  assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: target.id } })).usedBytes, 5n);
  assert.equal(await prisma.activityLog.count({ where: { userId: actors[0].id, objectId: documentId } }), 0);
  for (let i = 0; i < actors.length; i++) assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: actors[i].id } }), originals[i], "Existing privileged identity/role/quota/credentials/status remain unchanged");
});
