import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Prisma } from "@prisma/client";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { prisma } from "../../server/lib/prisma.js";
import { pdfText } from "../support/pdf-text.js";

// Gerçek PostgreSQL ve Nextcloud gerektirir: belge yükleme, Nextcloud'a yazım, metin işleme, arama,
// onay iş akışı, sürümleme, arşiv, sistem klasörü koruması ve envanter dışa aktarma.

function cookieFrom(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  assert.ok(header, "Oturum cookie'si dönmeli.");
  return header.split(";", 1)[0];
}

type Session = { cookie: string; csrfToken: string };

function headersFor(session: Session, extra: Record<string, string> = {}) {
  return { cookie: session.cookie, "x-csrf-token": session.csrfToken, origin: "http://localhost:3002", host: "localhost:3002", ...extra };
}

/**
 * Reddedilen/başarısız istekler yanıt gönderildikten sonra (onResponse) denetim izine yazılır. Kaydın oluştuğunu
 * beklemek hem bu davranışı doğrular hem de uygulama kapanırken yarım kalan yazımı (yarış) önler.
 */
async function waitForAudit(where: Prisma.ActivityLogWhereInput) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (await prisma.activityLog.findFirst({ where, select: { id: true } })) return;
    await delay(50);
  }
  assert.fail(`Beklenen denetim kaydı oluşmadı: ${JSON.stringify(where)}`);
}

function multipart(fields: Record<string, string>, file: { name: string; content: string; type: string }) {
  const boundary = `----filehub${randomUUID().replaceAll("-", "")}`;
  const parts: string[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
  }
  parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n${file.content}\r\n--${boundary}--\r\n`);
  return { payload: Buffer.from(parts.join(""), "utf8"), contentType: `multipart/form-data; boundary=${boundary}` };
}

test("belge yaşam döngüsü: yükleme, işleme, arama, onay, sürümleme, arşiv ve sistem klasörü koruması", async (t) => {
  const adminPassword = process.env.SYSTEM_ADMIN_TEST_PASSWORD;
  assert.ok(adminPassword, "SYSTEM_ADMIN_TEST_PASSWORD gerekli.");
  const adminUsername = process.env.SYSTEM_ADMIN_TEST_USERNAME || "admin";
  const app = await buildApp(loadConfig({ ...process.env, NODE_ENV: "test" }));
  t.after(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const login = async (username: string, password: string, address: string): Promise<Session> => {
    const response = await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: address, payload: { username, password, remember: false } });
    assert.equal(response.statusCode, 200, response.body);
    return { cookie: cookieFrom(response.headers["set-cookie"]), csrfToken: response.json<{ csrfToken: string }>().csrfToken };
  };
  const admin = await login(adminUsername, adminPassword, "10.70.0.1");
  const suffix = randomUUID().slice(0, 8);
  const password = "DmsLifecycle!2026Start";

  const createUser = async (username: string, displayName: string) => {
    const response = await app.inject({ method: "POST", url: "/api/admin/users", headers: headersFor(admin), payload: { username, displayName, email: `${username}@buray.test`, password, role: "USER" } });
    assert.equal(response.statusCode, 201, response.body);
    const id = response.json<{ id: string }>().id;
    await prisma.user.update({ where: { id }, data: { mustChangePassword: false } });
    return id;
  };
  await createUser(`dms.owner.${suffix}`, "DMS Alan Sahibi");
  const reviewerId = await createUser(`dms.reviewer.${suffix}`, "DMS Onaylayan");
  const outsiderId = await createUser(`dms.outsider.${suffix}`, "DMS Dışarıdan");
  const owner = await login(`dms.owner.${suffix}`, password, "10.70.0.2");
  const reviewer = await login(`dms.reviewer.${suffix}`, password, "10.70.0.3");
  const outsider = await login(`dms.outsider.${suffix}`, password, "10.70.0.4");

  const spaceResponse = await app.inject({ method: "POST", url: "/api/spaces", headers: headersFor(owner), payload: { name: `DMS Test ${suffix}`, description: "Belge Merkezi entegrasyon testi", visibility: "PRIVATE", quotaBytes: String(2 * 1024 ** 3) } });
  assert.equal(spaceResponse.statusCode, 201, spaceResponse.body);
  const spaceId = spaceResponse.json<{ id: string }>().id;
  const addReviewer = await app.inject({ method: "POST", url: `/api/spaces/${spaceId}/members`, headers: headersFor(owner), payload: { userId: reviewerId, role: "REVIEWER" } });
  assert.equal(addReviewer.statusCode, 201, addReviewer.body);
  assert.equal(addReviewer.json<{ permissions: number }>().permissions, 1 | 2 | 64, "Onaylayan rolü görüntüleme, indirme ve onay bitlerini almalı.");

  const settings = await app.inject({ method: "GET", url: "/api/dms/settings", headers: { cookie: owner.cookie } });
  assert.equal(settings.statusCode, 200, settings.body);
  assert.ok(settings.json<{ documentTypes: string[] }>().documentTypes.includes("Kalite sertifikası"));

  // Kota rezervasyonu transaction içinde atomiktir: iki paralel 6-byte yükleme 10-byte alanı birlikte aşamaz.
  const quotaSpaceResponse = await app.inject({ method: "POST", url: "/api/spaces", headers: headersFor(owner), payload: { name: `Kota Test ${suffix}`, description: "Atomik kota testi", visibility: "PRIVATE", quotaBytes: String(1024 ** 3) } });
  assert.equal(quotaSpaceResponse.statusCode, 201, quotaSpaceResponse.body);
  const quotaSpaceId = quotaSpaceResponse.json<{ id: string }>().id;
  await prisma.sharedSpace.update({ where: { id: quotaSpaceId }, data: { quotaBytes: 10n } });
  const quotaUploads = ["A", "B"].map((label) => multipart(
    { spaceId: quotaSpaceId, metadata: JSON.stringify({ title: `Kota ${label}`, number: `KOTA-${label}-${suffix}`, type: "Diğer" }) },
    { name: `${label}.txt`, content: "123456", type: "text/plain" },
  ));
  const quotaResults = await Promise.all(quotaUploads.map((item) => app.inject({ method: "POST", url: "/api/dms/documents", headers: headersFor(owner, { "content-type": item.contentType }), payload: item.payload })));
  assert.deepEqual(quotaResults.map((response) => response.statusCode).sort(), [201, 422]);
  assert.equal(quotaResults.find((response) => response.statusCode === 422)!.json<{ error: { code: string } }>().error.code, "SPACE_QUOTA_EXCEEDED");
  const quotaSpace = await prisma.sharedSpace.findUniqueOrThrow({ where: { id: quotaSpaceId }, select: { usedBytes: true } });
  assert.equal(quotaSpace.usedBytes, 6n, "Kaybeden eşzamanlı yükleme kota sayacını artırmaz.");
  assert.equal(await prisma.document.count({ where: { spaceId: quotaSpaceId } }), 1, "Kotayı aşan yükleme belge kaydı bırakmaz.");

  const content = "Kalite sertifikası. Ray bağlantı elemanları. İSTANBUL ğüşöç.\nBelge no: TEST-500";
  const metadata = { title: "Pilot kalite sertifikası", number: `PILOT-${suffix}`, type: "Kalite sertifikası", project: "Demiryolu pilotu", company: "Örnek tedarikçi", documentDate: "2026-09-08", expiry: "2027-09-08", confidentiality: "INTERNAL", tags: "ray, kalite", notes: "Sentetik test kaydı" };
  const documentCountBeforeMalware = await prisma.document.count({ where: { spaceId } });
  const eicarUpload = multipart(
    { spaceId, metadata: JSON.stringify({ ...metadata, number: `EICAR-${suffix}` }) },
    { name: "eicar.txt", content: "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*", type: "text/plain" },
  );
  const malwareRejected = await app.inject({ method: "POST", url: "/api/dms/documents", headers: headersFor(owner, { "content-type": eicarUpload.contentType }), payload: eicarUpload.payload });
  assert.equal(malwareRejected.statusCode, 422, malwareRejected.body);
  assert.equal(malwareRejected.json<{ error: { code: string } }>().error.code, "DOCUMENT_MALWARE_DETECTED");
  assert.equal(await prisma.document.count({ where: { spaceId } }), documentCountBeforeMalware, "Zararlı dosya belge veya sürüm kaydı bırakmaz.");
  const uploadId = randomUUID();
  const upload = multipart({ spaceId, uploadId, metadata: JSON.stringify(metadata) }, { name: "pilot.txt", content, type: "text/plain" });
  const created = await app.inject({ method: "POST", url: "/api/dms/documents", headers: headersFor(owner, { "content-type": upload.contentType }), payload: upload.payload });
  assert.equal(created.statusCode, 201, created.body);
  const document = created.json<{ id: string; versionId: string; replayed: boolean }>();
  assert.equal(document.id, uploadId, "Yükleme kimliği belge kimliği olarak kullanılmalı.");

  const replay = await app.inject({ method: "POST", url: "/api/dms/documents", headers: headersFor(owner, { "content-type": upload.contentType }), payload: upload.payload });
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.json<{ replayed: boolean; id: string }>().replayed, true, "Aynı yükleme kimliği yeni kayıt açmamalı.");

  const fakePdf = multipart({ spaceId, metadata: JSON.stringify({ ...metadata, number: "BAD" }) }, { name: "fake.pdf", content: "not pdf", type: "application/pdf" });
  const mismatch = await app.inject({ method: "POST", url: "/api/dms/documents", headers: headersFor(owner, { "content-type": fakePdf.contentType }), payload: fakePdf.payload });
  assert.equal(mismatch.statusCode, 400, "İmzası uyuşmayan PDF reddedilmeli.");

  const duplicateNumber = multipart({ spaceId, metadata: JSON.stringify(metadata) }, { name: "pilot.txt", content, type: "text/plain" });
  const conflict = await app.inject({ method: "POST", url: "/api/dms/documents", headers: headersFor(owner, { "content-type": duplicateNumber.contentType }), payload: duplicateNumber.payload });
  assert.equal(conflict.statusCode, 409, "Aynı belge numarası aynı alanda yinelenemez.");

  const detail = await app.inject({ method: "GET", url: `/api/dms/documents/${document.id}`, headers: { cookie: owner.cookie } });
  assert.equal(detail.statusCode, 200, detail.body);
  const detailBody = detail.json<{ versions: Array<{ id: string; processing: string; sha256: string; storagePath?: string }>; permissions: string[] }>();
  assert.equal(detailBody.versions.length, 1);
  assert.equal(detailBody.versions[0].processing, "QUEUED");
  assert.equal(detailBody.versions[0].sha256, createHash("sha256").update(content).digest("hex"));
  assert.equal("storagePath" in detailBody.versions[0], false, "Depolama yolu API yanıtına çıkmamalı.");

  const downloaded = await app.inject({ method: "GET", url: `/api/dms/documents/${document.id}/file`, headers: { cookie: owner.cookie } });
  assert.equal(downloaded.statusCode, 200, downloaded.body);
  assert.equal(downloaded.body, content, "İndirilen baytlar orijinalle aynı olmalı.");

  const hidden = await app.inject({ method: "GET", url: `/api/spaces/${spaceId}/files?path=`, headers: { cookie: owner.cookie } });
  assert.equal(hidden.statusCode, 200, hidden.body);
  assert.ok(!hidden.json<Array<{ name: string }>>().some((entry) => entry.name === ".belge-merkezi"), "Belge Merkezi sistem klasörü dosya gezgininde görünmemeli.");
  const renameReserved = await app.inject({ method: "PATCH", url: `/api/spaces/${spaceId}/files`, headers: headersFor(owner), payload: { sourcePath: ".belge-merkezi", destinationPath: "belgeler" } });
  assert.equal(renameReserved.statusCode, 403, "Sistem klasörü dosya rotalarından değiştirilememeli.");

  const outsiderDetail = await app.inject({ method: "GET", url: `/api/dms/documents/${document.id}`, headers: { cookie: outsider.cookie } });
  assert.equal(outsiderDetail.statusCode, 404, "Erişimi olmayan kullanıcı belgenin varlığını görmemeli.");
  await waitForAudit({ userId: outsiderId, action: "REQUEST_FAILED", objectName: "GET /api/dms/documents/:id", metadata: { path: ["statusCode"], equals: 404 } });
  const outsiderList = await app.inject({ method: "GET", url: `/api/dms/documents?q=kalite`, headers: { cookie: outsider.cookie } });
  assert.equal(outsiderList.json<{ total: number }>().total, 0);

  // İlk sayfa orijinal sertifika metnidir (tür/numara önerisi için); sonraki sayfalar sentetik içerik.
  const pages = Array.from({ length: 120 }, (_, index) => ({ text: index === 0 ? content : `Kalite pilotu sayfa ${index + 1}. İstanbul ray bağlantısı. ${index === 98 ? "ozelbulgukoduZXCV" : "standart"}`, confidence: 98 }));
  const processed = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/processing`, headers: headersFor(owner), payload: { versionId: document.versionId, pages, processor: "synthetic-test" } });
  assert.equal(processed.statusCode, 200, processed.body);
  const again = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/processing`, headers: headersFor(owner), payload: { versionId: document.versionId, pages, processor: "synthetic-test" } });
  assert.equal(again.json<{ alreadyProcessed: boolean }>().alreadyProcessed, true, "Hazır sürüm ikinci kez işlenmemeli.");
  const storedPages = await app.inject({ method: "GET", url: `/api/dms/documents/${document.id}/pages`, headers: { cookie: reviewer.cookie } });
  assert.equal(storedPages.json<unknown[]>().length, 120);

  const contentSearch = await app.inject({ method: "GET", url: "/api/dms/documents?q=ozelbulgukoduZXCV", headers: { cookie: owner.cookie } });
  const hit = contentSearch.json<{ documents: Array<{ id: string; matchPage: number | null }> }>().documents.find((row) => row.id === document.id);
  assert.ok(hit, "İçerik araması belgeyi bulmalı.");
  assert.equal(hit.matchPage, 99);
  const turkishSearch = await app.inject({ method: "GET", url: "/api/dms/documents?q=ISTANBUL", headers: { cookie: owner.cookie } });
  assert.ok(turkishSearch.json<{ documents: Array<{ id: string }> }>().documents.some((row) => row.id === document.id), "Türkçe büyük/küçük harf normalizasyonu çalışmalı.");

  const suggestions = await app.inject({ method: "GET", url: `/api/dms/documents/${document.id}/suggestions`, headers: { cookie: owner.cookie } });
  assert.equal(suggestions.statusCode, 200, suggestions.body);
  assert.equal(suggestions.json<{ type: string }>().type, "Kalite sertifikası");
  assert.equal(suggestions.json<{ number: string }>().number, "TEST-500");

  const directApprove = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/decision`, headers: headersFor(reviewer), payload: { revision: 1, action: "approve" } });
  assert.equal(directApprove.statusCode, 409, "Taslak doğrudan onaylanamamalı.");
  const reviewerSubmit = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/submit`, headers: headersFor(reviewer), payload: { revision: 1 } });
  assert.equal(reviewerSubmit.statusCode, 403, "Onaylayan rolü belge düzenleyememeli.");
  const submit = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/submit`, headers: headersFor(owner), payload: { revision: 1 } });
  assert.equal(submit.statusCode, 200, submit.body);
  const lockedMetadata = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/metadata`, headers: headersFor(owner), payload: { revision: 2, metadata } });
  assert.equal(lockedMetadata.statusCode, 409, "Onaydaki belge düzenlenememeli.");
  const approve = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/decision`, headers: headersFor(reviewer), payload: { revision: 2, action: "approve" } });
  assert.equal(approve.statusCode, 200, approve.body);
  const approved = (await app.inject({ method: "GET", url: `/api/dms/documents/${document.id}`, headers: { cookie: owner.cookie } })).json<{ document: { status: string; releasedVersionId: string; publishedAt: string | null; revision: number } }>().document;
  assert.equal(approved.status, "APPROVED");
  assert.equal(approved.releasedVersionId, document.versionId);
  assert.ok(approved.publishedAt, "Onaylanan belge yayın zamanı ve yayınlanan sürümle raporlanır.");

  const metadataUpdate = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/metadata`, headers: headersFor(owner), payload: { revision: approved.revision, metadata: { ...metadata, title: "Güncellenmiş kalite sertifikası" } } });
  assert.equal(metadataUpdate.statusCode, 201, metadataUpdate.body);
  const drafted = (await app.inject({ method: "GET", url: `/api/dms/documents/${document.id}`, headers: { cookie: owner.cookie } })).json<{ document: { status: string; releasedVersionId: string; currentVersionId: string; revision: number }; versions: Array<{ id: string; processing: string; pageCount: number }> }>();
  assert.equal(drafted.document.status, "DRAFT");
  assert.equal(drafted.document.releasedVersionId, document.versionId, "Onaylı sürüm korunmalı.");
  assert.notEqual(drafted.document.currentVersionId, document.versionId);
  assert.equal(drafted.versions.length, 2);
  assert.equal(drafted.versions[0].processing, "READY", "Üstveri sürümü sayfaları devralmalı.");
  assert.equal(drafted.versions[0].pageCount, 120);
  const staleUpdate = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/metadata`, headers: headersFor(owner), payload: { revision: approved.revision, metadata } });
  assert.equal(staleUpdate.statusCode, 409, "Eski revizyon numarası üstveriyi ezememeli.");

  const concurrentUpdates = await Promise.all([
    app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/metadata`, headers: headersFor(owner), payload: { revision: drafted.document.revision, metadata: { ...metadata, title: "Eşzamanlı güncelleme A" } } }),
    app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/metadata`, headers: headersFor(owner), payload: { revision: drafted.document.revision, metadata: { ...metadata, title: "Eşzamanlı güncelleme B" } } }),
  ]);
  assert.deepEqual(concurrentUpdates.map((response) => response.statusCode).sort(), [201, 409], "Aynı revision ile başlayan iki yazımdan yalnız biri kazanır.");
  const rejectedUpdate = concurrentUpdates.find((response) => response.statusCode === 409)!;
  assert.equal(rejectedUpdate.json<{ error: { code: string } }>().error.code, "DOCUMENT_CHANGED", "Sequence yarışması numara çakışması gibi raporlanmaz.");
  assert.equal(await prisma.documentVersion.count({ where: { documentId: document.id } }), 3, "Yarışı kaybeden istek sürüm bırakmaz.");
  const afterConcurrentUpdate = (await app.inject({ method: "GET", url: `/api/dms/documents/${document.id}`, headers: { cookie: owner.cookie } })).json<{ document: { revision: number } }>();

  const newVersion = multipart({ revision: String(afterConcurrentUpdate.document.revision) }, { name: "v2.txt", content: "Yeni içerik sürümü", type: "text/plain" });
  const versionResponse = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/versions`, headers: headersFor(owner, { "content-type": newVersion.contentType }), payload: newVersion.payload });
  assert.equal(versionResponse.statusCode, 201, versionResponse.body);
  const afterVersion = (await app.inject({ method: "GET", url: `/api/dms/documents/${document.id}`, headers: { cookie: owner.cookie } })).json<{ document: { revision: number }; versions: Array<{ id: string; processing: string; sequence: number }> }>();
  assert.equal(afterVersion.versions.length, 4);
  assert.equal(afterVersion.versions[0].processing, "QUEUED");
  const originalBytes = await app.inject({ method: "GET", url: `/api/dms/documents/${document.id}/file?version=${document.versionId}`, headers: { cookie: owner.cookie } });
  assert.equal(originalBytes.body, content, "Eski sürümün baytları korunmalı.");
  const jobs = await app.inject({ method: "GET", url: "/api/dms/jobs", headers: { cookie: owner.cookie } });
  assert.ok(jobs.json<Array<{ versionId: string }>>().some((job) => job.versionId === afterVersion.versions[0].id));

  const failed = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/processing`, headers: headersFor(owner), payload: { versionId: afterVersion.versions[0].id, error: "Synthetic failure" } });
  assert.equal(failed.statusCode, 200, failed.body);
  const recovered = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/processing`, headers: headersFor(owner), payload: { versionId: afterVersion.versions[0].id, pages: [{ text: "Yeniden işlendi" }], processor: "test" } });
  assert.equal(recovered.statusCode, 200, recovered.body);

  const archive = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/archive`, headers: headersFor(owner), payload: { revision: afterVersion.document.revision } });
  assert.equal(archive.statusCode, 200, archive.body);
  const activeList = await app.inject({ method: "GET", url: `/api/dms/documents?space=${spaceId}`, headers: { cookie: owner.cookie } });
  assert.ok(!activeList.json<{ documents: Array<{ id: string }> }>().documents.some((row) => row.id === document.id));
  const archivedList = await app.inject({ method: "GET", url: `/api/dms/documents?space=${spaceId}&status=ARCHIVED`, headers: { cookie: owner.cookie } });
  assert.ok(archivedList.json<{ documents: Array<{ id: string }> }>().documents.some((row) => row.id === document.id));
  const archivedRevision = (await app.inject({ method: "GET", url: `/api/dms/documents/${document.id}`, headers: { cookie: owner.cookie } })).json<{ document: { revision: number } }>().document.revision;
  const restore = await app.inject({ method: "POST", url: `/api/dms/documents/${document.id}/restore`, headers: headersFor(owner), payload: { revision: archivedRevision } });
  assert.equal(restore.statusCode, 200, restore.body);

  const manifest = await app.inject({ method: "GET", url: "/api/dms/export", headers: { cookie: owner.cookie } });
  assert.equal(manifest.statusCode, 200, manifest.body);
  assert.equal(manifest.headers["content-type"], "application/pdf");
  const inventory = (await pdfText(manifest.rawPayload)).text;
  for (const expected of ["Buray Belge Envanteri", "PILOT-", "Kalite sertifikası", "Birim içi", "08.09.2026"]) assert.ok(inventory.includes(expected), `${expected}: ${inventory}`);
  assert.doesNotMatch(inventory, /storagePath|sha256/);

  const audit = await app.inject({ method: "GET", url: `/api/spaces/${spaceId}/activity?limit=100`, headers: { cookie: owner.cookie } });
  const actions = audit.json<{ items: Array<{ action: string }> }>().items.map((item) => item.action);
  for (const expected of ["DOCUMENT_CREATED", "DOCUMENT_PROCESSED", "DOCUMENT_SUBMITTED", "DOCUMENT_APPROVED", "DOCUMENT_METADATA_UPDATED", "DOCUMENT_VERSION_ADDED", "DOCUMENT_ARCHIVED", "DOCUMENT_RESTORED"]) {
    assert.ok(actions.includes(expected), `${expected} denetim izinde bulunmalı.`);
  }

  const removeReviewer = await app.inject({ method: "DELETE", url: `/api/spaces/${spaceId}/members/${reviewerId}`, headers: headersFor(owner) });
  assert.equal(removeReviewer.statusCode, 204);
  const revoked = await app.inject({ method: "GET", url: `/api/dms/documents/${document.id}/pages`, headers: { cookie: reviewer.cookie } });
  assert.equal(revoked.statusCode, 404, "Üyeliği kaldırılan kullanıcı belge metnine erişememeli.");
  await waitForAudit({ userId: reviewerId, action: "REQUEST_FAILED", objectName: "GET /api/dms/documents/:id/pages" });
});
