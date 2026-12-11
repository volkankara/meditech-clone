import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { prisma } from '../../server/lib/prisma.js';

test('geçiş eski atamaları birbirine bağlamadan her belgenin sırasını ve kararını korur', async (t) => {
  t.after(() => prisma.$disconnect());
  const sql = await readFile(new URL('../../prisma/migrations/20261211003000_parallel_assignments/migration.sql',import.meta.url),'utf8');
  const backfill = sql.match(/INSERT INTO "ReadingFlowEdge"[\s\S]*?;/)![0];
  await prisma.$transaction(async (db) => {
    await db.$executeRaw`CREATE TEMP TABLE "ReadingFlowStep" ("runId" int, position int, decision text) ON COMMIT DROP`;
    await db.$executeRaw`CREATE TEMP TABLE "ReadingFlowEdge" ("runId" int,"fromPosition" int,"toPosition" int) ON COMMIT DROP`;
    await db.$executeRaw`INSERT INTO "ReadingFlowStep" VALUES(1,1,'APPROVED'),(1,2,NULL),(1,3,NULL),(2,1,NULL)`;
    assert.equal(await db.$executeRawUnsafe(backfill),2);
    assert.deepEqual(await db.$queryRaw`SELECT * FROM "ReadingFlowEdge" ORDER BY "toPosition"`,[
      {runId:1,fromPosition:1,toPosition:2},{runId:1,fromPosition:2,toPosition:3}]);
    assert.deepEqual(await db.$queryRaw`SELECT decision FROM "ReadingFlowStep" WHERE "runId"=1 AND position=1`,[{decision:'APPROVED'}]);
  });
});
