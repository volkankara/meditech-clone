import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { prisma } from "../../server/lib/prisma.js";
import { failDocumentJob, type ClaimedDocumentJob } from "../../server/services/document-worker.js";
import { enqueueDocumentNotification, enqueueExpiryRemindersOnce, deliverDocumentNotificationsOnce } from "../../server/services/notifications.js";

test("notification producers: terminal failure fencing and bounded concurrent expiry scheduling", async (t) => {
  const owner = await prisma.user.findFirstOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME || "admin" } });
  const space = await prisma.sharedSpace.create({ data: { name: `Notification producers ${randomUUID()}`, ownerId: owner.id, provisioningStatus: "ACTIVE", quotaBytes: 1000000n } });
  const previousPreference = await prisma.notificationPreference.findUnique({ where: { userId: owner.id } });
  await prisma.notificationPreference.upsert({ where: { userId: owner.id }, create: { userId: owner.id }, update: { workflowEnabled: true, processingEnabled: true, remindersEnabled: true } });
  t.after(async () => {
    await prisma.document.updateMany({ where: { spaceId: space.id }, data: { deletedAt: new Date() } });
    await prisma.sharedSpace.update({ where: { id: space.id }, data: { deletedAt: new Date() } });
    if (previousPreference) await prisma.notificationPreference.update({ where: { userId: owner.id }, data: { workflowEnabled: previousPreference.workflowEnabled, processingEnabled: previousPreference.processingEnabled, remindersEnabled: previousPreference.remindersEnabled } });
    else await prisma.notificationPreference.delete({ where: { userId: owner.id } });
    await prisma.$disconnect();
  });
  const document = await prisma.document.create({ data: { spaceId: space.id, createdById: owner.id, title: "Private producer fixture", number: randomUUID(), type: "Diğer" } });
  const version = await prisma.documentVersion.create({ data: { documentId: document.id, sequence: 1, createdById: owner.id, storagePath: "synthetic", filename: "synthetic.txt", mime: "text/plain", size: 0n, sha256: "0".repeat(64), metadata: {}, processing: "PROCESSING" } });
  await prisma.document.update({ where: { id: document.id }, data: { currentVersionId: version.id } });
  const leaseToken = randomUUID();
  const job = await prisma.documentJob.create({ data: { versionId: version.id, status: "PROCESSING", leaseToken, attempts: 1, leaseUntil: new Date(Date.now() + 60000) } });
  const claim: ClaimedDocumentJob = { id: job.id, versionId: version.id, attempts: 1, leaseToken };
  assert.equal(await failDocumentJob(claim, 3, "temporary"), true);
  assert.equal(await prisma.dmsOutbox.count({ where: { uniqueKey: { startsWith: `notification:processing-failed:${job.id}` } } }), 0);
  await prisma.documentJob.update({ where: { id: job.id }, data: { status: "PROCESSING", leaseToken, leaseUntil: new Date(Date.now() + 60000), attempts: 3 } });
  assert.equal(await failDocumentJob({ ...claim, attempts: 3, leaseToken: randomUUID() }, 3, "stale terminal"), false);
  assert.equal(await failDocumentJob({ ...claim, attempts: 3 }, 3, "PRIVATE extracted content should never become a notice"), true);
  const event = await prisma.dmsOutbox.findUniqueOrThrow({ where: { uniqueKey: `notification:processing-failed:${job.id}:3` } });
  assert.ok(!JSON.stringify(event.payload).includes("PRIVATE"));
  await prisma.dmsOutbox.update({ where: { id: event.id }, data: { nextAttemptAt: new Date(0) } });
  assert.equal(await deliverDocumentNotificationsOnce(event.id), true);
  assert.equal(await prisma.notification.count({ where: { eventId: event.id } }), 1);
  assert.equal(await failDocumentJob({ ...claim, attempts: 3 }, 3, "replay"), false);
  assert.equal(await prisma.dmsOutbox.count({ where: { uniqueKey: event.uniqueKey } }), 1);
  // A recovered version makes a delayed failure notification stale.
  await prisma.documentVersion.update({ where: { id: version.id }, data: { processing: "READY" } });
  await prisma.$transaction((tx) => enqueueDocumentNotification(tx, `recovered:${job.id}`, { documentId: document.id, kind: "PROCESSING_FAILED", expectedVersionId: version.id, recipientIds: [owner.id] }));
  const stale = await prisma.dmsOutbox.update({ where: { uniqueKey: `notification:recovered:${job.id}` }, data: { nextAttemptAt: new Date(0) } });
  await deliverDocumentNotificationsOnce(stale.id);
  assert.equal(await prisma.notification.count({ where: { eventId: stale.id } }), 0);

  const reminderDocuments = Array.from({ length: 61 }, () => ({ id: randomUUID(), spaceId: space.id, createdById: owner.id, title: "Synthetic expiry", number: randomUUID(), type: "Diğer", expiry: "2080-02-28" }));
  const invalid = { ...reminderDocuments[0], id: randomUUID(), number: randomUUID(), expiry: "2080-02-30" };
  const outside = { ...reminderDocuments[0], id: randomUUID(), number: randomUUID(), expiry: "2080-03-04" };
  const cancelled = { ...reminderDocuments[0], id: randomUUID(), number: randomUUID(), status: "CANCELLED" as const };
  await prisma.document.createMany({ data: [...reminderDocuments, invalid, outside, cancelled] });
  const now = new Date("2080-02-25T12:00:00Z");
  const batches = await Promise.all([enqueueExpiryRemindersOnce(now), enqueueExpiryRemindersOnce(now)]);
  assert.ok(batches.every((size) => size <= 50));
  for (let i = 0; i < 5 && await enqueueExpiryRemindersOnce(now); i++) { /* Drain remaining bounded batches. */ }
  const ids = reminderDocuments.map((row) => row.id);
  const keys = ids.map((id) => `notification:expiry:${id}:2080-02-28`);
  assert.equal(await prisma.dmsOutbox.count({ where: { uniqueKey: { in: keys } } }), 61);
  assert.equal(await enqueueExpiryRemindersOnce(now), 0, "Restarts do not recreate notices or loop on malformed legacy dates");
  assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { uniqueKey: `notification:expiry:${invalid.id}:${invalid.expiry}` } })).error, "NOTIFICATION_EXPIRY_INVALID");
  for (const row of [outside, cancelled]) assert.equal(await prisma.dmsOutbox.count({ where: { uniqueKey: `notification:expiry:${row.id}:${row.expiry}` } }), 0);
  const changedEvent = await prisma.dmsOutbox.update({ where: { uniqueKey: keys[0] }, data: { nextAttemptAt: new Date(0) } });
  await prisma.document.update({ where: { id: ids[0] }, data: { expiry: "2081-02-28" } });
  await deliverDocumentNotificationsOnce(changedEvent.id);
  assert.equal(await prisma.notification.count({ where: { eventId: changedEvent.id } }), 0);
  const mutedEvent = await prisma.dmsOutbox.update({ where: { uniqueKey: keys[1] }, data: { nextAttemptAt: new Date(0) } });
  await prisma.notificationPreference.update({ where: { userId: owner.id }, data: { remindersEnabled: false } });
  await deliverDocumentNotificationsOnce(mutedEvent.id);
  assert.equal(await prisma.notification.count({ where: { eventId: mutedEvent.id } }), 0);
});
