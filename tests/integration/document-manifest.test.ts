import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { manifestLimits } from "../../server/dms/manifest-file.js";
import { hashPassword } from "../../server/lib/crypto.js";
import { prisma } from "../../server/lib/prisma.js";
import { prepareDocumentManifest } from "../../server/services/document-manifest.js";

test("manifest: direct grants, closed spaces, snapshot consistency, fresh DENY/expiry and all-or-error HTTP delivery", async (t) => {
  const app = await buildApp(loadConfig({ ...process.env, NODE_ENV: "test" }));
  t.after(async () => { await app.close(); await prisma.$disconnect(); });
  const suffix = randomUUID(); const password = "Manifest!2026Start"; const passwordHash = await hashPassword(password);
  const owner = await prisma.user.create({ data: { username: `manifest.owner.${suffix}`, displayName: "Manifest owner", passwordHash } });
  const viewer = await prisma.user.create({ data: { username: `manifest.viewer.${suffix}`, displayName: "Manifest viewer", passwordHash, role: "SYSTEM_ADMIN" } });
  const space = await prisma.sharedSpace.create({ data: { name: "Manifest private", ownerId: owner.id, quotaBytes: 10000n, provisioningStatus: "ACTIVE", closedAt: new Date() } });
  const document = await prisma.document.create({ data: { spaceId: space.id, createdById: owner.id, number: "M-1", title: "Original İstanbul", type: "Diğer", confidentiality: "TOP_SECRET" } });
  const version = await prisma.documentVersion.create({ data: { documentId: document.id, sequence: 1, storagePath: "must-never-leak", filename: "original.txt", mime: "text/plain", size: 1n, sha256: "0".repeat(64), metadata: { title: "Old snapshot 你好" }, createdById: owner.id } });
  await prisma.document.update({ where: { id: document.id }, data: { currentVersionId: version.id } });
  const files = async () => (await readdir(tmpdir())).filter((name) => name.startsWith("filehub-dms-manifest-")).sort();
  const initial = await files();
  const login = async (username: string) => {
    const response = await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: username === owner.username ? "10.86.0.1" : "10.86.0.2", payload: { username, password, remember: false } });
    assert.equal(response.statusCode, 200, response.body);
    const raw = response.headers["set-cookie"]!; return { cookie: (Array.isArray(raw) ? raw[0] : raw).split(";", 1)[0] };
  };
  const viewerHeaders = await login(viewer.username); const ownerHeaders = await login(owner.username);
  const empty = await app.inject({ method: "GET", url: "/api/dms/export", headers: viewerHeaders });
  assert.equal(empty.statusCode, 200, empty.body); assert.deepEqual(empty.json().documents, [], "Administration does not grant content access.");
  const grant = await prisma.documentAccessGrant.create({ data: { documentId: document.id, userId: viewer.id, grantedById: owner.id, permissions: [], clearance: 5, expiresAt: new Date(Date.now() + 600_000) } });
  const prepared = await prepareDocumentManifest(viewer.id);
  try {
    assert.equal(prepared.documents, 1); assert.equal(prepared.versions, 1);
    await prisma.document.update({ where: { id: document.id }, data: { title: "Changed after snapshot" } });
    await prepared.validateVisibility();
    const body = JSON.parse(await readFile(prepared.path, "utf8"));
    assert.equal(body.documents[0].title, "Original İstanbul");
    assert.deepEqual(body.versions[0].metadata, { title: "Old snapshot 你好" });
    await prisma.documentAccessGrant.update({ where: { id: grant.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    await assert.rejects(prepared.validateVisibility(), { code: "DOCUMENT_EXPORT_CHANGED" });
  } finally { await prepared.dispose(); }
  await assert.rejects(stat(prepared.path), { code: "ENOENT" });
  await prisma.documentAccessGrant.update({ where: { id: grant.id }, data: { expiresAt: null } });
  const changedClassification = await prepareDocumentManifest(viewer.id);
  try {
    await prisma.document.update({ where: { id: document.id }, data: { confidentiality: "PUBLIC" } });
    await assert.rejects(changedClassification.validateVisibility(), { code: "DOCUMENT_EXPORT_CHANGED" }, "The same ID is insufficient when an old confidential snapshot has changed security context.");
  } finally { await changedClassification.dispose(); }
  await prisma.document.update({ where: { id: document.id }, data: { confidentiality: "TOP_SECRET" } });
  const response = await app.inject({ method: "GET", url: "/api/dms/export", headers: viewerHeaders });
  assert.equal(response.statusCode, 200, response.body);
  assert.match(String(response.headers["content-disposition"]), /attachment.*\.json/);
  assert.equal(Number(response.headers["content-length"]), Buffer.byteLength(response.body));
  assert.equal(response.headers["cache-control"], "no-store");
  assert.doesNotMatch(response.body, /storagePath|must-never-leak|leaseToken|passwordHash|DocumentPage/);
  assert.equal(response.json().versions[0].size, "1"); assert.equal(response.json().documents.length, 1);
  const audit = await prisma.activityLog.findFirstOrThrow({ where: { requestId: String(response.headers["x-request-id"]), action: "DOCUMENT_MANIFEST_EXPORTED" } });
  assert.equal((audit.metadata as { phase: string }).phase, "PREPARED", "Audit records preparation, not an unverifiable claim of client receipt.");
  const denial = await prisma.userPermissionOverride.create({ data: { userId: viewer.id, permission: "document.view", scope: "ORGANIZATION", effect: "DENY", validFrom: new Date(Date.now() - 60000) } });
  assert.deepEqual((await app.inject({ method: "GET", url: "/api/dms/export", headers: viewerHeaders })).json().documents, []);
  await prisma.userPermissionOverride.update({ where: { id: denial.id }, data: { revokedAt: new Date() } });
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(prepareDocumentManifest(owner.id, cancelled.signal), { code: "DOCUMENT_EXPORT_CANCELLED" });
  await prisma.documentVersion.update({ where: { id: version.id }, data: { metadata: { legacyLarge: "a".repeat(manifestLimits.rowBytes) } } });
  const tooLarge = await app.inject({ method: "GET", url: "/api/dms/export", headers: ownerHeaders });
  assert.equal(tooLarge.statusCode, 413); assert.equal(tooLarge.json().error.code, "DOCUMENT_EXPORT_TOO_LARGE");
  assert.equal(tooLarge.headers["content-disposition"], undefined); assert.doesNotMatch(tooLarge.body, /legacyLarge|must-never-leak/);
  await prisma.documentVersion.update({ where: { id: version.id }, data: { metadata: {} } });
  // Real DB fault injection; Prisma's proxied methods are not replaceable through Node's method mocks.
  const failureName = `test_manifest_audit_${suffix.replaceAll("-", "")}`;
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${failureName}"() RETURNS trigger LANGUAGE plpgsql AS $body$ BEGIN RAISE EXCEPTION 'Injected manifest audit persistence failure'; END; $body$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${failureName}" BEFORE INSERT ON "ActivityLog" FOR EACH ROW WHEN (NEW.action = 'DOCUMENT_MANIFEST_EXPORTED') EXECUTE FUNCTION "${failureName}"()`);
  try {
    const rejected = await app.inject({ method: "GET", url: "/api/dms/export", headers: ownerHeaders });
    assert.equal(rejected.statusCode, 500); assert.equal(rejected.headers["content-disposition"], undefined);
    assert.doesNotMatch(rejected.body, /Changed after snapshot|Old snapshot/);
  } finally {
    await prisma.$executeRawUnsafe(`DROP TRIGGER "${failureName}" ON "ActivityLog"`);
    await prisma.$executeRawUnsafe(`DROP FUNCTION "${failureName}"()`);
  }
  await prisma.document.update({ where: { id: document.id }, data: { deletedAt: new Date() } });
  assert.deepEqual((await app.inject({ method: "GET", url: "/api/dms/export", headers: ownerHeaders })).json().documents, []);
  await app.close(); assert.deepEqual(await files(), initial, "All temporary artifacts and active slots must be released.");
});
