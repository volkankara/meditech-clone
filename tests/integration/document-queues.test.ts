import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { hashPassword } from "../../server/lib/crypto.js";
import { prisma } from "../../server/lib/prisma.js";

test("queue APIs: FIFO envelopes, legacy arrays, literal search, visibility, cursor invalidation and safe summaries", async (t) => {
  const app = await buildApp(loadConfig({ ...process.env, NODE_ENV: "test" }));
  t.after(async () => { await app.close(); await prisma.$disconnect(); });
  const suffix = randomUUID(); const password = "QueueApi!2026Start"; const passwordHash = await hashPassword(password);
  const owner = await prisma.user.create({ data: { username: `queue.owner.${suffix}`, displayName: "Queue owner", passwordHash } });
  const viewer = await prisma.user.create({ data: { username: `queue.viewer.${suffix}`, displayName: "Queue viewer", passwordHash } });
  const space = await prisma.sharedSpace.create({ data: { name: "Queue fixture", kind: "INTAKE", ownerId: owner.id, quotaBytes: 1000n, provisioningStatus: "ACTIVE" } });
  await prisma.spaceMember.create({ data: { spaceId: space.id, userId: viewer.id, permissions: 1 } });
  for (let i = 0; i < 32; i++) {
    const document = await prisma.document.create({ data: { spaceId: space.id, createdById: owner.id, number: `Q-${i}`, title: i === 30 ? "İŞLEM 100%_literal" : `Queue ${i}`, type: "Diğer", confidentiality: i === 31 ? "TOP_SECRET" : "INTERNAL", createdAt: new Date("2026-01-01") } });
    const version = await prisma.documentVersion.create({ data: { documentId: document.id, sequence: 1, storagePath: "never-expose-this-path", filename: `${i}.txt`, mime: "text/plain", size: 1n, sha256: "0".repeat(64), metadata: {}, createdById: owner.id } });
    await prisma.document.update({ where: { id: document.id }, data: { currentVersionId: version.id } });
    await prisma.documentJob.create({ data: { versionId: version.id, createdAt: new Date("2026-01-01") } });
  }
  const login = async (username: string) => {
    const response = await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: username === owner.username ? "10.85.0.1" : "10.85.0.2", payload: { username, password, remember: false } });
    assert.equal(response.statusCode, 200, response.body);
    const raw = response.headers["set-cookie"]!; return { cookie: (Array.isArray(raw) ? raw[0] : raw).split(";", 1)[0] };
  };
  const ownerHeaders = await login(owner.username); const viewerHeaders = await login(viewer.username);
  type Envelope = { documents: Array<{ id: string; title: string }>; jobs: Array<{ id: string; documentId: string; canProcess: boolean }>; total: number; page: number; pages: number; nextCursor: string | null };
  const get = async (url: string, headers = viewerHeaders) => {
    const response = await app.inject({ method: "GET", url, headers });
    assert.equal(response.statusCode, 200, response.body); return response;
  };
  const intakeUrl = `/api/dms/intake/${space.id}`; const jobUrl = `/api/dms/jobs?space=${space.id}`;
  const inbox = (await get(`${intakeUrl}?paged=1`)).json<Envelope>();
  assert.equal(inbox.total, 31); assert.equal(inbox.documents.length, 30); assert.equal(inbox.pages, 2); assert.ok(inbox.nextCursor);
  const inboxNext = (await get(`${intakeUrl}?paged=1&page=2&after=${inbox.nextCursor}`)).json<Envelope>();
  assert.equal(inboxNext.documents.length, 1); assert.equal(inboxNext.nextCursor, null);
  assert.ok(!inbox.documents.some((row) => row.id === inboxNext.documents[0].id));
  assert.equal((await get(intakeUrl)).json<Envelope>().documents.length, 31);
  const jobsResponse = await get(`${jobUrl}&paged=1`); const jobs = jobsResponse.json<Envelope>();
  assert.equal(jobs.total, 31); assert.equal(jobs.jobs.length, 30); assert.ok(jobs.jobs.every((job) => !job.canProcess));
  assert.doesNotMatch(jobsResponse.body, /storagePath|never-expose-this-path|leaseToken|passwordHash/);
  assert.equal((await get(`${jobUrl}&paged=1&page=2&after=${jobs.nextCursor}`)).json<Envelope>().jobs.length, 1);
  assert.ok(Array.isArray((await get(jobUrl)).json()), "Legacy job clients still receive an array.");
  assert.equal((await get(`${jobUrl}&paged=1`, ownerHeaders)).json<Envelope>().total, 32);
  const needle = encodeURIComponent("işlem 100%_literal");
  assert.equal((await get(`${intakeUrl}?paged=1&q=${needle}`)).json<Envelope>().total, 1);
  assert.equal((await get(`${jobUrl}&paged=1&q=${needle}`)).json<Envelope>().total, 1);
  for (const url of [`${intakeUrl}?page=0`, `${intakeUrl}?space=${space.id}`, `${jobUrl}&paged=true`, `${jobUrl}&q=${"a".repeat(201)}`, `${jobUrl}&paged=1&after=${inbox.nextCursor}`, `${jobUrl}&after=${jobs.nextCursor}`, `${jobUrl}&paged=1&q=changed&after=${jobs.nextCursor}`]) {
    assert.equal((await app.inject({ method: "GET", url, headers: viewerHeaders })).statusCode, 400, url);
  }
  assert.equal((await app.inject({ method: "GET", url: `${jobUrl}&paged=1&after=${jobs.nextCursor}`, headers: ownerHeaders })).statusCode, 400, "A different principal cannot use the cursor.");
  await prisma.document.update({ where: { id: inbox.documents.at(-1)!.id }, data: { deletedAt: new Date() } });
  assert.equal((await app.inject({ method: "GET", url: `${intakeUrl}?paged=1&page=2&after=${inbox.nextCursor}`, headers: viewerHeaders })).statusCode, 404);
  assert.equal((await get(`${jobUrl}&paged=1`)).json<Envelope>().total, 30, "Counts refresh after deletion.");
  await prisma.spaceMember.delete({ where: { spaceId_userId: { spaceId: space.id, userId: viewer.id } } });
  assert.equal((await app.inject({ method: "GET", url: intakeUrl, headers: viewerHeaders })).statusCode, 404);
  assert.equal((await get(`${jobUrl}&paged=1`)).json<Envelope>().total, 0, "Membership revocation takes effect immediately.");
});
