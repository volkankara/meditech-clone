import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { FastifyRequest } from "fastify";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { loadDocumentAccess } from "../../server/access/guard.js";
import { lockTaskDocument } from "../../server/services/document-tasks.js";
import { createDocument } from "../../server/services/documents.js";
import { parseDocumentMetadata } from "../../server/dms/domain.js";
import { validateDocumentFile } from "../../server/dms/files.js";
import { MalwareScanner } from "../../server/dms/malware.js";
import { DocumentStorage } from "../../server/dms/storage.js";
import { renderTemplate } from "../../server/dms/templates.js";
import { storageCommitFingerprint } from "../../server/dms/storage-commit-receipt.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";
import { assertArchiveManifest } from "../../server/services/archive-documents.js";
import { prepareDocumentManifest } from "../../server/services/document-manifest.js";
import { prisma } from "../../server/lib/prisma.js";
import { templateDocx } from "../fixtures/template-docx.js";

test("review regressions: history boundaries, audit-atomic saved views and task snapshot fencing", async (t) => {
  const config = loadConfig({ ...process.env, NODE_ENV: "test" });
  const app = await buildApp(config);
  t.after(() => app.close());
  const suffix = randomUUID().replaceAll("-", "");
  const bootstrap = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME ?? "admin" } });
  const owner = await prisma.user.create({ data: { username: `review.owner.${suffix}`, displayName: "Review owner", passwordHash: bootstrap.passwordHash, role: "SYSTEM_ADMIN" } });
  const viewer = await prisma.user.create({ data: { username: `review.${suffix}`, displayName: "Review reader", passwordHash: owner.passwordHash } });
  const login = async (username: string) => {
    const response = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password: process.env.SYSTEM_ADMIN_TEST_PASSWORD } });
    assert.equal(response.statusCode, 200, response.body);
    return { cookie: String(response.headers["set-cookie"]).split(";")[0], "x-csrf-token": response.json<{ csrfToken: string }>().csrfToken, host: "localhost:3002", origin: "http://localhost:3002" };
  };
  const admin = await login(owner.username), reader = await login(viewer.username);
  const post = (url: string, payload: unknown, headers = admin) => app.inject({ method: "POST", url, headers: { ...headers, "content-type": "application/json" }, payload: JSON.stringify(payload) });
  const get = (url: string, headers = reader) => app.inject({ method: "GET", url, headers });
  const space = await post("/api/spaces", { name: `Review source ${suffix}`, quotaBytes: String(1024 ** 3), visibility: "PRIVATE" });
  assert.equal(space.statusCode, 201, space.body);
  const spaceId = space.json<{ id: string }>().id;
  const upload = (url: string, fields: Record<string, string>, bytes: Buffer) => {
    const boundary = `review-${randomUUID()}`;
    const parts = Object.entries(fields).map(([key, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`);
    const payload = Buffer.concat([Buffer.from(`${parts.join("")}--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="review.docx"\r\nContent-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n`), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    return app.inject({ method: "POST", url, headers: { ...admin, "content-type": `multipart/form-data; boundary=${boundary}` }, payload });
  };
  const uploaded = await upload("/api/dms/documents", { spaceId, metadata: JSON.stringify({ title: "Historical source", type: "Diğer" }) }, templateDocx());
  assert.equal(uploaded.statusCode, 201, uploaded.body);
  const source = uploaded.json<{ id: string; versionId: string }>();
  t.after(async () => { await prisma.documentJob.updateMany({ where: { version: { document: { spaceId } }, status: "QUEUED" }, data: { status: "READY" } }); });

  await t.test("all historical projections and pinned templates require history permission", async () => {
    const grant = await prisma.documentAccessGrant.create({ data: { documentId: source.id, userId: viewer.id, permissions: ["document.view", "document.download"], clearance: 5 } });
    await prisma.documentPage.create({ data: { versionId: source.versionId, number: 1, text: "Previous private text", searchText: "previous private text", confidence: 100 } });
    const schema = await prisma.documentTypeSchema.findFirstOrThrow({ where: { definition: { name: "Diğer" } }, orderBy: { version: "desc" } });
    const saved = await post("/api/admin/dms/templates", { name: `History template ${suffix}`, sourceVersionId: source.versionId, typeSchemaId: schema.id, bindings: { firma: "company", numara: "number", konu: "title" } });
    assert.equal(saved.statusCode, 201, saved.body);
    const template = saved.json<{ id: string; version: { id: string } }>();
    const target = await post("/api/spaces", { name: `Review target ${suffix}`, quotaBytes: String(1024 ** 3), visibility: "PRIVATE" });
    assert.equal(target.statusCode, 201, target.body);
    const targetId = target.json<{ id: string }>().id;
    await prisma.spaceMember.create({ data: { spaceId: targetId, userId: viewer.id, permissions: 5 } });
    const body = { templateVersionId: template.version.id, requestId: randomUUID(), spaceId: targetId, metadata: { title: "Generated source", type: "Diğer" } };
    assert.equal((await post(`/api/dms/templates/${template.id}/preview`, body, reader)).statusCode, 200, "The current source does not require history permission");
    const replacement = await upload(`/api/dms/documents/${source.id}/versions`, { revision: "1" }, templateDocx('<w:p><w:r><w:t>Current public text</w:t></w:r></w:p>'));
    assert.equal(replacement.statusCode, 201, replacement.body);
    const current = replacement.json<{ versionId: string }>();
    const detail = await get(`/api/dms/documents/${source.id}`);
    assert.equal(detail.statusCode, 200, detail.body);
    assert.deepEqual(detail.json<{ versions: Array<{ id: string }> }>().versions.map((version) => version.id), [current.versionId]);
    for (const endpoint of ["file", "pages"]) {
      assert.equal((await get(`/api/dms/documents/${source.id}/${endpoint}`)).statusCode, 200);
      assert.equal((await get(`/api/dms/documents/${source.id}/${endpoint}?version=${source.versionId}`)).statusCode, 403);
    }
    const catalogue = await get("/api/dms/templates");
    assert.ok(!catalogue.json<Array<{ id: string }>>().some((item) => item.id === template.id));
    const exported = await get("/api/dms/export");
    assert.equal(exported.statusCode, 200, exported.body);
    assert.deepEqual(exported.json<{ versions: Array<{ id: string; documentId: string }> }>().versions.filter((version) => version.documentId === source.id).map((version) => version.id), [current.versionId]);
    for (const action of ["preview", "generate"]) assert.equal((await post(`/api/dms/templates/${template.id}/${action}`, body, reader)).statusCode, 403);
    await prisma.documentAccessGrant.update({ where: { id: grant.id }, data: { permissions: ["document.view", "document.download", "document.view_history"] } });
    for (const endpoint of ["file", "pages"]) assert.equal((await get(`/api/dms/documents/${source.id}/${endpoint}?version=${source.versionId}`)).statusCode, 200);
    assert.equal((await get(`/api/dms/documents/${source.id}`)).json<{ versions: unknown[] }>().versions.length, 2);
    assert.ok((await get("/api/dms/templates")).json<Array<{ id: string }>>().some((item) => item.id === template.id));
    assert.equal((await post(`/api/dms/templates/${template.id}/preview`, body, reader)).statusCode, 200);
    const prepared = await prepareDocumentManifest(viewer.id);
    try {
      await prisma.userPermissionOverride.create({ data: { userId: viewer.id, permission: "document.view_history", effect: "DENY", scope: "ORGANIZATION" } });
      await assert.rejects(prepared.validateVisibility(), (error: unknown) => error instanceof Error && "code" in error && error.code === "DOCUMENT_EXPORT_CHANGED");
    } finally { await prepared.dispose(); }
    assert.equal((await get(`/api/dms/documents/${source.id}/file?version=${source.versionId}`)).statusCode, 403, "DENY still wins over the document grant");
    const historyDeny = await prisma.userPermissionOverride.create({ data: { userId: owner.id, permission: "document.view_history", effect: "DENY", scope: "ORGANIZATION" } });
    try {
      const old = await prisma.documentVersion.findUniqueOrThrow({ where: { id: source.versionId } });
      await assert.rejects(assertArchiveManifest({ version: 1, entries: [{ documentId: source.id, versionId: old.id, path: old.storagePath, sha256: old.sha256, size: old.size.toString() }] }, spaceId, owner.id, config), (error: unknown) => error instanceof Error && "code" in error && error.code === "PERMISSION_DENIED");
    } finally { await prisma.userPermissionOverride.delete({ where: { id: historyDeny.id } }); }
  });

  await t.test("saved-view update and deletion commit only with their audit entry", async (subtest) => {
    const created = await post("/api/dms/views", { name: "Original view", filters: {} }, reader);
    assert.equal(created.statusCode, 201, created.body);
    const view = created.json<{ id: string }>();
    const trigger = `review_audit_${suffix}`;
    await prisma.$executeRawUnsafe(`CREATE FUNCTION "${trigger}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."objectId" = '${view.id}' AND NEW."action" IN ('DOCUMENT_VIEW_UPDATED','DOCUMENT_VIEW_DELETED') THEN RAISE EXCEPTION 'Synthetic view audit failure'; END IF; RETURN NEW; END; $$`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER "${trigger}" BEFORE INSERT ON "ActivityLog" FOR EACH ROW EXECUTE FUNCTION "${trigger}"()`);
    const cleanup = async () => {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trigger}" ON "ActivityLog"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${trigger}"()`);
    };
    subtest.after(cleanup);
    const renamed = await post(`/api/dms/views/${view.id}/update`, { name: "Changed", filters: {}, revision: 1 }, reader);
    assert.equal(renamed.statusCode, 500, renamed.body);
    assert.equal((await prisma.savedDocumentView.findUniqueOrThrow({ where: { id: view.id } })).name, "Original view");
    assert.equal((await post(`/api/dms/views/${view.id}/delete`, { revision: 1 }, reader)).statusCode, 500);
    assert.equal((await prisma.savedDocumentView.findUniqueOrThrow({ where: { id: view.id } })).revision, 1);
    await cleanup();
    assert.equal((await post(`/api/dms/views/${view.id}/update`, { name: "Changed", filters: {}, revision: 1 }, reader)).statusCode, 200);
    assert.equal((await post(`/api/dms/views/${view.id}/delete`, { revision: 2 }, reader)).statusCode, 200);
    const audit = await prisma.activityLog.findMany({ where: { userId: viewer.id, objectId: view.id }, select: { action: true } });
    assert.deepEqual(audit.map((row) => row.action).sort(), ["DOCUMENT_VIEW_CREATED", "DOCUMENT_VIEW_DELETED", "DOCUMENT_VIEW_UPDATED"]);
  });

  await t.test("a later revision cannot authorize a mutation based on an older access snapshot", async () => {
    const access = await loadDocumentAccess(source.id, owner.id, "assign");
    await prisma.document.update({ where: { id: source.id }, data: { revision: { increment: 1 } } });
    await assert.rejects(prisma.$transaction((tx) => lockTaskDocument(tx, access, access.document.revision + 1)), (error: unknown) => error instanceof Error && "code" in error && error.code === "DOCUMENT_CHANGED");
    const fresh = await loadDocumentAccess(source.id, owner.id, "assign");
    await prisma.$transaction((tx) => lockTaskDocument(tx, fresh, fresh.document.revision));
  });

  await t.test("generation holds no numbering transaction during provider I/O and retries retain one immutable reservation", async () => {
    const schema = await prisma.documentTypeSchema.findFirstOrThrow({ where: { definition: { name: "Diğer" } }, orderBy: { version: "desc" } });
    const saved = await post("/api/admin/dms/templates", { name: `Reservation template ${suffix}`, sourceVersionId: source.versionId, typeSchemaId: schema.id, bindings: { firma: "company", numara: "number", konu: "title" } });
    assert.equal(saved.statusCode, 201, saved.body);
    const template = saved.json<{ id: string; version: { id: string } }>();
    const storage = new DocumentStorage(new NextcloudClient(config)), scanner = new MalwareScanner(config);
    const documentId = randomUUID(), metadata = parseDocumentMetadata({ title: "Reservation generation", type: "Diğer", company: "Original snapshot" });
    const space = await prisma.sharedSpace.findUniqueOrThrow({ where: { id: spaceId } });
    const request = { auth: { userId: owner.id, role: "SYSTEM_ADMIN" }, ip: "127.0.0.1", id: randomUUID(), log: app.log } as unknown as FastifyRequest;
    const render = (values: typeof metadata) => validateDocumentFile("generated.docx", renderTemplate(templateDocx(), { firma: "company", numara: "number", konu: "title" }, values), config.DMS_MAX_DOCUMENT_BYTES);
    const fingerprint = storageCommitFingerprint({ templateVersionId: template.version.id, metadata });
    const input = { request, userId: owner.id, space, documentId, metadata, file: render(metadata), scanner, generation: { templateVersionId: template.version.id, fingerprint, render } };
    const assertClean = scanner.assertClean.bind(scanner);
    scanner.assertClean = async () => { throw new Error("Synthetic scanner outage before provider I/O"); };
    await assert.rejects(createDocument(storage, input), /Synthetic scanner outage/);
    assert.equal(await prisma.document.count({ where: { id: documentId } }), 0);
    const reservation = await prisma.documentGenerationRequest.findUniqueOrThrow({ where: { id: documentId } });
    const allocation = await prisma.documentCodeAllocation.findFirstOrThrow({ where: { documentId } });
    assert.ok(reservation.leaseExpiresAt <= new Date());
    assert.equal(await prisma.documentCodeAllocation.count({ where: { documentId } }), 1);
    await assert.rejects(createDocument(storage, { ...input, generation: { ...input.generation, fingerprint: "f".repeat(64) } }), /başka bir belge/);
    await assert.rejects(prisma.documentGenerationRequest.update({ where: { id: documentId }, data: { fingerprint: "e".repeat(64) } }), /immutable/);
    scanner.assertClean = assertClean;
    const put = storage.put.bind(storage);
    let unblock!: () => void, reached!: () => void;
    const paused = new Promise<void>((resolve) => { unblock = resolve; });
    const entered = new Promise<void>((resolve) => { reached = resolve; });
    storage.put = async (...args) => { reached(); await paused; return put(...args); };
    const generating = createDocument(storage, { ...input, metadata: { ...metadata, company: "Later provider value" } });
    try {
      await Promise.race([entered, generating.then(() => { throw new Error("Expected generation to pause at provider I/O"); })]);
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout='500ms'`;
        await tx.$queryRaw`SELECT "key" FROM "DocumentCodeCounter" WHERE "key"=${allocation.counterKey} FOR UPDATE NOWAIT`;
      });
      const ordinary = await upload("/api/dms/documents", { spaceId, metadata: JSON.stringify({ title: "Concurrent ordinary upload", type: "Diğer" }) }, templateDocx('<w:p><w:r><w:t>Concurrent normal document</w:t></w:r></w:p>'));
      assert.equal(ordinary.statusCode, 201, ordinary.body);
    } finally { unblock(); await generating.catch(() => undefined); }
    const result = await generating;
    const generated = await prisma.document.findUniqueOrThrow({ where: { id: result.id } });
    assert.equal(generated.number, allocation.number);
    assert.equal(generated.company, "Original snapshot", "Retry must render and persist the reserved metadata");
    assert.equal(await prisma.documentCodeAllocation.count({ where: { documentId } }), 1);
    assert.equal(await prisma.documentVersion.count({ where: { documentId } }), 1);
    assert.equal(await prisma.storageCommitReceipt.count({ where: { documentId } }), 1);
    const replay = await createDocument(storage, input);
    assert.equal(replay.replayed, true);
    assert.equal(replay.id, result.id);
  });
});
