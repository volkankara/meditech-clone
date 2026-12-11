import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { canSee, evaluate, type Grant } from "../../server/access/policy.js";
import { documentAccessFrom, documentActionSql, documentVisibilitySql } from "../../server/access/sql.js";
import { documentActionKeys, documentStatuses, permissionKeys } from "../../server/access/catalog.js";
import { loadSubject, unitPath, type SubjectDetails } from "../../server/access/subject.js";
import { documentContext, loadDocumentAccess } from "../../server/access/guard.js";
import { listDocumentRelations, relationCandidates } from "../../server/services/document-relations.js";
import { documentSearchPredicate, documentStats, listDocuments } from "../../server/services/document-search.js";
import { normalizeSearchText } from "../../server/dms/domain.js";
import { prisma } from "../../server/lib/prisma.js";
import { listIntakeDocuments, pendingJobs } from "../../server/services/document-queues.js";
import { fork } from "node:child_process";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { hashPassword } from "../../server/lib/crypto.js";
import { request as httpRequest } from "node:http";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";

test("SQL visibility matches the central policy across scopes, legacy bits, clearance, DENY and document grants", async (t) => {
  t.after(() => prisma.$disconnect());
  const suffix = randomUUID();
  const viewer = await prisma.user.create({ data: { username: `sql.${suffix}`, displayName: "SQL viewer", passwordHash: "not-a-login", role: "SYSTEM_ADMIN" } });
  const owner = await prisma.user.create({ data: { username: `owner.${suffix}`, displayName: "SQL owner", passwordHash: "not-a-login" } });
  const parent = await prisma.organizationUnit.create({ data: { name: `parent.${suffix}` } });
  const child = await prisma.organizationUnit.create({ data: { name: `child.${suffix}`, parentId: parent.id } });
  const units: SubjectDetails["units"] = new Map([parent, child].map((u) => [u.id, u]));
  const spaces = [];
  for (const [index, bits] of [0, 1, 3, 8, 9, 64, 65, 127].entries()) {
    const space = await prisma.sharedSpace.create({ data: { name: `SQL ${index}`, ownerId: owner.id, quotaBytes: 1000n, provisioningStatus: "ACTIVE", unitId: index % 2 ? child.id : parent.id, visibility: index === 2 ? "COMPANY_PUBLIC" : "PRIVATE", closedAt: index === 1 ? new Date() : null } });
    await prisma.spaceMember.create({ data: { spaceId: space.id, userId: viewer.id, permissions: bits } });
    spaces.push({ ...space, bits });
  }
  spaces.push({ ...await prisma.sharedSpace.create({ data: { name: "SQL own", ownerId: viewer.id, quotaBytes: 1000n, provisioningStatus: "ACTIVE" } }), bits: 0 });
  const rows = [];
  for (const space of spaces) {
    for (const [i, confidentiality] of (["PUBLIC", "INTERNAL", "RESTRICTED", "CONFIDENTIAL", "TOP_SECRET"] as const).entries()) {
      for (const relation of ["other", "own", "assigned"]) {
        const row = await prisma.document.create({ data: { spaceId: space.id, number: `${i}-${relation}`, title: "SQL matrix", type: "Diğer", confidentiality, createdById: relation === "own" ? viewer.id : owner.id, assigneeId: relation === "assigned" ? viewer.id : null } });
        rows.push({ ...row, space, memberPermissions: space.bits });
      }
    }
  }
  const now = new Date();
  await prisma.documentAccessGrant.createMany({ data: [
    { documentId: rows[0].id, userId: viewer.id, grantedById: owner.id, permissions: [], clearance: 5 },
    { documentId: rows[12].id, userId: viewer.id, grantedById: owner.id, permissions: [], clearance: 5 },
    { documentId: rows[9].id, userId: viewer.id, grantedById: owner.id, permissions: [], clearance: 4, expiresAt: new Date(now.getTime() + 600_000) },
    { documentId: rows[3].id, userId: viewer.id, grantedById: owner.id, permissions: [], clearance: 5, expiresAt: new Date(now.getTime() - 1) },
    { documentId: rows[6].id, userId: viewer.id, grantedById: owner.id, permissions: [], clearance: 5, revokedAt: now },
  ] });
  // Use the real central assembler, including grant expiry and legacy mapping, as the oracle.
  const assembled = new Map<string, SubjectDetails>();
  for (const row of rows) assembled.set(row.id, await loadSubject(viewer.id, { now, documentId: row.id, spaces: [{ ...row.space, memberPermissions: row.memberPermissions }] }));
  assert.ok(assembled.get(rows[9].id)!.grants.some((grant) => grant.source === "grant" && grant.permission === "document.view"));
  const base: SubjectDetails = { userId: viewer.id, isSystemAdmin: true, grants: [], denials: [], roles: [], unitIds: [], organizationWide: false, units };
  const variants: SubjectDetails[] = [base];
  for (const scope of ["OWN", "ASSIGNED", "TEAM", "UNIT", "UNITS", "ORGANIZATION", "SPACE", "DOCUMENT"] as const) {
    for (const clearance of [1, 2, 3, 4, 5]) {
      const grant: Grant = { permission: "document.view", scope, clearance, unitIds: [parent.id], spaceId: spaces[0].id, documentId: rows[12].id, source: "role" };
      variants.push({ ...base, grants: [grant] }, { ...base, grants: [grant, { ...grant, permission: "document.view_confidential" }] });
    }
  }
  for (const scope of ["TEAM", "UNIT", "UNITS", "ORGANIZATION", "OWN", "ASSIGNED"] as const) {
    for (const unitIds of [null, [], [parent.id]]) {
      const grant: Grant = { permission: "document.view", scope, clearance: 5, unitIds, source: "override" };
      variants.push({ ...base, grants: [grant, { ...grant, permission: "document.view_confidential" }], denials: [{ permission: "document.view", scope, unitIds }] });
      variants.push({ ...base, grants: [grant, { ...grant, permission: "document.view_confidential" }], denials: [{ permission: "document.view_confidential", scope, unitIds }] });
    }
  }
  for (const subject of variants) {
    const expected = rows.filter((row) => {
      const full = { ...subject, grants: [...subject.grants, ...assembled.get(row.id)!.grants] };
      return canSee(full, documentContext(row, row.space, units)).allowed;
    }).map((row) => row.id).sort();
    const actual: Array<{ id: string }> = await prisma.$queryRaw(Prisma.sql`SELECT d."id" FROM ${documentAccessFrom(viewer.id)} WHERE ${documentVisibilitySql(subject, now)} AND d."spaceId" IN (${Prisma.join(spaces.map((s) => Prisma.sql`${s.id}::uuid`))})`);
    assert.deepEqual(actual.map((row) => row.id).sort(), expected, JSON.stringify({ grants: subject.grants, denials: subject.denials }));
  }
  assert.deepEqual(unitPath(units, child.id), [child.id, parent.id]);
  // Every action/state rule uses evaluate as oracle, including governed APPROVED vs relation management.
  const actionRows = [];
  for (const space of [spaces[0], spaces[1], spaces.at(-1)!]) {
    for (const status of documentStatuses) for (const hold of [false, true]) {
      const row = await prisma.document.create({ data: { spaceId: space.id, number: `action-${status}-${hold}`, title: "Action matrix", type: "Diğer", createdById: owner.id, status, hold } });
      actionRows.push({ ...row, space, memberPermissions: space.bits });
    }
  }
  const actionAssembled = new Map<string, SubjectDetails>();
  for (const row of actionRows) actionAssembled.set(row.id, await loadSubject(viewer.id, { now, documentId: row.id, spaces: [{ ...row.space, memberPermissions: row.memberPermissions }] }));
  const allGrants: Grant[] = permissionKeys.map((permission) => ({ permission, scope: "ORGANIZATION", clearance: 5, unitIds: null, source: "role" }));
  for (const subject of [base, { ...base, grants: allGrants }, { ...base, grants: allGrants, denials: [{ permission: "document.edit" as const, scope: "ORGANIZATION" as const, unitIds: null }] }]) {
    for (const action of documentActionKeys) {
      const expected = actionRows.filter((row) => evaluate({ ...subject, grants: [...subject.grants, ...actionAssembled.get(row.id)!.grants] }, documentContext(row, row.space, units), action).allowed).map((row) => row.id).sort();
      const actual: Array<{ id: string }> = await prisma.$queryRaw(Prisma.sql`SELECT d."id" FROM ${documentAccessFrom(viewer.id)} WHERE ${documentActionSql(subject, action, now)} AND d."id" IN (${Prisma.join(actionRows.map((row) => Prisma.sql`${row.id}::uuid`))})`);
      assert.deepEqual(actual.map((row) => row.id).sort(), expected, `SQL action mismatch: ${action}`);
    }
  }
  await prisma.document.update({ where: { id: rows[0].id }, data: { deletedAt: now } });
  const deleted = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT d."id" FROM ${documentAccessFrom(viewer.id)} WHERE ${documentVisibilitySql(base, now)} AND d."id" = ${rows[0].id}::uuid`);
  assert.deepEqual(deleted, [], "Soft-deleted documents remain hidden despite active direct grants.");
  await prisma.sharedSpace.update({ where: { id: spaces.at(-1)!.id }, data: { deletedAt: now } });
  const empty = await listDocuments(viewer.id, { page: 9999, space: spaces.at(-1)!.id }, { NODE_ENV: "test" });
  assert.deepEqual({ total: empty.total, page: empty.page, pages: empty.pages, documents: empty.documents, nextCursor: empty.nextCursor },
    { total: 0, page: 1, pages: 1, documents: [], nextCursor: null }, "Deleted spaces remain hidden and empty legacy pages clamp to one.");
  await prisma.sharedSpace.update({ where: { id: spaces.at(-1)!.id }, data: { deletedAt: null } });
  await prisma.sharedSpace.updateMany({ where: { id: { in: spaces.map((s) => s.id) } }, data: { provisioningStatus: "PROVISIONING" } });
  assert.equal((await listDocuments(viewer.id, { page: 1, space: spaces.at(-1)!.id }, { NODE_ENV: "test" })).total, 0, "Provisioning spaces must not leak even to their owner.");
});

// Includes fixture setup, an isolated export and two HTTP export preparations.
// Keep the per-search, per-export, memory and shutdown budgets below unchanged;
// the aggregate timeout must accommodate those operations on a shared host.
test("100k documents: exact authorized counts, indexed literal search, current trusted content and cursor isolation", { timeout: 300_000 }, async (t) => {
  t.after(() => prisma.$disconnect());
  const suffix = randomUUID();
  const owner = await prisma.user.create({ data: { username: `scale.${suffix}`, displayName: "İşlem Ölçek Sahibi", passwordHash: await hashPassword("ExportScale!2026Start") } });
  const other = await prisma.user.create({ data: { username: `hidden.${suffix}`, displayName: "Hidden", passwordHash: "not-a-login" } });
  const visible = await prisma.sharedSpace.create({ data: { name: "Scale visible", department: "Satın Alma", ownerId: owner.id, quotaBytes: 1_000_000n, provisioningStatus: "ACTIVE" } });
  const hidden = await prisma.sharedSpace.create({ data: { name: "Scale hidden", ownerId: other.id, quotaBytes: 1_000_000n, provisioningStatus: "ACTIVE" } });
  const corpus = ["İSTANBUL IŞIK ÇĞÖŞÜ", "Café naïve", "ＡＢＣ１２３", "résumé", "100%_literal", "Άλφα"];
  for (const value of corpus) {
    const [row] = await prisma.$queryRaw<Array<{ text: string }>>(Prisma.sql`SELECT dms_normalize_search(${value}) AS text`);
    assert.equal(row.text, normalizeSearchText(value));
  }
  await prisma.$executeRaw(Prisma.sql`INSERT INTO "Document" ("id", "spaceId", "number", "title", "type", "createdById", "updatedAt", "documentDate", "expiry", "project", "company", "tags")
    SELECT gen_random_uuid(), CASE WHEN n <= 50000 THEN ${visible.id}::uuid ELSE ${hidden.id}::uuid END, 'S-' || n,
      CASE WHEN n = 1 OR n > 50000 THEN 'İSTANBUL 100%_literal' ELSE 'Scale document ' || n END, 'Diğer',
      CASE WHEN n <= 50000 THEN ${owner.id}::uuid ELSE ${other.id}::uuid END,
      timestamp '2026-01-01' + n * interval '1 second', '2026-01-01', '2026-12-01', 'Proje Ölçek', 'BURAY', 'rapor'
    FROM generate_series(1, 100000) n`);
  await prisma.$executeRaw(Prisma.sql`INSERT INTO "DocumentVersion" ("id", "documentId", "sequence", "storagePath", "filename", "mime", "size", "sha256", "metadata", "createdById", "processing", "malwareScan", "scanEngine", "pageCount")
    SELECT gen_random_uuid(), "id", 1, 'fixture-only', 'fixture.txt', 'text/plain', 10, repeat('0', 64), '{}', "createdById", 'READY', 'CLEAN', 'clamav-clamd', 1 FROM "Document" WHERE "spaceId" = ${visible.id}::uuid AND substring("number" FROM 3)::int <= 4001`);
  await prisma.$executeRaw(Prisma.sql`UPDATE "Document" d SET "currentVersionId" = v."id" FROM "DocumentVersion" v WHERE v."documentId" = d."id" AND d."spaceId" = ${visible.id}::uuid`);
  await prisma.$executeRaw(Prisma.sql`INSERT INTO "DocumentPage" ("id", "versionId", "number", "text", "searchText") SELECT gen_random_uuid(), v."id", 1, 'Özel içerik ölçek kanıtı', dms_normalize_search('Özel içerik ölçek kanıtı') FROM "DocumentVersion" v JOIN "Document" d ON d."id" = v."documentId" WHERE d."spaceId" = ${visible.id}::uuid`);
  const unsafe = await prisma.document.findUniqueOrThrow({ where: { spaceId_number: { spaceId: visible.id, number: "S-4001" } } });
  await prisma.documentVersion.update({ where: { id: unsafe.currentVersionId! }, data: { malwareScan: "QUARANTINED" } });
  await prisma.$executeRaw`ANALYZE "Document"`;
  await prisma.$executeRaw`ANALYZE "DocumentPage"`;
  const start = performance.now();
  const needle = await listDocuments(owner.id, { page: 1, q: "İSTANBUL 100%_literal" }, { NODE_ENV: "production" });
  assert.equal(needle.total, 1, "Literal % and _; match older than previous 2000-row cap; no hidden matches.");
  assert.equal(needle.documents[0].number, "S-1");
  const metadataMs = performance.now() - start;
  const contentStart = performance.now();
  const content = await listDocuments(owner.id, { page: 1, q: "özel içerik ölçek kanıtı" }, { NODE_ENV: "production" });
  const contentMs = performance.now() - contentStart;
  assert.equal(content.total, 4000, "No 3000-content-hit ceiling or quarantined page exposure.");
  assert.equal(content.documents.length, 30);
  assert.ok(content.documents.every((row) => row.excerpt === "Özel içerik ölçek kanıtı"));
  const first = await listDocuments(owner.id, { page: 1, space: visible.id }, { NODE_ENV: "test" });
  assert.equal(first.total, 50000);
  assert.ok(first.nextCursor);
  const next = await listDocuments(owner.id, { page: 2, space: visible.id, after: first.nextCursor }, { NODE_ENV: "test" });
  assert.equal(next.documents.length, 30);
  assert.ok(next.documents.every((row) => !first.documents.some((previous) => previous.id === row.id)));
  const lastPage = await listDocuments(owner.id, { page: 9999, space: visible.id }, { NODE_ENV: "test" });
  assert.equal(lastPage.page, Math.ceil(50000 / 30)); assert.equal(lastPage.documents.length, 20); assert.equal(lastPage.nextCursor, null);
  await assert.rejects(listDocuments(other.id, { page: 2, space: visible.id, after: first.nextCursor }, { NODE_ENV: "test" }), /Sayfa|cursor/i);
  await assert.rejects(listDocuments(owner.id, { page: 2, space: visible.id, q: "different", after: first.nextCursor }, { NODE_ENV: "test" }), /Sayfa|cursor/i);
  const anchor = first.documents.at(-1)!;
  await prisma.document.update({ where: { id: anchor.id }, data: { title: "Changed anchor" } });
  await assert.rejects(listDocuments(owner.id, { page: 2, space: visible.id, after: first.nextCursor }, { NODE_ENV: "test" }), /belge değişti/);
  const stats = await documentStats(owner.id);
  assert.equal(stats.total, 50000);
  assert.equal(stats.pages, 4001);
  assert.equal(stats.bytes, "40010");
  const filtered = await listDocuments(owner.id, { page: 1, owner: "işlem ölçek", department: "satın alma", project: "ölçek", company: "buray", tags: "rapor", dateFrom: "2026-01-01", dateTo: "2026-01-01", expiryFrom: "2026-12-01", expiryTo: "2026-12-01" }, { NODE_ENV: "test" });
  assert.equal(filtered.total, 50000);
  const definition = await prisma.documentTypeDefinition.create({ data: { name: `Scale ${suffix}` } });
  const values = { text: "İstanbul", long: "Detaylı rapor", number: 0, date: "2026-01-01", boolean: false, select: "A", multi: ["A", "B"] };
  const fields = ["TEXT", "LONG_TEXT", "NUMBER", "DATE", "BOOLEAN", "SELECT", "MULTI_SELECT"].map((kind, i) => ({ key: Object.keys(values)[i], label: kind, kind, required: true, options: kind.includes("SELECT") ? ["A", "B"] : [] }));
  const schema = await prisma.documentTypeSchema.create({ data: { typeId: definition.id, version: 1, fields } });
  await prisma.document.update({ where: { spaceId_number: { spaceId: visible.id, number: "S-1" } }, data: { type: definition.name, typeSchemaId: schema.id, dynamicMetadata: values } });
  const dynamic = await listDocuments(owner.id, { page: 1, type: definition.name, typeSchema: schema.id, metadata: values }, { NODE_ENV: "test" });
  assert.equal(dynamic.total, 1, "All seven typed fields, including zero and false, match the pinned schema.");
  assert.equal((await listDocuments(owner.id, { page: 1, typeSchema: schema.id, metadata: { boolean: true } }, { NODE_ENV: "test" })).total, 0);
  assert.equal((await listDocuments(other.id, { page: 1, typeSchema: schema.id, metadata: values }, { NODE_ENV: "test" })).total, 0, "Typed values cannot bypass authorization.");
  await assert.rejects(listDocuments(owner.id, { page: 1, typeSchema: schema.id, metadata: { number: "0" } }, { NODE_ENV: "test" }), /Dinamik belge/);
  await assert.rejects(listDocuments(owner.id, { page: 1, typeSchema: schema.id, type: "Diğer" }, { NODE_ENV: "test" }), /eşleşmiyor/);
  await prisma.documentTypeDefinition.update({ where: { id: definition.id }, data: { currentVersion: 2 } });
  const newer = await prisma.documentTypeSchema.create({ data: { typeId: definition.id, version: 2, fields } });
  assert.equal((await listDocuments(owner.id, { page: 1, typeSchema: newer.id, metadata: values }, { NODE_ENV: "test" })).total, 0, "New schema filters do not silently coerce historical values.");
  assert.equal((await listDocuments(owner.id, { page: 1, typeSchema: schema.id, metadata: { multi: ["A"] } }, { NODE_ENV: "test" })).total, 1);
  const oldVersion = await prisma.documentVersion.create({ data: { documentId: unsafe.id, sequence: 2, storagePath: "fixture-only-old", filename: "old.txt", mime: "text/plain", size: 1n, sha256: "0".repeat(64), metadata: {}, createdById: owner.id, processing: "READY", malwareScan: "CLEAN", scanEngine: "clamav-clamd" } });
  await prisma.documentPage.create({ data: { versionId: oldVersion.id, number: 1, text: "Old version private needle", searchText: "old version private needle" } });
  assert.equal((await listDocuments(owner.id, { page: 1, q: "old version private needle" }, { NODE_ENV: "production" })).total, 0, "Noncurrent pages must not be searchable.");
  await prisma.documentVersion.update({ where: { id: oldVersion.id }, data: { scanEngine: "development" } });
  await prisma.document.update({ where: { id: unsafe.id }, data: { currentVersionId: oldVersion.id } });
  assert.equal((await listDocuments(owner.id, { page: 1, q: "old version private needle" }, { NODE_ENV: "production" })).total, 0, "Development scanner evidence must not be trusted in production.");
  const subject = await loadSubject(owner.id);
  const plan = await prisma.$queryRaw<Array<{ "QUERY PLAN": string }>>(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS) SELECT d."id" FROM ${documentAccessFrom(owner.id)} WHERE ${documentVisibilitySql(subject)} AND ${documentSearchPredicate("Scale document 49999", { NODE_ENV: "production" })} AND d."status" NOT IN ('ARCHIVED', 'CANCELLED') ORDER BY d."updatedAt" DESC, d."id" DESC LIMIT 31`);
  assert.match(plan.map((line) => line["QUERY PLAN"]).join("\n"), /Document_metadata_search_trgm_idx/, "Natural selective plan must use the metadata index.");
  t.diagnostic(JSON.stringify({ documents: 100000, visible: 50000, trustedContentMatches: 4000, metadataMs: Math.round(metadataMs), contentMs: Math.round(contentMs), plan: plan.map((line) => line["QUERY PLAN"]) }));
  assert.ok(metadataMs < 5000 && contentMs < 5000, "Local 100k regression budget: each search below 5s (not a production SLA).");
  assert.ok((await loadSubject(owner.id)).grants.length === 0, "Scale proof uses existing space ownership, not an organization-wide override.");
  const exporter = fork(new URL("../fixtures/document-manifest-child.ts", import.meta.url), [], { execArgv: ["--max-old-space-size=192", "--import", "tsx"], env: { ...process.env, MANIFEST_TEST_USER: owner.id, MANIFEST_TEST_SPACE: visible.id }, stdio: ["ignore", "ignore", "pipe", "ipc"] });
  let exportOutput = ""; exporter.stderr!.on("data", (chunk) => { exportOutput = (exportOutput + String(chunk)).slice(-4000); });
  t.after(() => { if (exporter.exitCode === null && exporter.signalCode === null) exporter.kill("SIGTERM"); });
  type ExportProof = { ok: boolean; error?: string; ms: number; bytes: number; rssGrowth: number; heapGrowth: number };
  const proof = await new Promise<ExportProof>((resolve, reject) => {
    let message: ExportProof | undefined;
    exporter.on("message", (value) => { message = value as typeof message; });
    exporter.once("error", reject);
    exporter.once("exit", (code, signal) => { if (code === 0 && message?.ok) resolve(message); else reject(new Error(`${message?.error ?? "Export child failed"}: ${code}/${signal} ${exportOutput}`)); });
  });
  assert.ok(proof.ms < 60000, "50k complete export and fresh policy validation must finish within the local 60s budget.");
  assert.ok(proof.heapGrowth < 96 * 1024 * 1024 && proof.rssGrowth < 192 * 1024 * 1024, "Isolated export memory budget excludes QA PDF parsing, never buffers all rows.");
  t.diagnostic(JSON.stringify({ manifest: proof, heapBudgetMiB: 96, rssGrowthBudgetMiB: 192 }));
  const exportApp = await buildApp(loadConfig({ ...process.env, NODE_ENV: "test" }));
  t.after(() => exportApp.close());
  const address = await exportApp.listen({ host: "127.0.0.1", port: 0 });
  const login = await exportApp.inject({ method: "POST", url: "/api/auth/login", payload: { username: owner.username, password: "ExportScale!2026Start", remember: false } });
  assert.equal(login.statusCode, 200, login.body);
  const rawCookie = login.headers["set-cookie"]!; const headers = { cookie: (Array.isArray(rawCookie) ? rawCookie[0] : rawCookie).split(";", 1)[0] };
  const before = (await readdir(tmpdir())).filter((name) => name.startsWith(`filehub-dms-manifest-${process.pid}-`)).sort();
  const stalled = httpRequest(`${address}/api/dms/export`, { headers }); stalled.once("error", () => {});
  t.after(() => stalled.destroy());
  const response = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => { stalled.once("response", (response) => { response.pause(); response.once("error", () => {}); resolve(response); }); stalled.once("error", reject); stalled.end(); });
  assert.equal(response.statusCode, 200);
  assert.ok(Number(response.headers["content-length"]) > 1_000_000);
  const busy = await exportApp.inject({ method: "GET", url: "/api/dms/export", headers });
  assert.equal(busy.statusCode, 429, "A slow download keeps its bounded export slot, not an unlimited queue.");
  const held = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_stat_activity WHERE state = 'idle in transaction' AND query LIKE '%dms_manifest_documents%'`;
  assert.equal(held[0].count, 0n, "HTTP backpressure must not retain a DB transaction.");
  response.destroy(); stalled.destroy();
  const deadline = Date.now() + 5000;
  while ((await readdir(tmpdir())).filter((name) => name.startsWith(`filehub-dms-manifest-${process.pid}-`)).length !== before.length && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
  const early = httpRequest(`${address}/api/dms/export`, { headers }); early.once("error", () => {});
  early.end();
  const preparationDeadline = Date.now() + 5000;
  while ((await readdir(tmpdir())).filter((name) => name.startsWith(`filehub-dms-manifest-${process.pid}-`)).length === before.length && Date.now() < preparationDeadline) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok((await readdir(tmpdir())).filter((name) => name.startsWith(`filehub-dms-manifest-${process.pid}-`)).length > before.length, "The request must be actively preparing before it is cancelled.");
  early.destroy();
  await exportApp.close();
  assert.deepEqual((await readdir(tmpdir())).filter((name) => name.startsWith(`filehub-dms-manifest-${process.pid}-`)).sort(), before, "Client abort and app shutdown remove the private artifact.");
  const closingApp = await buildApp(loadConfig({ ...process.env, NODE_ENV: "test" })); t.after(() => closingApp.close());
  const closingAddress = await closingApp.listen({ host: "127.0.0.1", port: 0 });
  const shutdownDownload = httpRequest(`${closingAddress}/api/dms/export`, { headers }); shutdownDownload.once("error", () => {});
  t.after(() => shutdownDownload.destroy());
  const shutdownResponse = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => { shutdownDownload.once("response", (response) => { response.pause(); response.once("error", () => {}); resolve(response); }); shutdownDownload.once("error", reject); shutdownDownload.end(); });
  assert.equal(shutdownResponse.statusCode, 200);
  const shutdownStart = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([closingApp.close(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Slow export prevented graceful shutdown")), 5000); })]); }
  finally { clearTimeout(timer); shutdownResponse.destroy(); shutdownDownload.destroy(); }
  assert.ok(performance.now() - shutdownStart < 5000);
  assert.deepEqual((await readdir(tmpdir())).filter((name) => name.startsWith(`filehub-dms-manifest-${process.pid}-`)).sort(), before, "preClose must abort slow active responses before the HTTP server drains.");
  await prisma.sharedSpace.update({ where: { id: visible.id }, data: { kind: "INTAKE" } });
  await prisma.$executeRaw(Prisma.sql`INSERT INTO "DocumentJob" ("id", "versionId", "status", "createdAt", "updatedAt")
    SELECT gen_random_uuid(), v."id", 'QUEUED', timestamp '2026-01-01', timestamp '2026-01-01' FROM "DocumentVersion" v JOIN "Document" d ON d."id" = v."documentId" WHERE d."spaceId" = ${visible.id}::uuid`);
  const queueStart = performance.now();
  const inbox = await listIntakeDocuments(owner.id, visible.id, { page: 1, paged: "1" });
  assert.equal(inbox.total, 50000); assert.equal(inbox.documents.length, 30); assert.ok(inbox.nextCursor);
  const inboxNext = await listIntakeDocuments(owner.id, visible.id, { page: 2, paged: "1", after: inbox.nextCursor });
  assert.equal(inboxNext.documents.length, 30);
  assert.ok(inboxNext.documents.every((row) => !inbox.documents.some((previous) => previous.id === row.id)), "Equal FIFO timestamps need an ID tie-breaker.");
  assert.equal((await listIntakeDocuments(owner.id, visible.id)).documents.length, 100);
  assert.equal((await listIntakeDocuments(owner.id, visible.id, { page: 1, q: "İSTANBUL 100%_literal", paged: "1" })).total, 1);
  const jobs = await pendingJobs(owner.id, { page: 1, paged: "1", space: visible.id });
  assert.equal(jobs.total, 4002, "Jobs on old documents outside the previous candidate universe remain visible.");
  assert.equal(jobs.jobs.length, 30); assert.ok(jobs.nextCursor);
  const jobsNext = await pendingJobs(owner.id, { page: 2, paged: "1", space: visible.id, after: jobs.nextCursor });
  assert.ok(jobsNext.jobs.every((row) => !jobs.jobs.some((previous) => previous.id === row.id)));
  assert.equal((await pendingJobs(owner.id, { page: 1, space: visible.id })).jobs.length, 100);
  await assert.rejects(pendingJobs(other.id, { page: 2, paged: "1", space: visible.id, after: jobs.nextCursor }), /Sayfa|cursor/i);
  await assert.rejects(listIntakeDocuments(owner.id, visible.id, { page: 2, paged: "1", after: jobs.nextCursor }), /Sayfa|cursor/i);
  const queueMs = Math.round(performance.now() - queueStart);
  assert.ok(queueMs < 5000, "Local multi-query FIFO regression budget, not a production SLA.");
  const s1 = needle.documents[0];
  const direct = await prisma.documentAccessGrant.create({ data: { documentId: s1.id, userId: other.id, grantedById: owner.id, permissions: [], clearance: 5, expiresAt: new Date(Date.now() + 600_000) } });
  assert.equal((await pendingJobs(other.id, { page: 1, space: visible.id, paged: "1" })).total, 1);
  assert.equal((await listIntakeDocuments(other.id, visible.id, { page: 1, paged: "1" })).total, 1);
  await prisma.documentAccessGrant.update({ where: { id: direct.id }, data: { expiresAt: new Date(Date.now() - 1) } });
  assert.equal((await pendingJobs(other.id, { page: 1, space: visible.id, paged: "1" })).total, 0, "Expiry is evaluated fresh before counts.");
  await prisma.documentVersion.update({ where: { id: jobs.jobs[0].versionId }, data: { malwareScan: "INFECTED" } });
  await prisma.documentJob.update({ where: { id: jobs.jobs[1].id }, data: { status: "PROCESSING", leaseUntil: new Date(Date.now() + 600_000) } });
  const guarded = await pendingJobs(owner.id, { page: 1, paged: "1", space: visible.id });
  assert.equal(guarded.jobs[0].canProcess, false); assert.equal(guarded.jobs[1].canProcess, false);
  assert.equal(guarded.jobs[2].canProcess, true);
  const denial = await prisma.userPermissionOverride.create({ data: { userId: owner.id, permission: "document.edit", scope: "ORGANIZATION", effect: "DENY", validFrom: new Date(Date.now() - 60_000) } });
  assert.ok((await pendingJobs(owner.id, { page: 1, paged: "1", space: visible.id })).jobs.every((job) => !job.canProcess));
  await prisma.userPermissionOverride.update({ where: { id: denial.id }, data: { permission: "document.view" } });
  assert.equal((await pendingJobs(owner.id, { page: 1, space: visible.id, paged: "1" })).total, 0);
  assert.equal((await listIntakeDocuments(owner.id, visible.id, { page: 1, paged: "1" })).total, 0, "DENY wins even over legacy ownership.");
  await prisma.userPermissionOverride.update({ where: { id: denial.id }, data: { revokedAt: new Date() } });
  await prisma.sharedSpace.update({ where: { id: visible.id }, data: { closedAt: new Date() } });
  const closed = await pendingJobs(owner.id, { page: 1, paged: "1", space: visible.id });
  assert.equal(closed.total, 4002); assert.ok(closed.jobs.every((job) => !job.canProcess));
  await prisma.documentJob.update({ where: { id: jobs.jobs.at(-1)!.id }, data: { status: "READY" } });
  await assert.rejects(pendingJobs(owner.id, { page: 2, paged: "1", space: visible.id, after: jobs.nextCursor }), /bulunamadı/i);
  await prisma.document.update({ where: { id: inbox.documents.at(-1)!.id }, data: { deletedAt: new Date() } });
  await assert.rejects(listIntakeDocuments(owner.id, visible.id, { page: 2, paged: "1", after: inbox.nextCursor }), /bulunamadı/i);
  t.diagnostic(JSON.stringify({ intakeTotal: 50000, jobTotal: 4002, queueMs, fifoTieBreak: true, freshDenyAndGrantExpiry: true }));

  await prisma.sharedSpace.update({ where: { id: visible.id }, data: { closedAt: null } });
  await prisma.document.updateMany({ where: { spaceId: visible.id }, data: { deletedAt: null } });
  const source = await loadDocumentAccess(s1.id, owner.id);
  const edgePrefix = `${randomUUID().slice(0, 8)}-0000-4000-8000-`;
  // The first 50k edges are hidden: an N+1 guard scan would need to traverse all of them to find page one.
  await prisma.$executeRaw(Prisma.sql`INSERT INTO "DocumentRelation" ("id", "sourceDocumentId", "targetDocumentId", "kind", "createdById")
    SELECT (${edgePrefix} || lpad(to_hex(row_number() OVER (ORDER BY CASE WHEN d."spaceId" = ${hidden.id}::uuid THEN 0 ELSE 1 END, d."number")), 12, '0'))::uuid,
      LEAST(${s1.id}::uuid, d."id"), GREATEST(${s1.id}::uuid, d."id"), 'RELATED', ${owner.id}::uuid
    FROM "Document" d WHERE d."spaceId" IN (${visible.id}::uuid, ${hidden.id}::uuid) AND d."id" <> ${s1.id}::uuid`);
  await prisma.$executeRaw`ANALYZE "DocumentRelation"`;
  const relationStart = performance.now();
  const firstLinks = await listDocumentRelations(source);
  assert.equal(firstLinks.relations.length, 30); assert.ok(firstLinks.nextCursor);
  const nextLinks = await listDocumentRelations(source, firstLinks.nextCursor!);
  assert.equal(nextLinks.relations.length, 30);
  assert.equal(new Set([...firstLinks.relations, ...nextLinks.relations].map((row) => row.id)).size, 60);
  assert.ok(firstLinks.relations.every((row) => row.canRemove && row.document.title.startsWith("Scale document")));
  const candidates = await relationCandidates(source, "Scale document");
  assert.equal(candidates.documents.length, 20); assert.ok(candidates.nextCursor);
  const nextCandidates = await relationCandidates(source, "Scale document", candidates.nextCursor!);
  assert.equal(nextCandidates.documents.length, 20);
  assert.equal(new Set([...candidates.documents, ...nextCandidates.documents].map((row) => row.id)).size, 40);
  const relationMs = Math.round(performance.now() - relationStart);
  assert.ok(relationMs < 5000, `Four authorized relation/candidate pages exceeded the local regression budget: ${relationMs}ms`);
  assert.deepEqual(await relationCandidates(source, "100%_literal"), { documents: [], nextCursor: null }, "Hidden matches, LIKE metacharacters and the source itself never produce phantom pages.");
  await assert.rejects(relationCandidates(source, "S-", candidates.nextCursor!), /Sayfalama/i);
  await assert.rejects(relationCandidates(source, "Scale document", firstLinks.nextCursor!), /Sayfalama/i);
  const secondSource = await loadDocumentAccess(candidates.documents[0].id, owner.id);
  await assert.rejects(listDocumentRelations(secondSource, firstLinks.nextCursor!), /Sayfalama/i);
  await assert.rejects(listDocumentRelations(source, `${edgePrefix}000000000001`), /bulunamadı/i);
  await assert.rejects(relationCandidates(source, "no-such-title", candidates.documents[0].id), /bulunamadı/i);
  const targetId = candidates.documents.at(-1)!.id;
  await prisma.document.update({ where: { id: targetId }, data: { hold: true } });
  await assert.rejects(relationCandidates(source, "Scale document", candidates.nextCursor!), /bulunamadı/i);
  assert.ok(!(await relationCandidates(source, candidates.documents.at(-1)!.number)).documents.some((row) => row.id === targetId));
  await prisma.document.update({ where: { id: targetId }, data: { hold: false, status: "REVIEW" } });
  assert.ok(!(await relationCandidates(source, candidates.documents.at(-1)!.number)).documents.some((row) => row.id === targetId));
  await prisma.document.update({ where: { id: targetId }, data: { status: "APPROVED" } });
  assert.ok((await relationCandidates(source, candidates.documents.at(-1)!.number)).documents.some((row) => row.id === targetId));
  await prisma.userPermissionOverride.update({ where: { id: denial.id }, data: { revokedAt: null, permission: "document.edit" } });
  assert.ok((await listDocumentRelations(source)).relations.every((row) => !row.canRemove), "The service rechecks a previously loaded source against fresh DENY.");
  await assert.rejects(relationCandidates(source, "Scale document"), /yetkiniz/i);
  await prisma.userPermissionOverride.update({ where: { id: denial.id }, data: { permission: "document.view" } });
  await assert.rejects(listDocumentRelations(source), /bulunamadı/i);
  await prisma.userPermissionOverride.update({ where: { id: denial.id }, data: { revokedAt: new Date() } });
  await prisma.sharedSpace.update({ where: { id: visible.id }, data: { closedAt: new Date() } });
  assert.ok((await listDocumentRelations(source)).relations.every((row) => !row.canRemove));
  await assert.rejects(relationCandidates(source, "Scale document"), /kapalı/i);
  t.diagnostic(JSON.stringify({ relationEdges: 99999, hiddenPrefix: 50000, relationPagesMs: relationMs, boundedLinkPage: 30, boundedCandidatePage: 20, freshSourcePolicy: true }));
});
