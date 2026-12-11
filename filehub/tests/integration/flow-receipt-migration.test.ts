import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { prisma } from '../../server/lib/prisma.js';

test('geçiş eski okuma teyidini verildiği belge sürümünde korur', async (t) => {
  t.after(() => prisma.$disconnect());
  const migration = await readFile(new URL('../../prisma/migrations/20261211002100_flow_legacy_receipts/migration.sql', import.meta.url), 'utf8');
  await prisma.$transaction(async (tx) => {
    // The transaction's temporary tables keep all fixtures separate from application records.
    await tx.$executeRaw`CREATE TEMP TABLE "DocumentVersion" (id int, sequence int) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE "ReadingFlowRun" (id int, "versionId" int, "grantsAccess" boolean) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE "ReadingFlowStep" (id int, "runId" int, mode text, "acknowledgedAt" timestamp, decision text, "decidedSequence" int) ON COMMIT DROP`;
    await tx.$executeRaw`INSERT INTO "DocumentVersion" VALUES (10, 3), (11, 4)`;
    await tx.$executeRaw`INSERT INTO "ReadingFlowRun" VALUES (1, 10, false), (2, 11, true)`;
    await tx.$executeRaw`INSERT INTO "ReadingFlowStep" VALUES (1, 1, 'ACK', now(), NULL, NULL), (2, 1, 'ACK', NULL, NULL, NULL), (3, 2, 'VIEW', now(), 'APPROVED', 2)`;
    assert.equal(await tx.$executeRawUnsafe(migration), 1);
    assert.equal(await tx.$executeRawUnsafe(migration), 0);
    assert.deepEqual(await tx.$queryRaw`SELECT decision, "decidedSequence" FROM "ReadingFlowStep" ORDER BY id`, [
      { decision: 'ACK', decidedSequence: 3 },
      { decision: null, decidedSequence: null },
      { decision: 'APPROVED', decidedSequence: 2 },
    ]);
  });
});
