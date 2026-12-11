import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from 'node:path';
import { readFile } from "node:fs/promises";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { prisma } from "../../server/lib/prisma.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";

const credentialsPath = process.env.FILEHUB_LOCAL_HOME ? path.join(process.env.FILEHUB_LOCAL_HOME, "test-persona-credentials.json") : new URL("../../.local/test-persona-credentials.json", import.meta.url);

type Session = { cookie: string; csrfToken: string };

const expectedSpaces: Record<string, string[]> = {
  "ayse.yilmaz": ["Ankara Hızlı Tren Projesi", "Genel Paylaşım", "Kalite Belgeleri"],
  "mehmet.kaya": ["Ankara Hızlı Tren Projesi", "Genel Paylaşım", "Kalite Belgeleri", "Saha Operasyonları"],
  "elif.demir": ["Genel Paylaşım", "Kalite Belgeleri", "Satın Alma ve Sözleşmeler"],
  "can.arslan": ["Finans Raporları", "Genel Paylaşım", "Kalite Belgeleri", "Satın Alma ve Sözleşmeler"],
  "zeynep.celik": ["Genel Paylaşım", "Kalite Belgeleri", "İK Gizli"],
  "burak.sahin": ["Ankara Hızlı Tren Projesi", "Genel Paylaşım", "Kalite Belgeleri"],
  "selin.oz": ["Ankara Hızlı Tren Projesi", "Genel Paylaşım", "Kalite Belgeleri", "Satın Alma ve Sözleşmeler", "Yönetim Kurulu"],
  "emre.akin": ["Genel Paylaşım", "Kalite Belgeleri", "Saha Operasyonları"],
  "deniz.koc": ["Finans Raporları", "Genel Paylaşım", "Kalite Belgeleri", "Yönetim Kurulu"],
  "gokce.acar": ["Genel Paylaşım", "Kalite Belgeleri", "Saha Operasyonları"],
};

function cookieFrom(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  assert.ok(header, "Oturum cookie'si dönmeli.");
  return header.split(";", 1)[0];
}

test("10 gerçek kullanıcı alan görünürlüğü ve owner-only yönetim matrisi", async (t) => {
  const config = loadConfig({ ...process.env, NODE_ENV: "test" });
  const app = await buildApp(config);
  t.after(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const health = await app.inject({ method: "GET", url: "/healthz" });
  assert.equal(health.statusCode, 200);
  assert.match(String(health.headers["content-security-policy"]), /default-src 'none'/);
  assert.equal(health.headers["cache-control"], "no-store");
  assert.ok(health.headers["x-request-id"]);

  const credentials = JSON.parse(await readFile(credentialsPath, "utf8")) as Record<string, string>;
  const sessions = new Map<string, Session>();
  let address = 10;
  const project = await prisma.sharedSpace.findFirstOrThrow({ where: { name: "Ankara Hızlı Tren Projesi", deletedAt: null } });
  const temporaryUser = await prisma.user.findUniqueOrThrow({ where: { username: "gokce.acar" } });
  await prisma.spaceMember.deleteMany({ where: { spaceId: project.id, userId: temporaryUser.id } });

  for (const [username, expected] of Object.entries(expectedSpaces)) {
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      remoteAddress: `10.40.0.${address++}`,
      payload: { username, password: credentials[username], remember: false },
    });
    assert.equal(login.statusCode, 200, `${username} gerçek parolasıyla giriş yapabilmeli: ${login.body}`);
    const body = login.json<{ csrfToken: string }>();
    const session = { cookie: cookieFrom(login.headers["set-cookie"]), csrfToken: body.csrfToken };
    sessions.set(username, session);

    const list = await app.inject({ method: "GET", url: "/api/spaces", headers: { cookie: session.cookie } });
    assert.equal(list.statusCode, 200);
    const names = list.json<Array<{ name: string }>>().map((space) => space.name).sort((a, b) => a.localeCompare(b, "tr"));
    assert.deepEqual(names, [...expected].sort((a, b) => a.localeCompare(b, "tr")), `${username} yalnız beklenen alanları görmeli.`);
  }

  const field = await prisma.sharedSpace.findFirstOrThrow({ where: { name: "Saha Operasyonları", deletedAt: null } });
  const managerSession = sessions.get("emre.akin")!;
  const ownerSession = sessions.get("mehmet.kaya")!;

  const managerMembers = await app.inject({
    method: "GET",
    url: `/api/spaces/${field.id}/members`,
    headers: { cookie: managerSession.cookie },
  });
  assert.equal(managerMembers.statusCode, 403, "MANAGER içerik rolü üyeleri yönetememeli.");
  assert.match(managerMembers.json<{ error: { message: string } }>().error.message, /yalnızca alan sahibi/i);

  const ownerMembers = await app.inject({
    method: "GET",
    url: `/api/spaces/${field.id}/members`,
    headers: { cookie: ownerSession.cookie },
  });
  assert.equal(ownerMembers.statusCode, 200, "Alan sahibi üyeleri listeleyebilmeli.");

  const ayseSession = sessions.get("ayse.yilmaz")!;
  const editorSession = sessions.get("burak.sahin")!;
  const mutationHeaders = (session: Session) => ({
    cookie: session.cookie,
    "x-csrf-token": session.csrfToken,
    origin: "http://localhost:3002",
    host: "localhost:3002",
  });

  const add = await app.inject({
    method: "POST",
    url: `/api/spaces/${project.id}/members`,
    headers: mutationHeaders(ayseSession),
    payload: { userId: temporaryUser.id, role: "VIEWER" },
  });
  assert.equal(add.statusCode, 201, add.body);

  const duplicateAdd = await app.inject({
    method: "POST",
    url: `/api/spaces/${project.id}/members`,
    headers: mutationHeaders(ayseSession),
    payload: { userId: temporaryUser.id, role: "VIEWER" },
  });
  assert.equal(duplicateAdd.statusCode, 200, "Yinelenen üyelik ikinci satır yerine idempotent güncelleme olmalı.");
  assert.equal(await prisma.spaceMember.count({ where: { spaceId: project.id, userId: temporaryUser.id } }), 1);

  const zeroPermission = await app.inject({
    method: "PATCH",
    url: `/api/spaces/${project.id}/members/${temporaryUser.id}`,
    headers: mutationHeaders(ayseSession),
    payload: { role: "CUSTOM", permissions: 0 },
  });
  assert.equal(zeroPermission.statusCode, 422, "Görüntüleme izni olmayan özel rol reddedilmeli.");

  const update = await app.inject({
    method: "PATCH",
    url: `/api/spaces/${project.id}/members/${temporaryUser.id}`,
    headers: mutationHeaders(ayseSession),
    payload: { role: "EDITOR" },
  });
  assert.equal(update.statusCode, 200, update.body);
  assert.equal(update.json<{ role: string }>().role, "EDITOR");

  const editorCannotManage = await app.inject({
    method: "PATCH",
    url: `/api/spaces/${project.id}/members/${temporaryUser.id}`,
    headers: mutationHeaders(editorSession),
    payload: { role: "VIEWER" },
  });
  assert.equal(editorCannotManage.statusCode, 403, "EDITOR başka bir üyenin rolünü değiştirememeli.");

  const remove = await app.inject({
    method: "DELETE",
    url: `/api/spaces/${project.id}/members/${temporaryUser.id}`,
    headers: mutationHeaders(ayseSession),
  });
  assert.equal(remove.statusCode, 204, remove.body);

  const noLongerVisible = await app.inject({
    method: "GET",
    url: `/api/spaces/${project.id}`,
    headers: { cookie: sessions.get("gokce.acar")!.cookie },
  });
  assert.equal(noLongerVisible.statusCode, 404, "Üyelik kaldırıldığında özel alan erişimi anında bitmeli.");

  const activity = await app.inject({ method: "GET", url: `/api/spaces/${project.id}/activity?limit=20`, headers: { cookie: ayseSession.cookie } });
  assert.equal(activity.statusCode, 200, activity.body);
  const actions = activity.json<{ items: Array<{ action: string }> }>().items.map((item) => item.action);
  assert.ok(actions.includes("SPACE_MEMBER_ADDED"));
  assert.ok(actions.includes("SPACE_MEMBER_UPDATED"));
  assert.ok(actions.includes("SPACE_MEMBER_REMOVED"));

  const usage = await app.inject({ method: "GET", url: `/api/spaces/${project.id}/usage`, headers: { cookie: ayseSession.cookie } });
  assert.equal(usage.statusCode, 200, usage.body);
  assert.match(usage.json<{ usedBytes: string }>().usedBytes, /^\d+$/);
  const detailSummary = await app.inject({ method: "GET", url: `/api/spaces/${project.id}`, headers: { cookie: ayseSession.cookie } });
  assert.equal(detailSummary.statusCode, 200);
  assert.ok(detailSummary.json<{ activityCount30d: number }>().activityCount30d > 0, "Detay özeti son 30 gün işlem sayısını taşımalı.");
  const quotaAllocationRejected = await app.inject({ method: "PATCH", url: `/api/spaces/${project.id}`, headers: mutationHeaders(ayseSession), payload: { quotaBytes: String(49 * 1024 ** 3) } });
  assert.equal(quotaAllocationRejected.statusCode, 422, "Alan kotası sahibin toplam kullanıcı kotasını aşamamalı.");
  assert.ok(quotaAllocationRejected.json<{ error: { fields?: { quotaBytes?: string[] } } }>().error.fields?.quotaBytes?.length);

  const firstActivityPage = await app.inject({ method: "GET", url: `/api/spaces/${project.id}/activity?limit=5`, headers: { cookie: ayseSession.cookie } });
  const firstActivityBody = firstActivityPage.json<{ items: Array<{ id: string; createdAt: string }>; nextCursor: string | null }>();
  assert.equal(firstActivityBody.items.length, 5);
  assert.ok(firstActivityBody.nextCursor);
  const secondActivityPage = await app.inject({ method: "GET", url: `/api/spaces/${project.id}/activity?limit=5&cursor=${firstActivityBody.nextCursor}`, headers: { cookie: ayseSession.cookie } });
  const secondActivityBody = secondActivityPage.json<{ items: Array<{ id: string; createdAt: string }> }>();
  assert.equal(new Set([...firstActivityBody.items, ...secondActivityBody.items].map((item) => item.id)).size, firstActivityBody.items.length + secondActivityBody.items.length, "Cursor sayfaları kayıt tekrarlamamalı.");

  const viewerSession = sessions.get("selin.oz")!;
  const contributorSession = sessions.get("mehmet.kaya")!;
  for (const session of [viewerSession, contributorSession, editorSession]) {
    const listFiles = await app.inject({ method: "GET", url: `/api/spaces/${project.id}/files?path=`, headers: { cookie: session.cookie } });
    assert.equal(listFiles.statusCode, 200, "Tüm alan rolleri dosya listesini görebilmeli.");
  }
  const roleFolder = `qa-role-${Date.now()}`;
  const renamedRoleFolder = `${roleFolder}-renamed`;
  const viewerCannotCreate = await app.inject({ method: "POST", url: `/api/spaces/${project.id}/folders`, headers: mutationHeaders(viewerSession), payload: { path: roleFolder } });
  assert.equal(viewerCannotCreate.statusCode, 403, "VIEWER klasör oluşturamamalı.");
  const contributorCreates = await app.inject({ method: "POST", url: `/api/spaces/${project.id}/folders`, headers: mutationHeaders(contributorSession), payload: { path: roleFolder } });
  assert.equal(contributorCreates.statusCode, 201, contributorCreates.body);
  const contributorCannotRename = await app.inject({ method: "PATCH", url: `/api/spaces/${project.id}/files`, headers: mutationHeaders(contributorSession), payload: { sourcePath: roleFolder, destinationPath: renamedRoleFolder } });
  assert.equal(contributorCannotRename.statusCode, 403, "CONTRIBUTOR mevcut içeriği yeniden adlandıramamalı.");
  const editorRenames = await app.inject({ method: "PATCH", url: `/api/spaces/${project.id}/files`, headers: mutationHeaders(editorSession), payload: { sourcePath: roleFolder, destinationPath: renamedRoleFolder } });
  assert.equal(editorRenames.statusCode, 204, editorRenames.body);
  const contributorCannotDelete = await app.inject({ method: "DELETE", url: `/api/spaces/${project.id}/files`, headers: mutationHeaders(contributorSession), payload: { path: renamedRoleFolder } });
  assert.equal(contributorCannotDelete.statusCode, 403, "CONTRIBUTOR mevcut içeriği silememeli.");
  const editorDeletes = await app.inject({ method: "DELETE", url: `/api/spaces/${project.id}/files`, headers: mutationHeaders(editorSession), payload: { path: renamedRoleFolder } });
  assert.equal(editorDeletes.statusCode, 204, editorDeletes.body);
  const traversalRejected = await app.inject({ method: "POST", url: `/api/spaces/${project.id}/folders`, headers: mutationHeaders(ayseSession), payload: { path: "../kaçış" } });
  assert.equal(traversalRejected.statusCode, 400);
  const executableNameRejected = await app.inject({ method: "POST", url: `/api/spaces/${project.id}/folders`, headers: mutationHeaders(ayseSession), payload: { path: "zararli.exe" } });
  assert.equal(executableNameRejected.statusCode, 400);

  const uploadPayload = Buffer.from("Buray File Hub gerçek parçalı yükleme entegrasyon testi.\n", "utf8");
  const uploadName = `qa-upload-${Date.now()}.txt`;
  const uploadFingerprint = createHash("sha256").update(uploadPayload).digest("hex");
  const contributorUser = await prisma.user.findUniqueOrThrow({ where: { username: "mehmet.kaya" } });
  await prisma.uploadSession.updateMany({ where: { userId: contributorUser.id, filename: { startsWith: "qa-" }, status: { in: ["PENDING", "UPLOADING", "PAUSED"] } }, data: { status: "CANCELLED" } });
  const zeroByteRejected = await app.inject({ method: "POST", url: "/api/uploads", headers: mutationHeaders(contributorSession), payload: { spaceId: project.id, directory: "", filename: "zero.txt", fileSize: "0", lastModified: String(Date.now()), fingerprint: uploadFingerprint, conflictStrategy: "FAIL" } });
  assert.equal(zeroByteRejected.statusCode, 400);
  const longNameRejected = await app.inject({ method: "POST", url: "/api/uploads", headers: mutationHeaders(contributorSession), payload: { spaceId: project.id, directory: "", filename: `${"a".repeat(252)}.txt`, fileSize: "1", lastModified: String(Date.now()), fingerprint: uploadFingerprint, conflictStrategy: "FAIL" } });
  assert.equal(longNameRejected.statusCode, 400, "255 karakter sınırını aşan dosya adı reddedilmeli.");
  const oversizedRejected = await app.inject({ method: "POST", url: "/api/uploads", headers: mutationHeaders(contributorSession), payload: { spaceId: project.id, directory: "", filename: "too-large.bin", fileSize: String(11 * 1024 ** 3), lastModified: String(Date.now()), fingerprint: uploadFingerprint, conflictStrategy: "FAIL" } });
  assert.equal(oversizedRejected.statusCode, 413, "Sistem dosya boyutu sınırı aşılınca 413 dönmeli.");
  const board = await prisma.sharedSpace.findFirstOrThrow({ where: { name: "Yönetim Kurulu", deletedAt: null } });
  const quotaRejected = await app.inject({ method: "POST", url: "/api/uploads", headers: mutationHeaders(sessions.get("deniz.koc")!), payload: { spaceId: board.id, directory: "", filename: "quota-overflow.bin", fileSize: String(4 * 1024 ** 3), lastModified: String(Date.now()), fingerprint: uploadFingerprint, conflictStrategy: "FAIL" } });
  assert.equal(quotaRejected.statusCode, 422, "Ortak alan kotasını aşan yükleme başlamamalı.");
  const createUpload = await app.inject({ method: "POST", url: "/api/uploads", headers: mutationHeaders(contributorSession), payload: { spaceId: project.id, directory: "", filename: uploadName, fileSize: String(uploadPayload.length), lastModified: String(Date.now()), fingerprint: uploadFingerprint, conflictStrategy: "FAIL" } });
  assert.equal(createUpload.statusCode, 201, createUpload.body);
  const upload = createUpload.json<{ id: string; nextChunk: number; uploadedBytes: string }>();
  assert.equal(upload.nextChunk, 1);
  assert.equal(upload.uploadedBytes, "0");
  const pauseUpload = await app.inject({ method: "POST", url: `/api/uploads/${upload.id}/pause`, headers: mutationHeaders(contributorSession) });
  assert.equal(pauseUpload.statusCode, 200, pauseUpload.body);
  const resumeUpload = await app.inject({ method: "POST", url: `/api/uploads/${upload.id}/resume`, headers: mutationHeaders(contributorSession) });
  assert.equal(resumeUpload.statusCode, 200, resumeUpload.body);
  const putChunk = await app.inject({ method: "PUT", url: `/api/uploads/${upload.id}/chunks/1`, headers: { ...mutationHeaders(contributorSession), "content-type": "application/octet-stream", "content-length": String(uploadPayload.length) }, payload: uploadPayload });
  assert.equal(putChunk.statusCode, 200, putChunk.body);
  assert.equal(putChunk.json<{ uploadedBytes: string }>().uploadedBytes, String(uploadPayload.length));
  const completeUpload = await app.inject({ method: "POST", url: `/api/uploads/${upload.id}/complete`, headers: mutationHeaders(contributorSession) });
  assert.equal(completeUpload.statusCode, 204, completeUpload.body);
  const viewerDownload = await app.inject({ method: "GET", url: `/api/spaces/${project.id}/files/download?path=${encodeURIComponent(uploadName)}`, headers: { cookie: viewerSession.cookie } });
  assert.equal(viewerDownload.statusCode, 200, viewerDownload.body);
  assert.deepEqual(viewerDownload.rawPayload, uploadPayload);
  const contributorCannotArchive = await app.inject({ method: "POST", url: `/api/spaces/${project.id}/archives`, headers: mutationHeaders(contributorSession) });
  assert.equal(contributorCannotArchive.statusCode, 403, "Ortak alan arşivini yalnız alan sahibi isteyebilmeli.");
  const archiveRequested = await app.inject({ method: "POST", url: `/api/spaces/${project.id}/archives`, headers: mutationHeaders(ayseSession) });
  assert.equal(archiveRequested.statusCode, 202, archiveRequested.body);
  const archiveId = archiveRequested.json<{ id: string }>().id;
  const duplicateArchive = await app.inject({ method: "POST", url: `/api/spaces/${project.id}/archives`, headers: mutationHeaders(ayseSession) });
  assert.equal(duplicateArchive.statusCode, 409, "Aynı alan için ikinci aktif arşiv işi oluşturulmamalı.");
  let archiveStatus = "QUEUED";
  for (let attempt = 0; attempt < 120 && !["READY", "FAILED"].includes(archiveStatus); attempt += 1) {
    await delay(100);
    archiveStatus = (await prisma.archiveJob.findUniqueOrThrow({ where: { id: archiveId }, select: { status: true } })).status;
  }
  assert.equal(archiveStatus, "READY", "Gerçek Nextcloud içeriği ZIP arşivine dönüştürülmeli.");
  const archiveList = await app.inject({ method: "GET", url: "/api/archives?limit=100", headers: { cookie: ayseSession.cookie } });
  assert.equal(archiveList.statusCode, 200, archiveList.body);
  assert.ok(archiveList.json<Array<{ id: string; progress: number; sizeBytes: string | null }>>().some((item) => item.id === archiveId && item.progress === 100 && Number(item.sizeBytes) > 0));
  const archiveDownload = await app.inject({ method: "GET", url: `/api/archives/${archiveId}/download`, headers: { cookie: ayseSession.cookie } });
  assert.equal(archiveDownload.statusCode, 200, archiveDownload.body);
  assert.equal(archiveDownload.rawPayload.subarray(0, 2).toString("ascii"), "PK", "İndirilen paket gerçek bir ZIP olmalı.");
  const cancelReadyArchive = await app.inject({ method: "DELETE", url: `/api/archives/${archiveId}`, headers: mutationHeaders(ayseSession) });
  assert.equal(cancelReadyArchive.statusCode, 204, cancelReadyArchive.body);
  assert.equal((await prisma.archiveJob.findUniqueOrThrow({ where: { id: archiveId } })).status, "CANCELLED");
  const duplicateUpload = await app.inject({ method: "POST", url: "/api/uploads", headers: mutationHeaders(contributorSession), payload: { spaceId: project.id, directory: "", filename: uploadName, fileSize: String(uploadPayload.length), lastModified: String(Date.now()), fingerprint: uploadFingerprint, conflictStrategy: "FAIL" } });
  assert.equal(duplicateUpload.statusCode, 409, "Aynı adla ikinci yükleme açıkça çakışma üretmeli.");
  const cancelName = `qa-cancel-${Date.now()}.txt`;
  const cancelUploadCreated = await app.inject({ method: "POST", url: "/api/uploads", headers: mutationHeaders(contributorSession), payload: { spaceId: project.id, directory: "", filename: cancelName, fileSize: String(uploadPayload.length), lastModified: String(Date.now()), fingerprint: createHash("sha256").update(cancelName).digest("hex"), conflictStrategy: "FAIL" } });
  assert.equal(cancelUploadCreated.statusCode, 201, cancelUploadCreated.body);
  const cancelUpload = await app.inject({ method: "DELETE", url: `/api/uploads/${cancelUploadCreated.json<{ id: string }>().id}`, headers: mutationHeaders(contributorSession) });
  assert.equal(cancelUpload.statusCode, 204, cancelUpload.body);
  const concurrencyPrefix = `qa-limit-${Date.now()}`;
  await prisma.uploadSession.createMany({ data: [1, 2, 3].map((index) => ({
    userId: contributorUser.id,
    spaceId: project.id,
    targetPath: `${concurrencyPrefix}-${index}.txt`,
    filename: `${concurrencyPrefix}-${index}.txt`,
    fileSize: 1n,
    lastModified: BigInt(Date.now()),
    fingerprint: createHash("sha256").update(`${concurrencyPrefix}-${index}`).digest("hex"),
    nextcloudUploadId: `${concurrencyPrefix}-${index}`,
    status: "UPLOADING" as const,
    expiresAt: new Date(Date.now() + 60_000),
  })) });
  const concurrencyRejected = await app.inject({ method: "POST", url: "/api/uploads", headers: mutationHeaders(contributorSession), payload: { spaceId: project.id, directory: "", filename: `${concurrencyPrefix}-blocked.txt`, fileSize: "1", lastModified: String(Date.now()), fingerprint: createHash("sha256").update(`${concurrencyPrefix}-blocked`).digest("hex"), conflictStrategy: "FAIL" } });
  assert.equal(concurrencyRejected.statusCode, 429, "Eşzamanlı yükleme politikası aşıldığında eyleme dönük 429 dönmeli.");
  assert.match(concurrencyRejected.json<{ error: { message: string } }>().error.message, /en fazla 3 yükleme/i);
  await prisma.uploadSession.updateMany({ where: { nextcloudUploadId: { startsWith: concurrencyPrefix } }, data: { status: "CANCELLED" } });
  const deleteUploadedFile = await app.inject({ method: "DELETE", url: `/api/spaces/${project.id}/files`, headers: mutationHeaders(editorSession), payload: { path: uploadName } });
  assert.equal(deleteUploadedFile.statusCode, 204, deleteUploadedFile.body);
  const uploadActivity = await app.inject({ method: "GET", url: `/api/spaces/${project.id}/activity?limit=100`, headers: { cookie: ayseSession.cookie } });
  const uploadActions = uploadActivity.json<{ items: Array<{ action: string }> }>().items.map((item) => item.action);
  for (const action of ["UPLOAD_STARTED", "UPLOAD_PAUSED", "UPLOAD_RESUMED", "UPLOAD_CHUNK_ACCEPTED", "FILE_UPLOADED", "FILE_DOWNLOADED", "UPLOAD_CANCELLED", "ARCHIVE_REQUESTED", "ARCHIVE_PROCESSING", "ARCHIVE_READY", "ARCHIVE_DOWNLOADED", "ARCHIVE_CANCELLED"]) assert.ok(uploadActions.includes(action), `${action} audit kaydı bulunmalı.`);

  const editorCannotShare = await app.inject({ method: "POST", url: `/api/spaces/${project.id}/public-shares`, headers: mutationHeaders(editorSession), payload: { path: "", allowDownload: true, allowUpload: false } });
  assert.equal(editorCannotShare.statusCode, 403, "EDITOR dış paylaşım oluşturamamalı.");
  const expiredShareRejected = await app.inject({ method: "POST", url: `/api/spaces/${field.id}/public-shares`, headers: mutationHeaders(managerSession), payload: { path: "", expiresOn: "2020-01-01", allowDownload: true, allowUpload: false } });
  assert.equal(expiredShareRejected.statusCode, 400);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const managerShare = await app.inject({ method: "POST", url: `/api/spaces/${field.id}/public-shares`, headers: mutationHeaders(managerSession), payload: { path: "", password: "QaShare!2026Secure", expiresOn: tomorrow, allowDownload: true, allowUpload: false } });
  assert.equal(managerShare.statusCode, 201, managerShare.body);
  const managerShareBody = managerShare.json<{ id: string; url: string }>();
  assert.match(managerShareBody.url, /^https?:\/\//);
  const shareRecord = await prisma.publicShare.findUniqueOrThrow({ where: { id: managerShareBody.id } });
  assert.equal(shareRecord.passwordRequired, true);
  assert.equal(shareRecord.allowUpload, false);
  const revokeManagerShare = await app.inject({ method: "DELETE", url: `/api/spaces/${field.id}/public-shares/${managerShareBody.id}`, headers: mutationHeaders(managerSession) });
  assert.equal(revokeManagerShare.statusCode, 204, revokeManagerShare.body);
  assert.equal((await prisma.publicShare.findUniqueOrThrow({ where: { id: managerShareBody.id } })).status, "REVOKED");

  const ayseForRecovery = await prisma.user.findUniqueOrThrow({ where: { username: "ayse.yilmaz" } });
  const recoverySpace = await prisma.sharedSpace.create({
    data: { ownerId: ayseForRecovery.id, name: `QA Provisioning Recovery ${Date.now()}`, visibility: "PRIVATE", quotaBytes: 1024n ** 3n, provisioningStatus: "FAILED", provisioningError: "QA_SIMULATED" },
  });
  const recoveryList = await app.inject({ method: "GET", url: "/api/spaces", headers: { cookie: ayseSession.cookie } });
  assert.ok(recoveryList.json<Array<{ id: string; provisioningStatus: string }>>().some((space) => space.id === recoverySpace.id && space.provisioningStatus === "FAILED"), "Başarısız provisioning yalnız sahibin kurtarma listesinde görünmeli.");
  const nonOwnerRecovery = await app.inject({ method: "POST", url: `/api/spaces/${recoverySpace.id}/reconcile`, headers: mutationHeaders(contributorSession) });
  assert.equal(nonOwnerRecovery.statusCode, 403);
  const recovery = await app.inject({ method: "POST", url: `/api/spaces/${recoverySpace.id}/reconcile`, headers: mutationHeaders(ayseSession) });
  assert.equal(recovery.statusCode, 200, recovery.body);
  let recoveredRecord = await prisma.sharedSpace.findUniqueOrThrow({ where: { id: recoverySpace.id } });
  assert.equal(recoveredRecord.provisioningStatus, "ACTIVE");
  assert.ok(recoveredRecord.nextcloudFolderId && recoveredRecord.nextcloudMountPoint);
  await prisma.sharedSpace.update({ where: { id: recoverySpace.id }, data: { provisioningStatus: "FAILED", provisioningError: "QA_RETRY_EXISTING" } });
  const idempotentRecovery = await app.inject({ method: "POST", url: `/api/spaces/${recoverySpace.id}/reconcile`, headers: mutationHeaders(ayseSession) });
  assert.equal(idempotentRecovery.statusCode, 200, "Mevcut deterministik Group Folder ile recovery idempotent olmalı.");
  recoveredRecord = await prisma.sharedSpace.findUniqueOrThrow({ where: { id: recoverySpace.id } });
  assert.equal(recoveredRecord.provisioningStatus, "ACTIVE");
  const nextcloud = new NextcloudClient(config);
  await nextcloud.deleteGroupFolder(recoveredRecord.nextcloudFolderId!);
  await prisma.sharedSpace.update({ where: { id: recoverySpace.id }, data: { deletedAt: new Date(), provisioningStatus: "DELETING" } });

  const transferToGokce = await app.inject({
    method: "POST",
    url: `/api/spaces/${project.id}/transfer-owner`,
    headers: mutationHeaders(ayseSession),
    payload: { userId: temporaryUser.id },
  });
  assert.equal(transferToGokce.statusCode, 200, transferToGokce.body);
  const formerOwnerCannotManage = await app.inject({ method: "GET", url: `/api/spaces/${project.id}/members`, headers: { cookie: ayseSession.cookie } });
  assert.equal(formerOwnerCannotManage.statusCode, 403);

  const ayse = await prisma.user.findUniqueOrThrow({ where: { username: "ayse.yilmaz" } });
  const transferBack = await app.inject({
    method: "POST",
    url: `/api/spaces/${project.id}/transfer-owner`,
    headers: mutationHeaders(sessions.get("gokce.acar")!),
    payload: { userId: ayse.id },
  });
  assert.equal(transferBack.statusCode, 200, transferBack.body);
  const cleanupMembership = await app.inject({
    method: "DELETE",
    url: `/api/spaces/${project.id}/members/${temporaryUser.id}`,
    headers: mutationHeaders(ayseSession),
  });
  assert.equal(cleanupMembership.statusCode, 204, cleanupMembership.body);

  const close = await app.inject({ method: "POST", url: `/api/spaces/${project.id}/close`, headers: mutationHeaders(ayseSession) });
  assert.equal(close.statusCode, 200, close.body);
  const memberListWhileClosed = await app.inject({ method: "GET", url: "/api/spaces", headers: { cookie: editorSession.cookie } });
  assert.ok(!memberListWhileClosed.json<Array<{ id: string }>>().some((space) => space.id === project.id), "Kapalı alan üyelerin listesinden kalkmalı.");
  const memberDirectWhileClosed = await app.inject({ method: "GET", url: `/api/spaces/${project.id}`, headers: { cookie: editorSession.cookie } });
  assert.equal(memberDirectWhileClosed.statusCode, 404, "Kapalı alan üye tarafından doğrudan açılamamalı.");
  const ownerListWhileClosed = await app.inject({ method: "GET", url: "/api/spaces", headers: { cookie: ayseSession.cookie } });
  assert.ok(ownerListWhileClosed.json<Array<{ id: string; closedAt?: string }>>().some((space) => space.id === project.id && space.closedAt), "Alan sahibi kapalı alanı yeniden açabilmek için listede görmeli.");
  const closedUsage = await app.inject({ method: "GET", url: `/api/spaces/${project.id}/usage`, headers: { cookie: ayseSession.cookie } });
  assert.equal(closedUsage.statusCode, 409, "Kapalı alanda içerik ve depolama işlemleri engellenmeli.");

  const reopen = await app.inject({ method: "POST", url: `/api/spaces/${project.id}/reopen`, headers: mutationHeaders(ayseSession) });
  assert.equal(reopen.statusCode, 200, reopen.body);
  const memberAfterReopen = await app.inject({ method: "GET", url: `/api/spaces/${project.id}`, headers: { cookie: editorSession.cookie } });
  assert.equal(memberAfterReopen.statusCode, 200, "Yeniden açılan alanın mevcut üyelikleri geri çalışmalı.");
  const lifecycleActivity = await app.inject({ method: "GET", url: `/api/spaces/${project.id}/activity?limit=20`, headers: { cookie: ayseSession.cookie } });
  const lifecycleActions = lifecycleActivity.json<{ items: Array<{ action: string }> }>().items.map((item) => item.action);
  assert.ok(lifecycleActions.includes("SPACE_CLOSED"));
  assert.ok(lifecycleActions.includes("SPACE_REOPENED"));
});

test("SYSTEM_ADMIN özel alan içeriğine örtük erişim kazanmaz", async (t) => {
  const password = process.env.SYSTEM_ADMIN_TEST_PASSWORD;
  assert.ok(password, "SYSTEM_ADMIN_TEST_PASSWORD entegrasyon testi için sağlanmalı.");
  const adminUsername = process.env.SYSTEM_ADMIN_TEST_USERNAME || "admin";
  const config = loadConfig({ ...process.env, NODE_ENV: "test" });
  const app = await buildApp(config);
  t.after(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const login = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    remoteAddress: "10.50.0.1",
    payload: { username: adminUsername, password, remember: false },
  });
  assert.equal(login.statusCode, 200, login.body);
  assert.equal(login.json<{ user: { role: string } }>().user.role, "SYSTEM_ADMIN");
  const session = cookieFrom(login.headers["set-cookie"]);

  const privateSpace = await prisma.sharedSpace.findFirstOrThrow({ where: { name: "İK Gizli", deletedAt: null } });
  const detail = await app.inject({ method: "GET", url: `/api/spaces/${privateSpace.id}`, headers: { cookie: session } });
  assert.equal(detail.statusCode, 404, "Sistem yöneticisi üye/sahip olmadığı özel alanı açamamalı.");

  const list = await app.inject({ method: "GET", url: "/api/spaces", headers: { cookie: session } });
  const names = list.json<Array<{ name: string }>>().map((space) => space.name).sort((a, b) => a.localeCompare(b, "tr"));
  assert.ok(names.includes("Genel Paylaşım") && names.includes("Kalite Belgeleri"), "Sistem yöneticisi şirket içi alanları normal kullanıcı kuralıyla görebilmeli.");
  assert.ok(!names.includes("İK Gizli") && !names.includes("Finans Raporları"), "Sistem yöneticisi özel alanlara örtük erişim kazanmamalı.");
});
