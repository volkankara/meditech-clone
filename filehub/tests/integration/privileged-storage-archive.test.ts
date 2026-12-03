import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import test from "node:test";
import { loadConfig } from "../../server/config.js";
import { prisma } from "../../server/lib/prisma.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";
import { archiveFolder, beginArchiveUpload, markArchiveUploadStarted, requestArchiveRecovery, retryArchiveReview, recoverArchiveObjects } from "../../server/services/archive-operations.js";
import { startFakeNextcloud } from "../support/fake-nextcloud.js";

test("privileged archive recovery preserves technical evidence without actor activity", async (t) => {
  // Root privileged-auth test creates this isolated local fixture first. Never create/mutate it here.
  const special = await prisma.user.findUniqueOrThrow({ where: { username: "fyodor.dostoyevski" } });
  assert.equal(special.role, "SYSTEM_ADMIN"); assert.equal(special.status, "ACTIVE"); assert.equal(special.deletedAt, null);
  const fake = await startFakeNextcloud({ serviceUser: process.env.NEXTCLOUD_SERVICE_USER });
  const config = loadConfig({ ...process.env, NODE_ENV: "test", NEXTCLOUD_URL: fake.url }), nextcloud = new NextcloudClient(config), signal = AbortSignal.timeout(30_000);
  const space = await prisma.sharedSpace.create({ data: { name: `Privileged ZIP ${randomUUID().slice(0, 8)}`, ownerId: special.id, quotaBytes: 1024n, provisioningStatus: "ACTIVE" } });
  t.after(async () => { await fake.close(); await prisma.sharedSpace.update({ where: { id: space.id }, data: { deletedAt: new Date() } }); });
  const token = randomUUID(), bytes = Buffer.from("privileged archive review proof");
  const job = await prisma.archiveJob.create({ data: { spaceId: space.id, requestedById: special.id, status: "PROCESSING", leaseToken: token, leaseUntil: new Date(Date.now() + 90_000) } });
  await nextcloud.ensureServiceFolder(archiveFolder, signal);
  const operation = await beginArchiveUpload(config, nextcloud, { jobId: job.id, token }, BigInt(bytes.length), createHash("sha256").update(bytes).digest("hex"), signal);
  await markArchiveUploadStarted(operation);
  await nextcloud.uploadServiceFile(operation.resultRef, Readable.from([bytes]), bytes.length, signal, false);
  await requestArchiveRecovery(operation, new Error("response lost before provider completion record"));
  await retryArchiveReview(nextcloud, operation.id, special.id, "Provider administrator confirmed original PUT is no longer running", { providerWriteIdleConfirmed: true, signal });
  assert.equal(await prisma.activityLog.count({ where: { userId: special.id, objectId: job.id, action: "ARCHIVE_RECOVERY_CONFIRMED" } }), 0);
  const receipt = await prisma.archiveRecoveryReceipt.findUniqueOrThrow({ where: { operationId: operation.id } });
  assert.ok(!JSON.stringify(receipt.evidence).includes(special.id));
  await recoverArchiveObjects(nextcloud, { operationId: operation.id, signal });
  assert.equal((await prisma.archiveObjectOperation.findUniqueOrThrow({ where: { id: operation.id } })).phase, "DELETED");
  assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: special.id } }), special, "Privileged account profile and lifecycle remain untouched");
});
