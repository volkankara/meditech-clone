import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { hashPassword } from "../../server/lib/crypto.js";
import { prisma } from "../../server/lib/prisma.js";

test("complaint intake keeps the verified ERP identity, survives an offline retry and protects recorded history", async t => {
  const tenant = randomUUID(), company = randomUUID();
  let reads = 0, available = true, returnedId = company;
  const provider = createServer((req, res) => {
    reads++;
    res.setHeader("content-type", "application/json");
    if (!available || req.method !== "GET" || req.headers.authorization !== "Bearer fixture-read") {
      res.writeHead(503).end("{}"); return;
    }
    const data = req.url === "/api/iam/me" ? { tenantId: tenant, isActive: true } :
      req.url === "/api/sales/customers/" + company ? { id: returnedId, tenantId: tenant, companyName: "Örnek ERP müşterisi", email: "test@example.invalid" } : null;
    res.writeHead(data ? 200 : 404).end(JSON.stringify({ success: Boolean(data), data }));
  });
  await new Promise<void>(resolve => provider.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>(resolve => provider.close(() => resolve())));
  const address = provider.address();
  assert.ok(address && typeof address !== "string");
  const config = loadConfig({ ...process.env, NODE_ENV: "test", ERP_COMPANY_LOOKUP_ENABLED: "true", ERP_COMPANY_READ_TOKEN: "fixture-read",
    ERP_COMPANY_TENANT_ID: tenant, ERP_API_URL: "http://127.0.0.1:" + address.port + "/api" });
  const app = await buildApp(config);
  t.after(() => app.close());
  const password = randomUUID();
  const user = await prisma.user.create({ data: { username: "complaint.erp." + randomUUID().slice(0, 8), displayName: "ERP test sorumlusu",
    role: "SYSTEM_ADMIN", passwordHash: await hashPassword(password), mustChangePassword: false } });
  const space = await prisma.sharedSpace.create({ data: { ownerId: user.id, name: "Şikâyet ERP testi", quotaBytes: 1_000_000n, provisioningStatus: "ACTIVE" } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: user.username, password, remember: false } });
  assert.equal(login.statusCode, 200, login.body);
  const headers = { cookie: String(login.headers["set-cookie"]).split(";")[0], "x-csrf-token": login.json().csrfToken,
    origin: config.PUBLIC_APP_URL, host: new URL(config.PUBLIC_APP_URL).host };
  const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: "POST", url, payload, headers });
  const path = "/api/quality/complaints";
  const input = { id: randomUUID(), spaceId: space.id, erpCompany: { id: company, source: "CUSTOMER" }, company: "Elle gönderilen ad",
    referenceKind: "PROJECT", reference: "P-1", channel: "EMAIL", title: "Eksik belge", description: "Teslimde bir belge eksik.",
    receivedOn: "2020-01-01", responseDueOn: "2020-01-03", ownerId: user.id };
  returnedId = randomUUID();
  assert.equal((await post(path, input)).statusCode, 503);
  assert.equal(await prisma.customerComplaint.count({ where: { id: input.id } }), 0);
  returnedId = company;
  const created = await post(path, input);
  assert.equal(created.statusCode, 201, created.body);
  const stored = await prisma.customerComplaint.findUniqueOrThrow({ where: { id: input.id } });
  assert.equal(stored.company, "Örnek ERP müşterisi");
  assert.equal(stored.erpCompanyId, company);
  assert.equal(stored.erpTenantId, tenant);
  assert.equal(stored.erpSource, "CUSTOMER");
  const previousReads = reads;
  available = false;
  assert.equal((await post(path, input)).statusCode, 200);
  assert.equal(reads, previousReads);
  const detail = await app.inject({ url: path + "/" + input.id, headers });
  assert.equal(detail.statusCode, 200);
  assert.ok(!detail.body.includes("test@example.invalid"));
  const eventId = randomUUID();
  assert.equal((await post(path + "/" + input.id + "/events", { id: eventId, kind: "NOTE", note: "Saha teyidi alındı." })).statusCode, 201);
  const rejectsHistoryEdit = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.meta?.code === "23514";
  await assert.rejects(prisma.$executeRaw`UPDATE "ComplaintEvent" SET note = 'Değişti' WHERE id = ${eventId}::uuid`, rejectsHistoryEdit);
  await assert.rejects(prisma.$executeRaw`DELETE FROM "ComplaintEvent" WHERE id = ${eventId}::uuid`, rejectsHistoryEdit);
});
