import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../../server/lib/prisma.js";

const target = "20261203000200_internal_audit_plans";
const source = path.resolve("prisma/migrations");
const sqlState = (code: string) => (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.meta?.code === code;

async function snapshot(db: PrismaClient) {
  return {
    findings: await db.$queryRaw`SELECT to_jsonb(f) - ARRAY['planId','checklistVersionId','questionPosition','assigneeId','dueAt'] AS data
      FROM "InternalAuditFinding" f ORDER BY number`,
    cases: await db.$queryRaw`SELECT to_jsonb(q) - 'complaintId' AS data FROM "QualityCase" q ORDER BY number`,
    actions: await db.$queryRaw`SELECT * FROM "QualityAction" ORDER BY id`,
    events: await db.$queryRaw`SELECT * FROM "QualityEvent" ORDER BY id`,
    receipts: await db.$queryRaw`SELECT to_jsonb(r) - 'dueOn' AS data FROM "ReleaseReadReceipt" r ORDER BY "versionId", "userId"`,
    audit: await db.$queryRaw`SELECT * FROM "ActivityLog" ORDER BY id`,
  };
}

test("audit and complaint upgrades preserve legacy quality history and enforce immutable question versions", { timeout: 120_000 }, async () => {
  const schema = "audit_upgrade_" + randomUUID().replaceAll("-", "");
  const tempRoot = await realpath(tmpdir());
  const copy = await mkdtemp(path.join(tempRoot, "filehub-audit-upgrade-"));
  const schemaPath = path.join(copy, "schema.prisma");
  const migrations = path.join(copy, "migrations");
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("schema", schema);
  const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  const deploy = () => promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "migrate", "deploy", "--schema", schemaPath],
    { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 60_000 });
  const ledger = () => db.$queryRaw<{ migration_name: string; checksum: string; finished_at: Date }[]>`SELECT migration_name, checksum, finished_at FROM "_prisma_migrations" ORDER BY migration_name`;
  async function copyMigration(name: string) {
    await mkdir(path.join(migrations, name));
    await copyFile(path.join(source, name, "migration.sql"), path.join(migrations, name, "migration.sql"));
  }
  await prisma.$executeRawUnsafe('CREATE SCHEMA "' + schema + '"');
  try {
    await mkdir(migrations);
    await copyFile(path.resolve("prisma/schema.prisma"), schemaPath);
    await copyFile(path.join(source, "migration_lock.toml"), path.join(migrations, "migration_lock.toml"));
    const previous = (await readdir(source)).filter(name => /^\d{14}_/.test(name) && name < target).sort();
    assert.equal(previous.at(-1), "20261203000100_internal_audit_findings");
    await Promise.all(previous.map(copyMigration));
    await deploy();
    const originalLedger = await ledger();
    assert.equal(originalLedger.length, previous.length);

    const [owner, reviewer, space, finding, closedCase, openCase, action, doc, version] = Array.from({ length: 9 }, () => randomUUID());
    const recorded = new Date("2026-11-23T10:02:03.456Z"), closed = new Date("2026-11-24T11:03:04.567Z");
    await db.user.createMany({ data: [owner, reviewer].map((id, i) => ({ id, username: "upgrade." + i, passwordHash: "fixture", displayName: "Test " + i })) });
    await db.sharedSpace.create({ data: { id: space, name: "Örnek İSG", ownerId: owner, quotaBytes: 1_000_000n, provisioningStatus: "ACTIVE" } });
    await db.document.create({ data: { id: doc, number: "TEST-1", title: "Örnek talimat", type: "Diğer", spaceId: space, createdById: owner } });
    await db.documentVersion.create({ data: { id: version, documentId: doc, sequence: 1, storagePath: "test/talimat.txt", filename: "talimat.txt",
      mime: "text/plain", size: 1n, sha256: "0".repeat(64), metadata: {}, createdById: owner } });
    await db.document.update({ where: { id: doc }, data: { currentVersionId: version, releasedVersionId: version } });
    await db.releaseReadReceipt.createMany({ data: [{ versionId: version, userId: owner, issuedAt: recorded, acknowledgedAt: closed }] });
    await db.$executeRaw`INSERT INTO "InternalAuditFinding" (id, "spaceId", "reporterId", "auditReference", title, description, "createdAt")
      VALUES (${finding}::uuid, ${space}::uuid, ${owner}::uuid, 'İD-ÖRNEK', 'Kayıt eksik', 'Eski denetim bulgusu', ${recorded})`;
    const shared = { spaceId: space, source: "İç denetim", title: "DÖF örneği", description: "Geçmiş kayıt", ownerId: owner, reporterId: owner, dueAt: closed };
    await db.qualityCase.createMany({ data: [
      { ...shared, id: closedCase, status: "CLOSED", closedAt: closed },
      { ...shared, id: openCase, findingId: finding, status: "IN_PROGRESS" },
    ] });
    await db.qualityAction.createMany({ data: [
      { id: action, caseId: closedCase, assigneeId: owner, description: "Tamamlanmış işlem", dueAt: closed, completedAt: recorded, result: "Uygulandı", evidence: "Saha kaydı" },
      { caseId: openCase, assigneeId: owner, description: "Bekleyen işlem", dueAt: closed },
    ] });
    await db.qualityEvent.createMany({ data: [
      { caseId: closedCase, actionId: action, actorId: owner, kind: "Aksiyon tamamlandı", note: "Uygulandı", createdAt: recorded },
      { caseId: closedCase, actorId: reviewer, kind: "Etkinliği doğrulandı ve kapatıldı", note: "Uygun", createdAt: closed },
      { caseId: openCase, actorId: owner, kind: "Açıldı", note: "Örnek kayıt", createdAt: recorded },
    ] });
    await db.activityLog.create({ data: { userId: reviewer, action: "QUALITY_CASE_UPDATED", objectType: "quality_case", objectId: closedCase, spaceId: space, createdAt: closed } });
    const before = await snapshot(db);
    await copyMigration(target);
    await deploy();
    assert.deepEqual(await snapshot(db), before);
    assert.deepEqual(await db.internalAuditFinding.findUniqueOrThrow({ where: { id: finding },
      select: { planId: true, checklistVersionId: true, questionPosition: true, assigneeId: true, dueAt: true } }),
      { planId: null, checklistVersionId: null, questionPosition: null, assigneeId: null, dueAt: null });
    const applied = await ledger();
    assert.deepEqual(applied.slice(0, -1), originalLedger);
    assert.equal(applied.at(-1)?.migration_name, target);
    assert.ok(applied.at(-1)?.finished_at);
    await deploy();
    assert.deepEqual(await ledger(), applied);
    assert.deepEqual(await snapshot(db), before);

    const list = randomUUID(), revision = randomUUID();
    await db.auditChecklist.create({ data: { id: list, spaceId: space, title: "Sorular" } });
    await db.$transaction(async tx => {
      await tx.auditChecklistVersion.create({ data: { id: revision, checklistId: list, spaceId: space, sequence: 1, publishedById: owner, questionCount: 1 } });
      await tx.auditChecklistQuestion.create({ data: { versionId: revision, position: 1, text: "Sorumlu kayıtlı mı?" } });
    });
    await assert.rejects(db.$executeRaw`UPDATE "AuditChecklistQuestion" SET text = 'Başka soru' WHERE "versionId" = ${revision}::uuid`, sqlState("23514"));
    await assert.rejects(db.$executeRaw`DELETE FROM "AuditChecklistQuestion" WHERE "versionId" = ${revision}::uuid`, sqlState("23514"));
    await assert.rejects(db.$executeRaw`INSERT INTO "AuditChecklistQuestion" VALUES (${revision}::uuid, 2, 'Ek soru')`, sqlState("23514"));
    await assert.rejects(db.$executeRaw`INSERT INTO "AuditChecklistVersion" (id, "checklistId", "spaceId", sequence, "publishedById", "questionCount")
      VALUES (${randomUUID()}::uuid, ${list}::uuid, ${space}::uuid, 2, ${owner}::uuid, 2)`, sqlState("23514"));
    assert.equal(await db.auditChecklistVersion.count({ where: { checklistId: list } }), 1);
    await assert.rejects(db.$executeRaw`UPDATE "InternalAuditFinding" SET "questionPosition" = 1 WHERE id = ${finding}::uuid`, sqlState("23514"));
    assert.deepEqual(await snapshot(db), before);

    const complaints = "20261203000300_customer_complaints";
    await copyMigration(complaints);
    await deploy();
    const withComplaints = await ledger();
    assert.equal(withComplaints.at(-1)?.migration_name, complaints);
    assert.deepEqual(withComplaints.slice(0, -1), applied);
    assert.deepEqual(await snapshot(db), before);
    assert.equal(await db.qualityCase.count({ where: { complaintId: null } }), 2);
    assert.equal(await db.customerComplaint.count(), 0);
    await deploy();
    assert.deepEqual(await ledger(), withComplaints);
    assert.deepEqual(await snapshot(db), before);
    for(const name of ["20261203000400_quality_deadlines","20261203000500_quality_calibration","20261203000600_supplier_quality"]) await copyMigration(name);
    await deploy();
    assert.deepEqual(await snapshot(db),before);
    assert.equal((await db.releaseReadReceipt.findFirstOrThrow()).dueOn,null);
    assert.equal(await db.qualityDevice.count(),0);
    assert.equal(await db.supplierAssessment.count(),0);
  } finally {
    await db.$disconnect();
    await prisma.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE');
    const checked = await realpath(copy);
    assert.equal(path.dirname(checked), tempRoot);
    assert.ok(path.basename(checked).startsWith("filehub-audit-upgrade-"));
    await rm(checked, { recursive: true, force: true });
  }
});
