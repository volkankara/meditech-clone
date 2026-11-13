import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { prisma } from "../../server/lib/prisma.js";
import { deliverDocumentNotificationsOnce, listNotifications } from "../../server/services/notifications.js";
import type { DocumentMetadata } from "../../server/dms/domain.js";
import type { CompanySnapshot } from "../../server/dms/company-snapshot.js";

test("second delivery: real ERP contracts, immutable snapshots, parallel tasks, authorized virtual folders and safe same-form extraction", async (t) => {
  const tenantId = randomUUID(), companyId = randomUUID(), suffix = randomUUID().slice(0, 8);
  let providerDown = false, providerTenant = tenantId, providerName = "ERP Ray Sistemleri", reads = 0;
  const provider = createServer((request, response) => {
    reads += 1;
    assert.equal(request.method, "GET"); assert.equal(request.headers.authorization, "Bearer fixture-read-only");
    response.setHeader("content-type", "application/json");
    if (providerDown) { response.statusCode = 503; response.end("{}"); return; }
    const url = new URL(request.url!, "http://localhost");
    const row = url.pathname.includes("/sales/") ? { id: companyId, tenantId, companyName: providerName, taxId: "1234567890", addresses: [{ addressLine1: "Müşteri adresi", city: "İzmir" }] }
      : url.pathname.includes("/purchasing/") ? { id: companyId, companyName: providerName, taxId: "1234567890", addressLine1: "Tedarikçi adresi", city: "Bursa" }
      : { id: companyId, tenantId, name: providerName, taxNumber: "1234567890", taxOffice: "Ankara", address: "İstasyon Caddesi", phone: "0312", email: "firma@example.test" };
    const data = url.pathname.endsWith("/iam/me") ? { tenantId: providerTenant, isActive: true } : url.pathname.endsWith(`/${companyId}`) ? row : url.pathname.includes("/sales/") ? [row] : { data: [row], total: 1 };
    response.end(JSON.stringify({ success: true, data }));
  });
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
  const address = provider.address(); assert.ok(address && typeof address !== "string");
  const config = loadConfig({ ...process.env, NODE_ENV: "test", DMS_SERVER_PROCESSING_ENABLED: "true", ERP_COMPANY_LOOKUP_ENABLED: "true", ERP_API_URL: `http://127.0.0.1:${address.port}/api`, ERP_COMPANY_READ_TOKEN: "fixture-read-only", ERP_COMPANY_TENANT_ID: tenantId });
  const app = await buildApp(config);
  t.after(async () => { await app.close(); await new Promise<void>((resolve, reject) => provider.close((error) => error ? reject(error) : resolve())); });
  const login = async (username: string) => {
    const response = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password: process.env.SYSTEM_ADMIN_TEST_PASSWORD, remember: false } });
    assert.equal(response.statusCode, 200, response.body);
    return { cookie: String(response.headers["set-cookie"]).split(";")[0], "x-csrf-token": response.json<{ csrfToken: string }>().csrfToken, origin: "http://localhost:3002", host: "localhost:3002" };
  };
  const admin = await login(process.env.SYSTEM_ADMIN_TEST_USERNAME ?? "admin");
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME ?? "admin" } });
  const users = await Promise.all(["a", "b", "outside"].map((name) => prisma.user.create({ data: { username: `delivery.${suffix}.${name}`, displayName: `Delivery ${suffix} ${name}`, passwordHash: owner.passwordHash } })));
  const sessions = await Promise.all(users.map((user) => login(user.username)));
  const createdSpace = await app.inject({ method: "POST", url: "/api/spaces", headers: admin, payload: { name: `Second delivery ${suffix}`, visibility: "PRIVATE", quotaBytes: String(1024 ** 3) } });
  assert.equal(createdSpace.statusCode, 201, createdSpace.body); const spaceId = createdSpace.json<{ id: string }>().id;
  t.after(async () => { await prisma.documentJob.updateMany({ where: { version: { document: { spaceId } }, status: "QUEUED" }, data: { status: "READY" } }); });
  await prisma.spaceMember.createMany({ data: users.slice(0, 2).map((user) => ({ spaceId, userId: user.id, permissions: 1 | 2, role: "VIEWER" as const })) });
  const multipart = (fields: Record<string, string>, content: string | Buffer, filename = "delivery.txt") => {
    const boundary = `delivery-${randomUUID()}`;
    const parts = Object.entries(fields).map(([key, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`);
    return { payload: Buffer.concat([Buffer.from(`${parts.join("")}--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`), Buffer.from(content), Buffer.from(`\r\n--${boundary}--\r\n`)]), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
  };
  const upload = async (metadata: unknown, content = `Delivery fixture ${randomUUID()}`) => { const body = multipart({ spaceId, metadata: JSON.stringify(metadata) }, content); return app.inject({ method: "POST", url: "/api/dms/documents", headers: { ...admin, ...body.headers }, payload: body.payload }); };
  let documentId = "", snapshot: CompanySnapshot;
  const detail = async () => (await app.inject({ method: "GET", url: `/api/dms/documents/${documentId}`, headers: admin })).json<{ document: DocumentMetadata & { revision: number; currentVersionId: string; assigneeId: string | null } }>().document;
  const post = (url: string, payload: unknown, headers = admin) => app.inject({ method: "POST", url, headers: { ...headers, "content-type": "application/json" }, payload: JSON.stringify(payload) });

  await t.test("all three ERP contracts; provider tenant and identity checks; server-trusted snapshots survive provider edits/outages", async () => {
    for (const source of ["COMPANY", "CUSTOMER", "SUPPLIER"]) {
      const result = await app.inject({ method: "GET", url: `/api/dms/erp/companies?source=${source}&q=Ray`, headers: admin });
      assert.equal(result.statusCode, 200, result.body); assert.equal(result.json<{ companies: CompanySnapshot[] }>().companies[0].name, providerName); assert.ok(!result.body.includes("fixture-read-only"));
      if (source === "COMPANY") snapshot = result.json<{ companies: CompanySnapshot[] }>().companies[0];
      if (source === "CUSTOMER") assert.equal(result.json<{ companies: CompanySnapshot[] }>().companies[0].address, "Müşteri adresi, İzmir");
      if (source === "SUPPLIER") assert.equal(result.json<{ companies: CompanySnapshot[] }>().companies[0].address, "Tedarikçi adresi, Bursa");
    }
    const denied = await app.inject({ method: "GET", url: "/api/dms/erp/companies?source=COMPANY&q=Ray", headers: sessions[0] }); assert.equal(denied.statusCode, 403);
    providerTenant = randomUUID(); assert.equal((await app.inject({ method: "GET", url: "/api/dms/erp/companies?source=COMPANY&q=Ray", headers: admin })).statusCode, 503); providerTenant = tenantId;
    const saved = await upload({ title: `ERP belge ${suffix}`, type: "Diğer", company: "Forged client name", companySnapshot: { ...snapshot, taxNumber: "FORGED" }, documentDate: "2026-02-13" });
    assert.equal(saved.statusCode, 201, saved.body); documentId = saved.json<{ id: string }>().id;
    let current = await detail(); assert.equal(current.company, providerName); assert.equal(current.companySnapshot?.taxNumber, "1234567890");
    const first = await prisma.documentVersion.findUniqueOrThrow({ where: { id: current.currentVersionId } });
    providerName = "ERP Changed Name"; providerDown = true; const readsBefore = reads;
    const updated = await post(`/api/dms/documents/${documentId}/metadata`, { revision: current.revision, metadata: { ...current, title: "Manuel güncel başlık" } });
    assert.equal(updated.statusCode, 201, updated.body); current = await detail(); assert.equal(current.company, "ERP Ray Sistemleri"); assert.equal(reads, readsBefore);
    assert.equal((first.metadata as Record<string, unknown>).company, "ERP Ray Sistemleri");
    assert.deepEqual((await prisma.documentVersion.findUniqueOrThrow({ where: { id: first.id } })).metadata, first.metadata);
    providerDown = false;
  });

  await t.test("personal/shared virtual folders are live, revision-aware and never grant document or space access", async () => {
    const filters = { space: spaceId, dateFrom: "2026-02-01", dateTo: "2026-02-28", company: "ERP Ray" };
    const personal = await post("/api/dms/views", { name: `Kişisel/${suffix}`, filters }); assert.equal(personal.statusCode, 201, personal.body);
    const ownId = personal.json<{ id: string }>().id;
    assert.equal((await app.inject({ method: "GET", url: `/api/dms/views/${ownId}/documents`, headers: sessions[0] })).statusCode, 404);
    const created = await post("/api/dms/views", { name: `Teknik Ofis/2026/Şubat ${suffix}`, spaceId, filters }); assert.equal(created.statusCode, 201, created.body);
    const view = created.json<{ id: string }>();
    const list = () => app.inject({ method: "GET", url: `/api/dms/views/${view.id}/documents`, headers: sessions[0] });
    assert.equal((await list()).json<{ total: number }>().total, 1);
    const next = await upload({ title: "Yeni eşleşen belge", type: "Diğer", company: "ERP Ray", documentDate: "2026-02-21" }); assert.equal(next.statusCode, 201, next.body);
    assert.equal((await list()).json<{ total: number }>().total, 2, "New documents enter a saved view without moving files");
    const sharedByViewer = await post("/api/dms/views", { name: "Denied", spaceId, filters }, sessions[0]); assert.equal(sharedByViewer.statusCode, 403);
    const outside = await app.inject({ method: "GET", url: "/api/dms/views", headers: sessions[2] }); assert.ok(!outside.body.includes(view.id)); assert.ok(!outside.body.includes(ownId));
    await prisma.spaceMember.deleteMany({ where: { spaceId, userId: users[0].id } }); assert.equal((await list()).statusCode, 403);
    await prisma.spaceMember.create({ data: { spaceId, userId: users[0].id, permissions: 3 } });
    const changed = await post(`/api/dms/views/${view.id}/update`, { name: "Yeni ad", revision: 1, filters }); assert.equal(changed.statusCode, 200, changed.body);
    assert.equal((await post(`/api/dms/views/${view.id}/delete`, { revision: 1 })).statusCode, 409);
    assert.equal((await post(`/api/dms/views/${view.id}/delete`, { revision: 2 })).statusCode, 200);
    assert.equal((await post("/api/dms/views", { name: "Bad range", filters: { dateFrom: "2026-12-01", dateTo: "2026-01-01" } })).statusCode, 400);
  });

  await t.test("group expansion deduplicates recipients; ALL/ANY completion, notifications, workflow gates and stale-version cancellation", async () => {
    const unit = await prisma.organizationUnit.create({ data: { name: `Task group ${suffix}` } });
    const role = await prisma.accessRole.create({ data: { key: `TASK_${suffix.toUpperCase()}`, name: `Task group role ${suffix}` } });
    await prisma.userRoleAssignment.createMany({ data: users.slice(0, 2).map((user) => ({ userId: user.id, unitId: unit.id, roleId: role.id })) });
    let current = await detail();
    const createBatch = async (policy: "ALL" | "ANY") => {
      current = await detail(); const result = await post(`/api/dms/documents/${documentId}/tasks`, { revision: current.revision, userIds: [users[0].id], unitIds: [unit.id], policy, note: "İnceleyin" }); assert.equal(result.statusCode, 201, result.body); return result.json<{ id: string }>().id;
    };
    const batchId = await createBatch("ALL"); current = await detail(); assert.equal(current.assigneeId, null);
    assert.equal(await prisma.documentTask.count({ where: { batchId } }), 2);
    assert.equal((await post(`/api/dms/documents/${documentId}/submit`, { revision: current.revision })).statusCode, 409);
    const queue = await app.inject({ method: "GET", url: "/api/dms/documents?queue=mine", headers: sessions[1] }); assert.ok(queue.json<{ documents: Array<{ id: string }> }>().documents.some((row) => row.id === documentId));
    const events = await prisma.dmsOutbox.findMany({ where: { uniqueKey: { startsWith: `notification:task:${batchId}:` } } }); assert.equal(events.length, 2);
    for (const event of events) await deliverDocumentNotificationsOnce(event.id, 5);
    assert.ok((await listNotifications(users[0].id)).notifications.some((notification) => notification.kind === "TASK_ASSIGNED"));
    assert.equal((await post(`/api/dms/documents/${documentId}/tasks/${batchId}/complete`, { revision: current.revision }, sessions[2])).statusCode, 404);
    const first = await post(`/api/dms/documents/${documentId}/tasks/${batchId}/complete`, { revision: current.revision, response: "İlk inceleme tamam" }, sessions[0]); assert.equal(first.statusCode, 200, first.body);
    current = await detail(); assert.equal((await post(`/api/dms/documents/${documentId}/submit`, { revision: current.revision })).statusCode, 409);
    const second = await post(`/api/dms/documents/${documentId}/tasks/${batchId}/complete`, { revision: current.revision }, sessions[1]); assert.equal(second.statusCode, 200, second.body);
    assert.equal((await prisma.documentTaskBatch.findUniqueOrThrow({ where: { id: batchId } })).status, "COMPLETED");
    const any = await createBatch("ANY"); current = await detail();
    assert.equal((await post(`/api/dms/documents/${documentId}/tasks/${any}/complete`, { revision: current.revision }, sessions[0])).statusCode, 200);
    assert.equal(await prisma.documentTask.count({ where: { batchId: any, status: "SKIPPED" } }), 1);
    const stale = await createBatch("ALL"); current = await detail();
    const changed = await post(`/api/dms/documents/${documentId}/metadata`, { revision: current.revision, metadata: { ...current, notes: "Yeni sürüm" } }); assert.equal(changed.statusCode, 201, changed.body);
    assert.equal((await prisma.documentTaskBatch.findUniqueOrThrow({ where: { id: stale } })).status, "CANCELLED");
    current = await detail();
    const submitted = await post(`/api/dms/documents/${documentId}/submit`, { revision: current.revision }); assert.equal(submitted.statusCode, 200, submitted.body);
    current = await detail(); const approved = await post(`/api/dms/documents/${documentId}/decision`, { revision: current.revision, action: "approve" }); assert.equal(approved.statusCode, 200, approved.body);
  });

  await t.test("same-form extraction scans first, creates no record/number and rejects malware and unauthorized inspection", async () => {
    const content = "FATURA\nFatura No: FTR2026000123\nFatura Tarihi: 12.03.2026\nSatıcı: Örnek Ray Sistemleri San. ve Tic. A.Ş.";
    const before = await prisma.document.count(), codesBefore = await prisma.documentCodeAllocation.count();
    const body = multipart({ spaceId }, content);
    const response = await app.inject({ method: "POST", url: "/api/dms/inspect-file", headers: { ...admin, ...body.headers }, payload: body.payload });
    assert.equal(response.statusCode, 200, response.body); const fields = response.json<{ fields: Partial<DocumentMetadata> }>().fields;
    assert.equal(fields.type, "Fatura"); assert.equal(fields.externalNumber, "FTR2026000123"); assert.equal(fields.documentDate, "2026-03-12"); assert.equal(await prisma.document.count(), before); assert.equal(await prisma.documentCodeAllocation.count(), codesBefore);
    const imageBody = multipart({ spaceId }, await readFile("tests/fixtures/sertifika.png"), "sertifika.png");
    const image = await app.inject({ method: "POST", url: "/api/dms/inspect-file", headers: { ...admin, ...imageBody.headers }, payload: imageBody.payload });
    assert.equal(image.statusCode, 200, image.body); assert.equal(image.json<{ fields: Partial<DocumentMetadata> }>().fields.type, "Kalite sertifikası");
    const denied = await app.inject({ method: "POST", url: "/api/dms/inspect-file", headers: { ...sessions[0], ...body.headers }, payload: body.payload }); assert.equal(denied.statusCode, 403);
    const infected = multipart({ spaceId }, "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*");
    const rejected = await app.inject({ method: "POST", url: "/api/dms/inspect-file", headers: { ...admin, ...infected.headers }, payload: infected.payload }); assert.equal(rejected.statusCode, 422, rejected.body); assert.match(rejected.body, /DOCUMENT_MALWARE_DETECTED/);
    const legacy = await post("/api/dms/suggestions", { filename: "unscanned.txt", pages: [{ text: content }] }); assert.equal(legacy.statusCode, 409);
  });
});
