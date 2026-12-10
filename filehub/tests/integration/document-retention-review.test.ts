import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { retentionFingerprint } from "../../server/dms/retention-review.js";
import { prisma } from "../../server/lib/prisma.js";

test("retention multi-person review binds snapshots, separates actors, preserves immutable evidence and never deletes files", async (t) => {
  const app = await buildApp(loadConfig({ ...process.env, NODE_ENV: "test" }));
  t.after(async () => { await app.close(); });
  const suffix = randomUUID().slice(0, 8), admin = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME! } });
  const users = await Promise.all(["owner", "first", "second", "viewer"].map((role) => prisma.user.create({ data: { username: `retreview.${role}.${suffix}`, displayName: `Review ${role}`, passwordHash: admin.passwordHash, quotaBytes: BigInt(10 * 1024 ** 3) } })));
  const [owner, first, second, viewer] = users;
  t.after(async () => {
    await prisma.document.updateMany({ where: { createdById: owner.id }, data: { deletedAt: new Date() } });
    await prisma.sharedSpace.updateMany({ where: { ownerId: owner.id }, data: { deletedAt: new Date() } });
    await prisma.user.updateMany({ where: { id: { in: users.map((row) => row.id) } }, data: { status: "DISABLED" } });
  });
  const login = async (username: string) => {
    const response = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password: process.env.SYSTEM_ADMIN_TEST_PASSWORD!, remember: false } });
    assert.equal(response.statusCode, 200, response.body);
    return { cookie: String(response.headers["set-cookie"]).split(";")[0], "x-csrf-token": response.json<{ csrfToken: string }>().csrfToken, host: "localhost:3002", origin: "http://localhost:3002" };
  };
  const [ownerAuth, firstAuth, secondAuth, viewerAuth, adminAuth] = await Promise.all([owner, first, second, viewer, admin].map((row) => login(row.username)));
  const type = await prisma.documentTypeDefinition.create({ data: { name: `İnceleme ${suffix}`, schemas: { create: { version: 1, fields: [] } } } });
  const rule = { basis: "DOCUMENT_DATE", disposition: "REVIEW", retentionDays: 1, requiredApprovals: 2 };
  const policyResponse = await app.inject({ method: "POST", url: "/api/admin/dms/retention-policies", headers: adminAuth, payload: { name: `Review ${suffix}`, typeId: type.id, active: true, rule } });
  assert.equal(policyResponse.statusCode, 201, policyResponse.body);
  const policy = policyResponse.json<{ id: string; schema: { id: string } }>();
  const spaceResponse = await app.inject({ method: "POST", url: "/api/spaces", headers: ownerAuth, payload: { name: `Review ${suffix}`, quotaBytes: String(1024 ** 3), visibility: "PRIVATE" } });
  assert.equal(spaceResponse.statusCode, 201, spaceResponse.body);
  const spaceId = spaceResponse.json<{ id: string }>().id;
  for (const person of [first, second]) await prisma.spaceMember.create({ data: { spaceId, userId: person.id, role: "EDITOR", permissions: 67 } });
  await prisma.spaceMember.create({ data: { spaceId, userId: viewer.id, role: "VIEWER", permissions: 3 } });
  const boundary = `retreview${randomUUID()}`;
  const upload = await app.inject({ method: "POST", url: "/api/dms/documents", headers: { ...ownerAuth, "content-type": `multipart/form-data; boundary=${boundary}` }, payload: Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="spaceId"\r\n\r\n${spaceId}\r\n--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify({ title: `Review file ${suffix}`, type: type.name, documentDate: "2020-01-01" })}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="review.txt"\r\nContent-Type: text/plain\r\n\r\nPreserved review bytes\r\n--${boundary}--\r\n`) });
  assert.equal(upload.statusCode, 201, upload.body);
  const id = upload.json<{ id: string }>().id;
  await prisma.documentJob.updateMany({ where: { version: { documentId: id } }, data: { status: "READY" } });
  await prisma.documentVersion.updateMany({ where: { documentId: id }, data: { processing: "READY" } });
  await prisma.document.update({ where: { id }, data: { status: "ARCHIVED" } });
  const pinned = await app.inject({ method: "POST", url: `/api/dms/documents/${id}/retention`, headers: ownerAuth, payload: { revision: 1, schemaId: policy.schema.id, reason: "Kurum saklama bağlantısı" } });
  assert.equal(pinned.statusCode, 200, pinned.body);
  const document = await prisma.document.findUniqueOrThrow({ where: { id } }), version = await prisma.documentVersion.findUniqueOrThrow({ where: { id: document.currentVersionId! } });
  const quota = (await prisma.sharedSpace.findUniqueOrThrow({ where: { id: spaceId } })).usedBytes;
  const url = `/api/dms/documents/${id}/retention/reviews`;
  type View = { id: string; state: string; canDecide: boolean; approvalCount: number; evidence: { sha256: string; manifest: unknown; currentValidity: boolean } | null; physicalDestructionEnabled: boolean };
  const create = (clientKey = randomUUID(), reason = "Belge yaşam döngüsü değerlendirmesi", headers = ownerAuth, revision = 2) => app.inject({ method: "POST", url, headers, payload: { clientKey, revision, reason } });
  const decide = (reviewId: string, headers: typeof ownerAuth, decision = "APPROVE", reason = "Gerekçeli kurum inceleme kararı") => app.inject({ method: "POST", url: `${url}/${reviewId}/decisions`, headers, payload: { decision, reason } });
  const get = async (headers = ownerAuth) => {
    const response = await app.inject({ method: "GET", url, headers }); assert.equal(response.statusCode, 200, response.body);
    return response.json<{ reviews: View[]; canRequest: boolean }>();
  };
  assert.equal((await app.inject({ method: "GET", url })).statusCode, 401);
  assert.equal((await app.inject({ method: "GET", url, headers: adminAuth })).statusCode, 404, "Policy administrator cannot see private review history");
  assert.equal((await create(randomUUID(), undefined, viewerAuth)).statusCode, 403);
  assert.equal((await create(randomUUID(), undefined, { ...ownerAuth, "x-csrf-token": "" })).statusCode, 403);
  assert.equal((await app.inject({ method: "POST", url, headers: ownerAuth, payload: { revision: 2, clientKey: randomUUID(), reason: "Good reason", execute: true } })).statusCode, 400);
  const key = randomUUID(), firstRequest = await create(key);
  assert.equal(firstRequest.statusCode, 200, firstRequest.body);
  const review = firstRequest.json<View>();
  assert.equal((await create(key)).json<View>().id, review.id, "Ambiguous-response retry does not create duplicate requests");
  assert.equal((await create(key, "Başka gerekçe")).statusCode, 409);
  assert.equal((await create()).statusCode, 409, "Only one current open request");
  assert.equal((await decide(review.id, ownerAuth)).statusCode, 403, "Requester cannot approve self even with owner privileges");
  assert.equal((await decide(review.id, viewerAuth)).statusCode, 403);
  const role = await prisma.accessRole.create({ data: { key: `RET_REVIEW_${suffix}`, name: "Retention delegated approver fixture", clearance: 4, permissions: { create: { permission: "document.approve", scope: "ORGANIZATION" } } } });
  const delegation = await prisma.accessDelegation.create({ data: { fromUserId: first.id, toUserId: viewer.id, roleId: role.id, permissions: ["document.approve"], startsAt: new Date(Date.now() - 1000), endsAt: new Date(Date.now() + 60_000), reason: "Delegation must not become a distinct retention approver" } });
  assert.equal((await decide(review.id, viewerAuth)).statusCode, 403, "Delegated approval cannot create an independent approval principal");
  await prisma.accessDelegation.update({ where: { id: delegation.id }, data: { revokedAt: new Date() } });
  const parallel = await Promise.all([decide(review.id, firstAuth), decide(review.id, firstAuth)]);
  assert.ok(parallel.every((row) => row.statusCode === 200), parallel.map((row) => row.body).join("\n"));
  assert.ok(parallel.every((row) => row.json<View>().approvalCount === 1));
  assert.equal((await prisma.retentionReviewDecision.count({ where: { requestId: review.id } })), 1);
  assert.equal((await decide(review.id, firstAuth, "REJECT")).statusCode, 409);
  // First approval loses current authority: old stored decision cannot help a second approval.
  await prisma.spaceMember.update({ where: { spaceId_userId: { spaceId, userId: first.id } }, data: { permissions: 3 } });
  assert.equal((await get()).reviews[0].state, "INVALIDATED");
  assert.equal((await decide(review.id, secondAuth)).statusCode, 409);
  await prisma.spaceMember.update({ where: { spaceId_userId: { spaceId, userId: first.id } }, data: { permissions: 67 } });
  const failureTrigger = `review_audit_failure_${suffix}`;
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${failureTrigger}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."action" = 'RETENTION_REVIEW_EVIDENCE_CREATED' AND NEW."objectId" = '${id}' THEN RAISE EXCEPTION 'Synthetic review evidence audit failure'; END IF; RETURN NEW; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${failureTrigger}" BEFORE INSERT ON "ActivityLog" FOR EACH ROW EXECUTE FUNCTION "${failureTrigger}"()`);
  try {
    assert.equal((await decide(review.id, secondAuth)).statusCode, 500);
    assert.equal(await prisma.retentionReviewDecision.count({ where: { requestId: review.id } }), 1, "Final decision rolls back if its audit/evidence transaction fails");
    assert.equal(await prisma.retentionReviewEvidence.count({ where: { requestId: review.id } }), 0);
  } finally {
    await prisma.$executeRawUnsafe(`DROP TRIGGER "${failureTrigger}" ON "ActivityLog"`);
    await prisma.$executeRawUnsafe(`DROP FUNCTION "${failureTrigger}"()`);
  }
  const approved = await decide(review.id, secondAuth);
  assert.equal(approved.statusCode, 200, approved.body);
  const approvedView = approved.json<View>();
  assert.equal(approvedView.state, "REVIEW_APPROVED"); assert.equal(approvedView.approvalCount, 2); assert.equal(approvedView.physicalDestructionEnabled, false);
  assert.equal(approvedView.evidence!.sha256, retentionFingerprint(approvedView.evidence!.manifest));
  assert.deepEqual(Object.fromEntries(Object.entries(approvedView.evidence!.manifest as object).filter(([name]) => ["destructionPerformed", "backupDeletionPerformed", "physicalDestructionEnabled"].includes(name))), { physicalDestructionEnabled: false, destructionPerformed: false, backupDeletionPerformed: false });
  assert.ok(!approved.body.includes(version.storagePath));
  const historyDeny = await prisma.userPermissionOverride.create({ data: { userId: viewer.id, permission: "document.view_history", effect: "DENY", scope: "ORGANIZATION", reason: "Review history denial regression" } });
  try {
    const hiddenHistory = await app.inject({ method: "GET", url, headers: viewerAuth });
    assert.equal(hiddenHistory.statusCode, 403); assert.ok(!hiddenHistory.body.includes(owner.displayName));
    const visiblePin = await app.inject({ method: "GET", url: `/api/dms/documents/${id}/retention`, headers: viewerAuth });
    assert.equal(visiblePin.statusCode, 200); assert.equal(visiblePin.json<{ canViewReviews: boolean }>().canViewReviews, false);
  } finally { await prisma.userPermissionOverride.delete({ where: { id: historyDeny.id } }); }
  const persisted = await prisma.retentionReviewRequest.findUniqueOrThrow({ where: { id: review.id } });
  await assert.rejects(prisma.retentionReviewRequest.update({ where: { id: review.id }, data: { reason: "Changed reason" } }));
  await assert.rejects(prisma.retentionReviewRequest.delete({ where: { id: review.id } }));
  const decision = await prisma.retentionReviewDecision.findFirstOrThrow({ where: { requestId: review.id } });
  await assert.rejects(prisma.retentionReviewDecision.update({ where: { id: decision.id }, data: { decision: "REJECT" } }));
  const evidence = await prisma.retentionReviewEvidence.findUniqueOrThrow({ where: { requestId: review.id } });
  await assert.rejects(prisma.retentionReviewEvidence.delete({ where: { id: evidence.id } }));
  assert.equal(await prisma.activityLog.count({ where: { action: "RETENTION_REVIEW_EVIDENCE_CREATED", objectId: id } }), 1);
  // Metadata-only revision, hold, closed space, quarantine and disabled actors all invalidate old evidence.
  await prisma.document.update({ where: { id }, data: { revision: 3, notes: "New metadata" } });
  assert.equal((await get()).reviews[0].state, "INVALIDATED");
  assert.equal((await create(key)).statusCode, 409, "An old retry key cannot silently bind a new snapshot");
  await prisma.document.update({ where: { id }, data: { revision: 2, notes: "" } });
  for (const mutate of [
    async () => prisma.document.update({ where: { id }, data: { hold: true } }),
    async () => prisma.sharedSpace.update({ where: { id: spaceId }, data: { closedAt: new Date() } }),
    async () => prisma.documentVersion.update({ where: { id: version.id }, data: { malwareScan: "INFECTED" } }),
    async () => prisma.user.update({ where: { id: first.id }, data: { status: "DISABLED" } }),
    async () => prisma.user.update({ where: { id: first.id }, data: { status: "ACTIVE", deletedAt: new Date() } }),
  ]) {
    await mutate(); assert.equal((await get()).reviews[0].state, "INVALIDATED");
    await prisma.document.update({ where: { id }, data: { hold: false } }); await prisma.sharedSpace.update({ where: { id: spaceId }, data: { closedAt: null } });
    await prisma.documentVersion.update({ where: { id: version.id }, data: { malwareScan: "CLEAN" } }); await prisma.user.update({ where: { id: first.id }, data: { status: "ACTIVE", deletedAt: null } });
  }
  assert.equal((await get()).reviews[0].state, "REVIEW_APPROVED");
  const storage = await prisma.storageOperation.create({ data: { documentId: id, kind: "PUT", status: "REVIEW_REQUIRED", targetSpaceId: spaceId, targetMount: "/retention-review-fixture", storagePath: ".belge-merkezi/retention-review-fixture.txt", versionId: randomUUID(), bytes: 1n, leaseToken: randomUUID(), leaseExpiresAt: new Date(Date.now() + 60_000) } });
  try {
    assert.equal((await get()).reviews[0].state, "INVALIDATED", "Unresolved storage requires fresh recovery before review authority");
    assert.equal((await create(randomUUID(), "Storage-blocked request")).statusCode, 409);
  } finally { await prisma.storageOperation.update({ where: { id: storage.id }, data: { status: "ROLLED_BACK", completedAt: new Date() } }); }
  const routing = await prisma.dmsOutbox.create({ data: { eventName: "INTAKE_PROCESSING_COMPLETED", uniqueKey: `ret-review-${suffix}`, payload: { documentId: id }, status: "FAILED" } });
  try { assert.equal((await get()).reviews[0].state, "INVALIDATED", "Routing dead-letter is unresolved, not destruction clearance"); }
  finally { await prisma.dmsOutbox.update({ where: { id: routing.id }, data: { status: "READY", completedAt: new Date() } }); }
  assert.equal((await get()).reviews[0].state, "REVIEW_APPROVED");
  const withdrawn = await create(randomUUID(), "Yeni kurum inceleme talebi"); assert.equal(withdrawn.statusCode, 200, withdrawn.body);
  const withdrawnId = withdrawn.json<View>().id;
  assert.equal((await decide(withdrawnId, ownerAuth, "CANCEL", "Talep sahibi geri çekti")).json<View>().state, "CANCELLED");
  assert.equal((await decide(withdrawnId, secondAuth)).statusCode, 409);
  const rejected = await create(randomUUID(), "Alternatif inceleme talebi"); assert.equal(rejected.statusCode, 200, rejected.body);
  assert.equal((await decide(rejected.json<View>().id, firstAuth, "REJECT", "Kurum gereksinimi nedeniyle saklayın")).json<View>().state, "REJECTED");
  const policyUpdate = await app.inject({ method: "POST", url: `/api/admin/dms/retention-policies/${policy.id}`, headers: adminAuth, payload: { revision: 1, active: false, rule } });
  assert.equal(policyUpdate.statusCode, 200, policyUpdate.body); assert.ok((await get()).reviews.every((row) => row.state === "INVALIDATED"));
  await prisma.spaceMember.delete({ where: { spaceId_userId: { spaceId, userId: viewer.id } } });
  const hidden = await app.inject({ method: "GET", url, headers: viewerAuth }); assert.equal(hidden.statusCode, 404); assert.ok(!hidden.body.includes(owner.displayName));
  const file = await app.inject({ method: "GET", url: `/api/dms/documents/${id}/file`, headers: ownerAuth }); assert.equal(file.statusCode, 200, file.body); assert.equal(file.body, "Preserved review bytes");
  assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: spaceId } })).usedBytes, quota);
  assert.deepEqual(await prisma.documentVersion.findUniqueOrThrow({ where: { id: version.id } }), version);
  assert.deepEqual(await prisma.retentionReviewRequest.findUniqueOrThrow({ where: { id: review.id } }), persisted);
});
