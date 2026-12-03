import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { prisma } from "../../server/lib/prisma.js";
import { enqueueDocumentNotification, deliverDocumentNotificationsOnce, listNotifications } from "../../server/services/notifications.js";
import { loadDocumentAccess } from "../../server/access/guard.js";
import { applyWorkflowTransition, assignDocument } from "../../server/access/workflow.js";
import type { FastifyRequest } from "fastify";

test("notifications: transactional events, atomic paged delivery, preferences, fresh visibility and private read state", async (t) => {
  const app = await buildApp(loadConfig({ ...process.env, NODE_ENV: "test" }));
  const owner = await prisma.user.findFirstOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME || "admin" } });
  const suffix = randomUUID().replaceAll("-", "");
  const users = Array.from({ length: 62 }, (_, i) => ({ id: randomUUID(), username: `notif.${suffix.slice(0, 8)}.${i}`, displayName: `Synthetic Recipient ${i}`, passwordHash: owner.passwordHash, role: "USER" as const }));
  await prisma.user.createMany({ data: users });
  const space = await prisma.sharedSpace.create({ data: { name: `Notifications ${suffix}`, ownerId: owner.id, visibility: "PRIVATE", provisioningStatus: "ACTIVE", quotaBytes: 1000000n } });
  await prisma.spaceMember.createMany({ data: users.slice(0, 60).map((u) => ({ spaceId: space.id, userId: u.id, role: "REVIEWER" as const, permissions: 1 | 2 | 64 })) });
  const document = await prisma.document.create({ data: { spaceId: space.id, number: suffix, title: "PRIVATE synthetic notification title", type: "Diğer", createdById: owner.id, status: "DRAFT" } });
  const version = await prisma.documentVersion.create({ data: { documentId: document.id, sequence: 1, storagePath: "fixture-only", filename: "synthetic.txt", mime: "text/plain", size: 0n, sha256: "0".repeat(64), metadata: {}, createdById: owner.id, processing: "READY", malwareScan: "CLEAN", scanEngine: "development-eicar" } });
  await prisma.document.update({ where: { id: document.id }, data: { currentVersionId: version.id } });
  t.after(async () => {
    await prisma.document.updateMany({ where: { spaceId: space.id }, data: { deletedAt: new Date() } });
    await prisma.sharedSpace.update({ where: { id: space.id }, data: { deletedAt: new Date() } });
    await app.close();
    await prisma.$disconnect();
  });
  const request = { id: randomUUID(), ip: "127.0.0.1", auth: { userId: owner.id } } as FastifyRequest;
  const eventFor = async (key: string) => prisma.dmsOutbox.findUniqueOrThrow({ where: { uniqueKey: `notification:${key}` } });
  const enqueue = async (key: string, recipientIds = [users[0].id]) => {
    await prisma.$transaction((tx) => enqueueDocumentNotification(tx, key, { documentId: document.id, kind: "APPROVED", recipientIds }));
    const event = await eventFor(key);
    return prisma.dmsOutbox.update({ where: { id: event.id }, data: { nextAttemptAt: new Date(0) } });
  };
  const drain = async (id: string) => {
    for (let i = 0; i < 100 && await deliverDocumentNotificationsOnce(id); i++) { /* Bounded test drain. */ }
    assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id } })).status, "READY");
  };
  const rollbackKey = `rollback:${suffix}`;
  await assert.rejects(prisma.$transaction(async (tx) => {
    await enqueueDocumentNotification(tx, rollbackKey, { documentId: document.id, kind: "ASSIGNED", recipientIds: [users[0].id] });
    throw new Error("synthetic rollback");
  }));
  assert.equal(await prisma.dmsOutbox.findUnique({ where: { uniqueKey: `notification:${rollbackKey}` } }), null);

  // A real assignment commits document revision, decision, audit and the outbox in one transaction.
  await assignDocument(request, await loadDocumentAccess(document.id, owner.id, "assign"), 1, users[0].id, "PRIVATE reason must not be copied", true);
  const assigned = await eventFor(`assign:${document.id}:2`);
  assert.ok(!JSON.stringify(assigned.payload).includes("PRIVATE"));
  await Promise.all([deliverDocumentNotificationsOnce(assigned.id), deliverDocumentNotificationsOnce(assigned.id)]);
  assert.equal(await prisma.notification.count({ where: { eventId: assigned.id } }), 1);
  assert.equal(await deliverDocumentNotificationsOnce(assigned.id), false);
  await prisma.dmsOutbox.update({ where: { id: assigned.id }, data: { status: "QUEUED", deliveryCursor: null } });
  await drain(assigned.id);
  assert.equal(await prisma.notification.count({ where: { eventId: assigned.id } }), 1, "Replayed delivery cannot duplicate a receipt");
  const beforeFailed = await prisma.dmsOutbox.count({ where: { uniqueKey: { startsWith: `notification:assign:${document.id}` } } });
  await assert.rejects(assignDocument(request, await loadDocumentAccess(document.id, owner.id, "assign"), 1, users[1].id, "stale", true));
  assert.equal(await prisma.dmsOutbox.count({ where: { uniqueKey: { startsWith: `notification:assign:${document.id}` } } }), beforeFailed);

  const access = await loadDocumentAccess(document.id, owner.id, "submit");
  await applyWorkflowTransition({ request, access, action: "submit", expectedRevision: 2, targetUserId: null, reason: "", separationOfDuties: true });
  const task = await eventFor(`workflow:${document.id}:3`);
  await prisma.notificationPreference.create({ data: { userId: users[1].id, workflowEnabled: false } });
  await prisma.userPermissionOverride.create({ data: { userId: users[2].id, permission: "document.view", effect: "DENY", scope: "ORGANIZATION", reason: "synthetic denial" } });
  await prisma.user.update({ where: { id: users[3].id }, data: { status: "DISABLED" } });
  await drain(task.id);
  assert.equal(await prisma.notification.count({ where: { eventId: task.id } }), 57, "Every authorized active reviewer is processed beyond the 50-user boundary; opt-out and DENY are respected");
  assert.equal(await prisma.notification.count({ where: { eventId: task.id, userId: { in: users.slice(60).map((u) => u.id) } } }), 0, "Nonmembers cannot receive private task notices");
  const decisionRequest = { ...request, auth: { userId: users[0].id } } as FastifyRequest;
  await applyWorkflowTransition({ request: decisionRequest, access: await loadDocumentAccess(document.id, users[0].id, "approve"), action: "approve", expectedRevision: 3, reason: "", separationOfDuties: true });
  const approval = await eventFor(`workflow:${document.id}:4`);
  await drain(approval.id);
  assert.equal(await prisma.notification.count({ where: { eventId: approval.id, userId: owner.id } }), 1);

  // Batch failure after a first insert must roll the receipt and cursor back, not merely deduplicate a partial commit.
  const atomicUsers = [users[4].id, users[5].id, users[6].id].sort();
  const atomic = await enqueue(`atomic:${suffix}`, atomicUsers);
  const functionName = `notif_fail_${suffix}`;
  const triggerName = `notif_fail_${suffix}`;
  let triggerInstalled = false;
  t.after(async () => {
    if (triggerInstalled) {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${triggerName}" ON "Notification"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${functionName}"()`);
    }
  });
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${functionName}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."eventId" = '${atomic.id}'::uuid AND NEW."userId" = '${atomicUsers[1]}'::uuid THEN RAISE EXCEPTION 'synthetic failure'; END IF; RETURN NEW; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${triggerName}" BEFORE INSERT ON "Notification" FOR EACH ROW EXECUTE FUNCTION "${functionName}"()`);
  triggerInstalled = true;
  await assert.rejects(deliverDocumentNotificationsOnce(atomic.id));
  assert.equal(await prisma.notification.count({ where: { eventId: atomic.id } }), 0);
  assert.equal((await eventFor(`atomic:${suffix}`)).deliveryCursor, null);
  const deferred = await eventFor(`atomic:${suffix}`);
  assert.equal(deferred.attempts, 1);
  assert.equal(deferred.error, "NOTIFICATION_DELIVERY_FAILED");
  assert.equal(await deliverDocumentNotificationsOnce(atomic.id), false, "Failed batch waits for backoff without blocking other events");
  await prisma.dmsOutbox.update({ where: { id: atomic.id }, data: { nextAttemptAt: new Date(0) } });
  await assert.rejects(deliverDocumentNotificationsOnce(atomic.id, 2));
  const dead = await eventFor(`atomic:${suffix}`);
  assert.equal(dead.status, "FAILED");
  assert.ok(dead.deadLetterAt);
  assert.equal(dead.attempts, 2);
  assert.equal(await deliverDocumentNotificationsOnce(atomic.id), false);
  assert.equal(await prisma.notification.count({ where: { eventId: atomic.id } }), 0);
  await prisma.$executeRawUnsafe(`DROP TRIGGER "${triggerName}" ON "Notification"`);
  await prisma.$executeRawUnsafe(`DROP FUNCTION "${functionName}"()`);
  triggerInstalled = false;
  // Simulate an explicit operator retry after fixing the cause; automatic delivery never reopens a dead letter.
  await prisma.dmsOutbox.update({ where: { id: atomic.id }, data: { status: "QUEUED", deadLetterAt: null, attempts: 0, nextAttemptAt: new Date(0) } });
  await drain(atomic.id);
  assert.equal(await prisma.notification.count({ where: { eventId: atomic.id } }), 3);

  for (let i = 0; i < 35; i++) await drain((await enqueue(`page:${suffix}:${i}`)).id);
  const first = await listNotifications(users[0].id);
  assert.equal(first.notifications.length, 30);
  assert.ok(first.nextCursor);
  const second = await listNotifications(users[0].id, false, first.nextCursor);
  assert.equal(new Set([...first.notifications, ...second.notifications].map((n) => n.id)).size, first.total);
  assert.equal(second.nextCursor, null);
  await assert.rejects(listNotifications(users[4].id, false, first.nextCursor), /Sayfalama/);
  const login = await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: "10.93.0.1", payload: { username: users[0].username, password: process.env.SYSTEM_ADMIN_TEST_PASSWORD, remember: false } });
  assert.equal(login.statusCode, 200, login.body);
  const cookieHeader = login.headers["set-cookie"]!;
  const cookie = (Array.isArray(cookieHeader) ? cookieHeader[0] : cookieHeader).split(";")[0];
  const headers = { cookie, "x-csrf-token": login.json().csrfToken, origin: process.env.PUBLIC_APP_URL!, host: new URL(process.env.PUBLIC_APP_URL!).host };
  const notificationId = first.notifications[0].id;
  assert.equal((await app.inject({ method: "GET", url: "/api/notifications" })).statusCode, 401);
  assert.equal((await app.inject({ method: "POST", url: `/api/notifications/${notificationId}/read`, headers: { cookie } })).statusCode, 403);
  const read = await app.inject({ method: "POST", url: `/api/notifications/${notificationId}/read`, headers });
  assert.equal(read.statusCode, 200, read.body);
  const readAt = (await prisma.notification.findUniqueOrThrow({ where: { id: notificationId } })).readAt;
  assert.ok(readAt);
  assert.equal((await app.inject({ method: "POST", url: `/api/notifications/${notificationId}/read`, headers })).statusCode, 200);
  assert.deepEqual((await prisma.notification.findUniqueOrThrow({ where: { id: notificationId } })).readAt, readAt);
  const otherReceipt = await prisma.notification.findFirstOrThrow({ where: { userId: users[4].id } });
  assert.equal((await app.inject({ method: "POST", url: `/api/notifications/${otherReceipt.id}/read`, headers })).statusCode, 404);
  const preferences = { workflowEnabled: false, processingEnabled: true, remindersEnabled: false };
  assert.equal((await app.inject({ method: "PATCH", url: "/api/notifications/preferences", headers: { cookie }, payload: preferences })).statusCode, 403);
  const saved = await app.inject({ method: "PATCH", url: "/api/notifications/preferences", headers, payload: preferences });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.deepEqual((await app.inject({ method: "GET", url: "/api/notifications/preferences", headers })).json(), preferences);
  await drain((await enqueue(`muted:${suffix}`)).id);
  assert.equal(await prisma.notification.count({ where: { userId: users[0].id } }), first.total);
  await prisma.spaceMember.delete({ where: { spaceId_userId: { spaceId: space.id, userId: users[0].id } } });
  const hidden = await app.inject({ method: "GET", url: "/api/notifications", headers });
  assert.equal(hidden.statusCode, 200, hidden.body);
  assert.deepEqual(hidden.json(), { notifications: [], total: 0, unreadCount: 0, nextCursor: null });
  assert.ok(!hidden.body.includes("PRIVATE"));
  assert.equal((await app.inject({ method: "POST", url: `/api/notifications/${notificationId}/read`, headers })).statusCode, 404);
  const poison = await prisma.dmsOutbox.create({ data: { uniqueKey: `poison:${suffix}`, eventName: "DOCUMENT_NOTIFICATION", nextAttemptAt: new Date(0), payload: { documentId: document.id, kind: "UNKNOWN", title: "PRIVATE" } } });
  assert.equal(await deliverDocumentNotificationsOnce(poison.id), true);
  assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: poison.id } })).error, "NOTIFICATION_PAYLOAD_INVALID");
  assert.equal(await prisma.notification.count({ where: { eventId: poison.id } }), 0);

  // Exercise the real rejection transition as well as approval/return. Its private reason stays in the workflow audit.
  const rejectedDocument = await prisma.document.create({ data: { spaceId: space.id, number: randomUUID(), title: "Synthetic rejection", type: "Diğer", createdById: owner.id } });
  const rejectedVersion = await prisma.documentVersion.create({ data: { documentId: rejectedDocument.id, sequence: 1, storagePath: "rejection-fixture-only", filename: "synthetic.txt", mime: "text/plain", size: 0n, sha256: "0".repeat(64), metadata: {}, createdById: owner.id, processing: "READY", malwareScan: "CLEAN", scanEngine: "development-eicar" } });
  await prisma.document.update({ where: { id: rejectedDocument.id }, data: { currentVersionId: rejectedVersion.id } });
  await applyWorkflowTransition({ request, access: await loadDocumentAccess(rejectedDocument.id, owner.id, "submit"), action: "submit", expectedRevision: 1, targetUserId: users[4].id, reason: "", separationOfDuties: true });
  const rejectionRequest = { ...request, auth: { userId: users[4].id } } as FastifyRequest;
  await applyWorkflowTransition({ request: rejectionRequest, access: await loadDocumentAccess(rejectedDocument.id, users[4].id, "reject"), action: "reject", expectedRevision: 2, reason: "PRIVATE rejection reason", separationOfDuties: true });
  const rejectedEvent = await prisma.dmsOutbox.update({ where: { uniqueKey: `notification:workflow:${rejectedDocument.id}:3` }, data: { nextAttemptAt: new Date(0) } });
  assert.equal((rejectedEvent.payload as { kind: string }).kind, "REJECTED");
  assert.ok(!JSON.stringify(rejectedEvent.payload).includes("PRIVATE"));
  await drain(rejectedEvent.id);
  assert.equal(await prisma.notification.count({ where: { eventId: rejectedEvent.id, userId: owner.id } }), 1);
  assert.equal(await prisma.notification.count({ where: { eventId: rejectedEvent.id, userId: users[4].id } }), 0, "Actor is not notified about their own rejection");
  const staleTask = await prisma.dmsOutbox.update({ where: { uniqueKey: `notification:workflow:${rejectedDocument.id}:2` }, data: { nextAttemptAt: new Date(0) } });
  await drain(staleTask.id);
  assert.equal(await prisma.notification.count({ where: { eventId: staleTask.id } }), 0, "Delayed approval task cannot be delivered after rejection");
});
