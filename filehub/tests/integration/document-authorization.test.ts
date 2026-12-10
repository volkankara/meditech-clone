import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { prisma } from "../../server/lib/prisma.js";
import { deliverDocumentNotificationsOnce } from "../../server/services/notifications.js";

// Gerçek PostgreSQL ve Nextcloud test çifti gerektirir. Belge yetkilendirme sistemini uçtan uca doğrular:
// birim bazlı roller (asistan → sorumlu → uzman → müdür), dinamik iş akışı adımları, görev ayrılığı, gizlilik
// seviyeleri, onaylı sürümün değiştirilemezliği, revizyon, iptal, istisna (DENY), vekalet, belge bazlı erişim,
// backend 403/404 kararları ve genişletilmiş denetim izi.

type Session = { cookie: string; csrfToken: string };

function cookieFrom(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  assert.ok(header, "Oturum cookie'si dönmeli.");
  return header.split(";", 1)[0];
}

function headersFor(session: Session, extra: Record<string, string> = {}) {
  return { cookie: session.cookie, "x-csrf-token": session.csrfToken, origin: "http://localhost:3002", host: "localhost:3002", ...extra };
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

test("belge yetkilendirme: hiyerarşik iş akışı, gizlilik, görev ayrılığı, vekalet, istisna ve denetim izi", async (t) => {
  const adminPassword = process.env.SYSTEM_ADMIN_TEST_PASSWORD;
  assert.ok(adminPassword, "SYSTEM_ADMIN_TEST_PASSWORD gerekli.");
  const adminUsername = process.env.SYSTEM_ADMIN_TEST_USERNAME || "admin";
  const app = await buildApp(loadConfig({ ...process.env, NODE_ENV: "test" }));
  t.after(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  let address = 20;
  const login = async (username: string, password: string): Promise<Session> => {
    const response = await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: `10.80.0.${address++}`, payload: { username, password, remember: false } });
    assert.equal(response.statusCode, 200, response.body);
    return { cookie: cookieFrom(response.headers["set-cookie"]), csrfToken: response.json<{ csrfToken: string }>().csrfToken };
  };
  const admin = await login(adminUsername, adminPassword);
  const suffix = randomUUID().slice(0, 8);
  const password = "YetkiTesti!2026Start";
  const verifyNotification = async (documentId: string, revision: number, kind: string, recipientId: string) => {
    const event = await prisma.dmsOutbox.update({ where: { uniqueKey: `notification:workflow:${documentId}:${revision}` }, data: { nextAttemptAt: new Date(0) } });
    assert.equal((event.payload as { kind: string }).kind, kind);
    for (let i = 0; i < 100 && await deliverDocumentNotificationsOnce(event.id); i++) { /* Bounded test drain. */ }
    assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: event.id } })).status, "READY");
    assert.equal(await prisma.notification.count({ where: { eventId: event.id, userId: recipientId } }), 1);
    assert.equal(await prisma.notification.count({ where: { eventId: event.id, userId: ids.yabanci } }), 0);
  };

  const createUser = async (username: string, displayName: string) => {
    const response = await app.inject({ method: "POST", url: "/api/admin/users", headers: headersFor(admin), payload: { username, displayName, email: `${username}@buray.test`, password, role: "USER" } });
    assert.equal(response.statusCode, 201, response.body);
    const id = response.json<{ id: string }>().id;
    await prisma.user.update({ where: { id }, data: { mustChangePassword: false } });
    return id;
  };
  const ids = {
    asistan: await createUser(`auth.asistan.${suffix}`, "Yetki Asistan"),
    sorumlu: await createUser(`auth.sorumlu.${suffix}`, "Yetki Sorumlu"),
    uzman: await createUser(`auth.uzman.${suffix}`, "Yetki Uzman"),
    mudur: await createUser(`auth.mudur.${suffix}`, "Yetki Müdür"),
    yabanci: await createUser(`auth.yabanci.${suffix}`, "Yetki Yabancı"),
    intakeViewer: await createUser(`auth.intake.viewer.${suffix}`, "Belge Kabul Görüntüleyicisi"),
  };
  const asistan = await login(`auth.asistan.${suffix}`, password);

  // Departman alanı: sistem yöneticisi kurar; alan organizasyon birimine bağlanır.
  const departmentName = `Yetki Birimi ${suffix}`;
  const secondDepartmentName = `Yetki Birimi İki ${suffix}`;
  const unauthorizedSetup = await app.inject({ method: "POST", url: "/api/dms/departments", headers: headersFor(asistan), payload: { names: [departmentName], quotaBytes: String(1024 ** 3) } });
  assert.equal(unauthorizedSetup.statusCode, 403, "Departman kurulumunu yalnız sistem yöneticisi yapabilir.");
  assert.equal(unauthorizedSetup.json<{ error: { code: string } }>().error.code, "SYSTEM_ADMIN_REQUIRED");
  const setup = await app.inject({ method: "POST", url: "/api/dms/departments", headers: headersFor(admin), payload: { names: [departmentName, secondDepartmentName], quotaBytes: String(1024 ** 3) } });
  assert.equal(setup.statusCode, 201, setup.body);
  const departmentSpaceId = setup.json<{ departments: Array<{ id: string }> }>().departments[0].id;
  const space = await prisma.sharedSpace.findUniqueOrThrow({ where: { id: departmentSpaceId } });
  assert.ok(space.unitId, "Departman alanı birime bağlanmalı.");
  const unitId = space.unitId!;

  // Üyelik yalnız dosya erişimi verir (VIEWER); belge yetkileri rol atamasından gelir.
  for (const userId of Object.values(ids)) {
    if (userId === ids.yabanci || userId === ids.intakeViewer) continue;
    const member = await app.inject({ method: "POST", url: `/api/spaces/${departmentSpaceId}/members`, headers: headersFor(admin), payload: { userId, role: "VIEWER" } });
    assert.equal(member.statusCode, 201, member.body);
  }
  const roleList = await app.inject({ method: "GET", url: "/api/admin/access/roles", headers: { cookie: admin.cookie } });
  assert.equal(roleList.statusCode, 200, roleList.body);
  const roles = new Map(roleList.json<Array<{ id: string; key: string }>>().map((role) => [role.key, role.id]));
  const assign = async (userId: string, roleKey: string) => {
    const response = await app.inject({ method: "POST", url: "/api/admin/access/assignments", headers: headersFor(admin), payload: { userId, roleId: roles.get(roleKey), unitId, reason: "entegrasyon testi" } });
    assert.equal(response.statusCode, 201, response.body);
    return response.json<{ id: string }>().id;
  };
  await assign(ids.asistan, "ASISTAN");
  await assign(ids.sorumlu, "SORUMLU");
  await assign(ids.uzman, "UZMAN");
  await assign(ids.mudur, "MUDUR");

  const rolePermissionForbidden = await app.inject({ method: "POST", url: "/api/admin/access/roles", headers: headersFor(admin), payload: { key: `KOTU_${suffix.toUpperCase()}`, name: "Kötü rol", permissions: [{ permission: "role.manage", scope: "ORGANIZATION" }] } });
  assert.equal(rolePermissionForbidden.statusCode, 400, "Sistem izinleri rollere atanamaz.");

  const sorumlu = await login(`auth.sorumlu.${suffix}`, password);
  const uzman = await login(`auth.uzman.${suffix}`, password);
  const mudur = await login(`auth.mudur.${suffix}`, password);
  const yabanci = await login(`auth.yabanci.${suffix}`, password);
  const intakeViewerSession = await login(`auth.intake.viewer.${suffix}`, password);

  // Kişisel alanlar: departman alanına eklenen çalışan için açılır; departmanı kuran sistem yöneticisi salt okunur denetim üyesidir.
  const adminUser = await prisma.user.findUniqueOrThrow({ where: { username: adminUsername }, select: { id: true } });
  const personalSpace = await prisma.sharedSpace.findFirstOrThrow({ where: { kind: "PERSONAL", ownerId: ids.asistan, deletedAt: null }, include: { members: true } });
  assert.equal(personalSpace.department, departmentName);
  const inspector = personalSpace.members.find((member) => member.userId === adminUser.id);
  assert.ok(inspector && inspector.role === "VIEWER", "Sistem yöneticisi kişisel alana görüntüleyici (denetim) üyesi olarak eklenir.");
  assert.equal(personalSpace.members.length, 1, "Kişisel alanda sahibi dışında yalnız denetim üyesi bulunur.");
  assert.equal((await app.inject({ method: "GET", url: `/api/spaces/${personalSpace.id}`, headers: { cookie: admin.cookie } })).statusCode, 200, "Sistem yöneticisi kişisel alanı görüntüler.");
  const inspectorAddMember = await app.inject({ method: "POST", url: `/api/spaces/${personalSpace.id}/members`, headers: headersFor(admin), payload: { userId: ids.yabanci, role: "VIEWER" } });
  assert.equal(inspectorAddMember.statusCode, 403, "Denetim üyesi kişisel alana üye ekleyemez.");
  assert.equal((await app.inject({ method: "GET", url: `/api/spaces/${personalSpace.id}`, headers: { cookie: yabanci.cookie } })).statusCode, 404, "Başka kullanıcı kişisel alanı göremez.");

  // Yükleme hedefleri: asistan üyelikte yalnız VIEWER olsa da rolüyle belge oluşturabilir.
  const targets = await app.inject({ method: "GET", url: "/api/dms/upload-targets", headers: { cookie: asistan.cookie } });
  assert.ok(targets.json<Array<{ id: string }>>().some((target) => target.id === departmentSpaceId), "Rol tabanlı belge oluşturma hedefi listelenmeli.");

  const metadata = { title: `Yetki testi belgesi ${suffix}`, number: `YT-${suffix}`, type: "Diğer", project: "Yetki", company: "", documentDate: "2026-09-11", expiry: "", confidentiality: "INTERNAL", tags: "", notes: "" };
  const upload = multipart({ spaceId: departmentSpaceId, metadata: JSON.stringify(metadata) }, { name: "yetki.txt", content: `Yetki testi ${suffix}`, type: "text/plain" });
  const created = await app.inject({ method: "POST", url: "/api/dms/documents", headers: headersFor(asistan, { "content-type": upload.contentType }), payload: upload.payload });
  assert.equal(created.statusCode, 201, created.body);
  const documentId = created.json<{ id: string }>().id;

  const detailOf = async (session: Session) => {
    const response = await app.inject({ method: "GET", url: `/api/dms/documents/${documentId}`, headers: { cookie: session.cookie } });
    return { status: response.statusCode, body: response.statusCode === 200 ? response.json<{ document: { status: string; revision: number; releasedVersionId: string | null; currentVersionId: string }; access: { actions: string[]; governed: boolean; workflow: { steps: Array<{ order: number; status: string }>; currentStep: number } } }>() : null };
  };
  const asistanDetail = await detailOf(asistan);
  assert.equal(asistanDetail.status, 200);
  assert.equal(asistanDetail.body!.access.governed, true, "Departman alanındaki belge iş akışına bağlıdır.");
  assert.ok(asistanDetail.body!.access.actions.includes("submit") && !asistanDetail.body!.access.actions.includes("approve"));
  assert.equal(asistanDetail.body!.access.workflow.steps.length, 3, "Varsayılan akış üç adımlıdır.");

  // Yabancı kullanıcı belgeyi göremez; sorumlu görür ama düzenleyemez (düzenleme yalnız kendi belgesi).
  assert.equal((await detailOf(yabanci)).status, 404);
  const sorumluBefore = await detailOf(sorumlu);
  assert.equal(sorumluBefore.status, 200);
  assert.ok(!sorumluBefore.body!.access.actions.includes("edit"));
  const sorumluEdit = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/metadata`, headers: headersFor(sorumlu), payload: { revision: 1, metadata } });
  assert.equal(sorumluEdit.statusCode, 403, "Arayüzde gizlenen düğme yetmez; backend 403 döner.");

  // Görev atama adayları: belgenin birimindeki rol sahipleri yalın rol adıyla listelenir; istek sahibi ve rolü/üyeliği olmayan yabancı listelenmez.
  const unitName = (await prisma.organizationUnit.findUniqueOrThrow({ where: { id: unitId }, select: { name: true } })).name;
  type Candidate = { id: string; roles: string[]; unit: string | null };
  const unitCandidates = await app.inject({ method: "GET", url: `/api/dms/documents/${documentId}/assignees`, headers: { cookie: mudur.cookie } });
  assert.equal(unitCandidates.statusCode, 200, unitCandidates.body);
  const unitList = unitCandidates.json<Candidate[]>();
  for (const userId of [ids.asistan, ids.sorumlu, ids.uzman]) {
    const candidate = unitList.find((entry) => entry.id === userId);
    assert.ok(candidate, "Birim rolü olan kullanıcı aday olmalı.");
    assert.equal(candidate!.unit, unitName);
    assert.ok(candidate!.roles.every((label) => !label.includes(" · ")), "Belgenin birimindeki rol birim adıyla nitelenmez.");
  }
  assert.ok(!unitList.some((entry) => entry.id === ids.mudur), "İstek sahibi kendine aday gösterilmez.");
  assert.ok(!unitList.some((entry) => entry.id === ids.yabanci), "Rolü ve üyeliği olmayan kullanıcı aday değildir.");

  // Birimi ve üyesi olmayan alandaki belge (Belge Kabul): atanınca belgeyi görebilecek birim rolü sahipleri yine listelenir ve atama kabul edilir.
  const intakeSpaceId = setup.json<{ intake: { id: string } }>().intake.id;
  const intakeUpload = multipart({ spaceId: intakeSpaceId, metadata: JSON.stringify({ ...metadata, number: `YT-K-${suffix}`, confidentiality: "TOP_SECRET" }) }, { name: "kabul.txt", content: `Kabul ${suffix}`, type: "text/plain" });
  const intakeCreated = await app.inject({ method: "POST", url: "/api/dms/documents", headers: headersFor(admin, { "content-type": intakeUpload.contentType }), payload: intakeUpload.payload });
  assert.equal(intakeCreated.statusCode, 201, intakeCreated.body);
  const intakeDocumentId = intakeCreated.json<{ id: string }>().id;
  assert.ok((await prisma.document.findUniqueOrThrow({ where: { id: intakeDocumentId }, select: { receivedAt: true } })).receivedAt, "Belge kabul olayı raporlanabilir zaman damgası taşır.");

  // Belge Kabul listesi alan üyeliğiyle yetinmez: belge gizliliği/ABAC uygulanır ve kayıt metadata'sı sızmaz.
  const intakeViewer = await app.inject({ method: "POST", url: `/api/spaces/${intakeSpaceId}/members`, headers: headersFor(admin), payload: { userId: ids.intakeViewer, role: "VIEWER" } });
  assert.equal(intakeViewer.statusCode, 201, intakeViewer.body);
  const intakeAsViewer = await app.inject({ method: "GET", url: `/api/dms/intake/${intakeSpaceId}`, headers: { cookie: intakeViewerSession.cookie } });
  assert.equal(intakeAsViewer.statusCode, 200, intakeAsViewer.body);
  assert.ok(!intakeAsViewer.json<{ documents: Array<{ id: string }> }>().documents.some((entry) => entry.id === intakeDocumentId), "Çok gizli belge intake alanı görüntüleyicisine listelenmez.");

  const visibleUpload = multipart({ spaceId: intakeSpaceId, metadata: JSON.stringify({ ...metadata, number: `YT-K-V-${suffix}`, confidentiality: "INTERNAL" }) }, { name: "gorunur-kabul.txt", content: `Görünür kabul ${suffix}`, type: "text/plain" });
  const visibleCreated = await app.inject({ method: "POST", url: "/api/dms/documents", headers: headersFor(admin, { "content-type": visibleUpload.contentType }), payload: visibleUpload.payload });
  assert.equal(visibleCreated.statusCode, 201, visibleCreated.body);
  const visibleIntakeId = visibleCreated.json<{ id: string }>().id;
  const intakeIdsFor = async (session: Session) => {
    const response = await app.inject({ method: "GET", url: `/api/dms/intake/${intakeSpaceId}`, headers: { cookie: session.cookie } });
    assert.equal(response.statusCode, 200, response.body);
    return response.json<{ documents: Array<{ id: string }> }>().documents.map((entry) => entry.id);
  };
  assert.ok((await intakeIdsFor(intakeViewerSession)).includes(visibleIntakeId), "Alan üyeliği INTERNAL belgeyi görünür kılar.");
  const foreignIntake = await app.inject({ method: "GET", url: `/api/dms/intake/${intakeSpaceId}`, headers: { cookie: yabanci.cookie } });
  assert.notEqual(foreignIntake.statusCode, 200, "Üyeliği veya rolü olmayan kullanıcı kabul envanterini açamaz.");
  const denyIntake = await app.inject({ method: "POST", url: "/api/admin/access/overrides", headers: headersFor(admin), payload: { userId: ids.intakeViewer, permission: "document.view", scope: "ORGANIZATION", effect: "DENY", reason: "Kabul görünürlüğü regresyonu" } });
  assert.equal(denyIntake.statusCode, 201, denyIntake.body);
  assert.ok(!(await intakeIdsFor(intakeViewerSession)).includes(visibleIntakeId), "DENY alan üyeliğine rağmen kimlik ve metadata'yı gizler.");
  const restoreIntake = await app.inject({ method: "DELETE", url: `/api/admin/access/overrides/${denyIntake.json<{ id: string }>().id}`, headers: headersFor(admin) });
  assert.equal(restoreIntake.statusCode, 204);
  assert.ok((await intakeIdsFor(intakeViewerSession)).includes(visibleIntakeId));
  const deletedIntake = await app.inject({ method: "DELETE", url: `/api/dms/documents/${visibleIntakeId}`, headers: headersFor(admin), payload: { revision: 1 } });
  assert.equal(deletedIntake.statusCode, 204, deletedIntake.body);
  assert.ok(!(await intakeIdsFor(admin)).includes(visibleIntakeId), "Soft-deleted kayıt alan sahibine de listelenmez.");
  assert.ok(!(await intakeIdsFor(intakeViewerSession)).includes(visibleIntakeId));

  const intakeCandidates = await app.inject({ method: "GET", url: `/api/dms/documents/${intakeDocumentId}/assignees`, headers: { cookie: admin.cookie } });
  assert.equal(intakeCandidates.statusCode, 200, intakeCandidates.body);
  const intakeList = intakeCandidates.json<Candidate[]>();
  const mudurCandidate = intakeList.find((entry) => entry.id === ids.mudur);
  assert.ok(mudurCandidate, "Birimsiz alandaki belge için birim rolü olan müdür aday olmalı.");
  assert.equal(mudurCandidate!.unit, unitName, "Aday, gruplama için rolünün birimiyle döner.");
  assert.ok(mudurCandidate!.roles.some((label) => label.endsWith(` · ${unitName}`)), "Başka birimdeki rol birim adıyla nitelenir.");
  assert.ok(!intakeList.some((entry) => entry.id === ids.yabanci), "Göremeyecek kullanıcı aday değildir.");
  const intakeAssign = await app.inject({ method: "POST", url: `/api/dms/documents/${intakeDocumentId}/assign`, headers: headersFor(admin), payload: { revision: 1, userId: ids.mudur, note: "Kabul kontrolü" } });
  assert.equal(intakeAssign.statusCode, 200, intakeAssign.body);
  assert.equal((await app.inject({ method: "GET", url: `/api/dms/documents/${intakeDocumentId}`, headers: { cookie: mudur.cookie } })).statusCode, 200, "Atanan kişi belgeyi görür.");
  const assignedList = await app.inject({ method: "GET", url: `/api/dms/documents?space=${intakeSpaceId}`, headers: { cookie: mudur.cookie } });
  assert.equal(assignedList.statusCode, 200, assignedList.body);
  assert.ok(assignedList.json<{ documents: Array<{ id: string }> }>().documents.some((entry) => entry.id === intakeDocumentId), "Atama görünürlüğü merkez listesi ile belge detayında aynıdır.");
  const inboxesFor = async (session: Session) => {
    const response = await app.inject({ method: "GET", url: "/api/dms/intake", headers: { cookie: session.cookie } });
    assert.equal(response.statusCode, 200, response.body);
    return response.json<Array<{ id: string }>>().map((entry) => entry.id);
  };
  assert.ok((await inboxesFor(mudur)).includes(intakeSpaceId), "Alan üyeliği olmayan atanmış kullanıcı kabul alanını keşfeder.");
  const unrelatedInbox = await prisma.sharedSpace.create({ data: { name: `Başka kabul ${suffix}`, kind: "INTAKE", ownerId: adminUser.id, quotaBytes: 1024n ** 3n, provisioningStatus: "ACTIVE" } });
  assert.ok(!(await inboxesFor(mudur)).includes(unrelatedInbox.id), "Bir kabul kaydının görünürlüğü diğer özel kabul alanlarına taşmaz.");
  assert.ok(!(await inboxesFor(yabanci)).includes(intakeSpaceId), "Yetkisiz kullanıcı kabul alanının kimliğini keşfedemez.");
  const assignedIntake = await app.inject({ method: "GET", url: `/api/dms/intake/${intakeSpaceId}`, headers: { cookie: mudur.cookie } });
  assert.equal(assignedIntake.statusCode, 200, assignedIntake.body);
  const scopedInbox = assignedIntake.json<{ documentOnly: boolean; canUpload: boolean; canWrite: boolean; canManage: boolean; rules: unknown[]; gmailConfigured: boolean; documents: Array<{ id: string }> }>();
  assert.equal(scopedInbox.documentOnly, true);
  assert.equal(scopedInbox.canUpload, false); assert.equal(scopedInbox.canWrite, false); assert.equal(scopedInbox.canManage, false);
  assert.deepEqual(scopedInbox.rules, []); assert.equal(scopedInbox.gmailConfigured, false);
  assert.deepEqual(scopedInbox.documents.map((entry) => entry.id), [intakeDocumentId]);
  assert.equal((await app.inject({ method: "GET", url: `/api/spaces/${intakeSpaceId}`, headers: { cookie: mudur.cookie } })).statusCode, 404, "Belge yetkisi FileHub alan yetkisine dönüşmez.");
  assert.equal(await prisma.spaceMember.count({ where: { spaceId: intakeSpaceId, userId: ids.mudur } }), 0, "Atama üyelik oluşturmaz.");
  assert.equal((await app.inject({ method: "POST", url: `/api/dms/intake/${intakeSpaceId}/route`, headers: headersFor(mudur), payload: { documentId: intakeDocumentId } })).statusCode, 404, "Kabul keşfi toplu yönlendirme yetkisi vermez.");
  const intakeDocGrant = await app.inject({ method: "POST", url: `/api/dms/documents/${intakeDocumentId}/grants`, headers: headersFor(admin), payload: { userId: ids.yabanci, permissions: ["document.view"], clearance: 5, reason: "Tek kayıt inceleme" } });
  assert.equal(intakeDocGrant.statusCode, 201, intakeDocGrant.body);
  assert.ok((await inboxesFor(yabanci)).includes(intakeSpaceId), "Doğrudan belge izni de kabul keşfinde geçerlidir.");
  assert.deepEqual(await intakeIdsFor(yabanci), [intakeDocumentId]);
  const deniedAssignment = await app.inject({ method: "POST", url: "/api/admin/access/overrides", headers: headersFor(admin), payload: { userId: ids.mudur, permission: "document.view", scope: "ORGANIZATION", effect: "DENY", reason: "Atanmış kabul erişimini engelle" } });
  assert.equal(deniedAssignment.statusCode, 201, deniedAssignment.body);
  assert.ok(!(await inboxesFor(mudur)).includes(intakeSpaceId), "DENY atanmış belgeyi keşifte de gizler.");
  assert.equal((await app.inject({ method: "GET", url: `/api/dms/intake/${intakeSpaceId}`, headers: { cookie: mudur.cookie } })).statusCode, 404);
  await app.inject({ method: "DELETE", url: `/api/admin/access/overrides/${deniedAssignment.json<{ id: string }>().id}`, headers: headersFor(admin) });
  await prisma.documentAccessGrant.update({ where: { id: intakeDocGrant.json<{ id: string }>().id }, data: { expiresAt: new Date(0) } });
  assert.ok(!(await inboxesFor(yabanci)).includes(intakeSpaceId), "Süresi dolmuş belge izni keşiften kaldırılır.");
  assert.equal((await app.inject({ method: "GET", url: `/api/dms/intake/${intakeSpaceId}`, headers: { cookie: yabanci.cookie } })).statusCode, 404);
  const intakeAssignForeign = await app.inject({ method: "POST", url: `/api/dms/documents/${intakeDocumentId}/assign`, headers: headersFor(admin), payload: { revision: 2, userId: ids.yabanci, note: "" } });
  assert.equal(intakeAssignForeign.statusCode, 422, "Listede olmayan (göremeyecek) kullanıcıya atama reddedilir.");

  // Departmanlar arası yönlendirme: uzman/müdür gerekçeyle başka departmana taşır; asistan yapamaz, gerekçesiz istek reddedilir.
  const secondDepartmentSpaceId = setup.json<{ departments: Array<{ id: string }> }>().departments[1].id;
  const secondUnitId = (await prisma.sharedSpace.findUniqueOrThrow({ where: { id: secondDepartmentSpaceId }, select: { unitId: true } })).unitId!;
  const sorumlu2Id = await createUser(`auth.sorumlu2.${suffix}`, "Yetki Sorumlu İki");
  const assignSecond = await app.inject({ method: "POST", url: "/api/admin/access/assignments", headers: headersFor(admin), payload: { userId: sorumlu2Id, roleId: roles.get("SORUMLU"), unitId: secondUnitId, reason: "entegrasyon testi" } });
  assert.equal(assignSecond.statusCode, 201, assignSecond.body);
  const sorumlu2 = await login(`auth.sorumlu2.${suffix}`, password);
  const transferContent = `Yönlendirme ${suffix}`;
  const transferMetadata = { ...metadata, number: `YT-T-${suffix}` };
  const transferUpload = multipart({ spaceId: departmentSpaceId, metadata: JSON.stringify(transferMetadata) }, { name: "yonlendir.txt", content: transferContent, type: "text/plain" });
  const transferCreated = await app.inject({ method: "POST", url: "/api/dms/documents", headers: headersFor(asistan, { "content-type": transferUpload.contentType }), payload: transferUpload.payload });
  assert.equal(transferCreated.statusCode, 201, transferCreated.body);
  const transferDocumentId = transferCreated.json<{ id: string }>().id;
  const metadataVersion = await app.inject({ method: "POST", url: `/api/dms/documents/${transferDocumentId}/metadata`, headers: headersFor(asistan), payload: { revision: 1, metadata: { ...transferMetadata, notes: "Fiziksel dosya paylaşan metadata sürümü" } } });
  assert.equal(metadataVersion.statusCode, 201, metadataVersion.body);
  const transferVersions = await prisma.documentVersion.findMany({ where: { documentId: transferDocumentId }, orderBy: { sequence: "asc" } });
  assert.equal(transferVersions.length, 2);
  assert.equal(transferVersions[0].storagePath, transferVersions[1].storagePath, "Metadata sürümü aynı fiziksel nesneyi paylaşır.");
  const transferDetail = await app.inject({ method: "GET", url: `/api/dms/documents/${transferDocumentId}`, headers: { cookie: uzman.cookie } });
  assert.equal(transferDetail.statusCode, 200, transferDetail.body);
  assert.ok(transferDetail.json<{ access: { actions: string[] } }>().access.actions.includes("transfer"), "Uzman departmana yönlendirebilir.");
  const transferTargetList = await app.inject({ method: "GET", url: `/api/dms/documents/${transferDocumentId}/transfer-targets`, headers: { cookie: uzman.cookie } });
  assert.equal(transferTargetList.statusCode, 200, transferTargetList.body);
  const transferTargetIds = transferTargetList.json<Array<{ id: string }>>().map((target) => target.id);
  assert.ok(transferTargetIds.includes(secondDepartmentSpaceId) && !transferTargetIds.includes(departmentSpaceId) && !transferTargetIds.includes(intakeSpaceId), "Hedefler diğer departman alanlarıdır; kendi alanı ve belge kabul listelenmez.");
  const asistanTransfer = await app.inject({ method: "POST", url: `/api/dms/documents/${transferDocumentId}/transfer`, headers: headersFor(asistan), payload: { revision: 2, targetSpaceId: secondDepartmentSpaceId, reason: "Yanlış departman" } });
  assert.equal(asistanTransfer.statusCode, 403, "Asistanın departmana yönlendirme izni yoktur.");
  const transferWithoutReason = await app.inject({ method: "POST", url: `/api/dms/documents/${transferDocumentId}/transfer`, headers: headersFor(uzman), payload: { revision: 2, targetSpaceId: secondDepartmentSpaceId, reason: "  " } });
  assert.equal(transferWithoutReason.statusCode, 400, "Gerekçesiz yönlendirme reddedilir.");
  const sourceBytesBeforeTransfer = (await prisma.sharedSpace.findUniqueOrThrow({ where: { id: departmentSpaceId }, select: { usedBytes: true } })).usedBytes;
  const targetBytesBeforeTransfer = (await prisma.sharedSpace.findUniqueOrThrow({ where: { id: secondDepartmentSpaceId }, select: { usedBytes: true } })).usedBytes;
  const transferReason = "Konu diğer departmanın sorumluluğunda";
  const transferred = await app.inject({ method: "POST", url: `/api/dms/documents/${transferDocumentId}/transfer`, headers: headersFor(uzman), payload: { revision: 2, targetSpaceId: secondDepartmentSpaceId, reason: transferReason } });
  assert.equal(transferred.statusCode, 200, transferred.body);
  const sourceBytesAfterTransfer = (await prisma.sharedSpace.findUniqueOrThrow({ where: { id: departmentSpaceId }, select: { usedBytes: true } })).usedBytes;
  const targetBytesAfterTransfer = (await prisma.sharedSpace.findUniqueOrThrow({ where: { id: secondDepartmentSpaceId }, select: { usedBytes: true } })).usedBytes;
  const physicalBytes = BigInt(Buffer.byteLength(transferContent));
  assert.equal(sourceBytesAfterTransfer, sourceBytesBeforeTransfer - physicalBytes, "Kaynak kotadan fiziksel dosya yalnız bir kez düşülür.");
  assert.equal(targetBytesAfterTransfer, targetBytesBeforeTransfer + physicalBytes, "Metadata sürümü hedef kotayı iki kez tüketmez.");
  const transferredRow = await prisma.document.findUniqueOrThrow({ where: { id: transferDocumentId } });
  assert.equal(transferredRow.spaceId, secondDepartmentSpaceId, "Belge hedef departmanın alanına taşınır.");
  assert.equal(transferredRow.status, "DRAFT");
  assert.equal(transferredRow.assigneeId, null);
  assert.equal(transferredRow.workflowId, null);
  assert.equal((await app.inject({ method: "GET", url: `/api/dms/documents/${transferDocumentId}`, headers: { cookie: sorumlu.cookie } })).statusCode, 404, "Kaynak departmanın sorumlusu belgeyi artık göremez.");
  const receivedDetail = await app.inject({ method: "GET", url: `/api/dms/documents/${transferDocumentId}`, headers: { cookie: sorumlu2.cookie } });
  assert.equal(receivedDetail.statusCode, 200, "Hedef departmanın sorumlusu belgeyi görür.");
  assert.ok(receivedDetail.json<{ access: { actions: string[] } }>().access.actions.includes("assign"), "Hedef departmanın sorumlusu görev atayabilir.");
  const transferDecision = await prisma.documentDecision.findFirst({ where: { documentId: transferDocumentId, action: "TRANSFER" } });
  assert.equal(transferDecision?.reason, transferReason, "Yönlendirme kararı gerekçesiyle kaydedilir.");
  const transferAudit = await prisma.activityLog.findFirst({ where: { objectId: transferDocumentId, action: "DOCUMENT_TRANSFERRED" }, orderBy: { createdAt: "desc" } });
  assert.ok(transferAudit && (transferAudit.metadata as { toSpaceId?: string; reason?: string }).toSpaceId === secondDepartmentSpaceId && (transferAudit.metadata as { reason?: string }).reason === transferReason, "Yönlendirme gerekçesiyle denetim izine yazılır.");
  assert.ok(await prisma.activityLog.findFirst({ where: { objectId: transferDocumentId, action: "DOCUMENT_TRANSFER_RECEIVED", spaceId: secondDepartmentSpaceId } }), "Hedef alanın etkinlik akışına da yazılır.");

  // Adım 1: asistan incelemeye gönderir → REVIEW. Asistan havale edemez; sorumlu havale eder → CONTROL_PENDING.
  const submit = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/submit`, headers: headersFor(asistan), payload: { revision: 1 } });
  assert.equal(submit.statusCode, 200, submit.body);
  assert.equal(submit.json<{ status: string }>().status, "REVIEW");
  await verifyNotification(documentId, 2, "REVIEW_REQUESTED", ids.sorumlu);
  const asistanForward = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/forward`, headers: headersFor(asistan), payload: { revision: 2 } });
  assert.equal(asistanForward.statusCode, 403);
  const asistanEditLocked = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/metadata`, headers: headersFor(asistan), payload: { revision: 2, metadata } });
  assert.equal(asistanEditLocked.statusCode, 409, "İncelemedeki belge düzenlenemez.");
  const opinion = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/comments`, headers: headersFor(sorumlu), payload: { body: "Uzman kontrolüne uygun.", kind: "OPINION" } });
  assert.equal(opinion.statusCode, 201, opinion.body);
  const forward = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/forward`, headers: headersFor(sorumlu), payload: { revision: 2, targetUserId: ids.uzman, reason: "Teknik kontrol için" } });
  assert.equal(forward.statusCode, 200, forward.body);
  assert.equal(forward.json<{ status: string; assigneeId: string }>().status, "CONTROL_PENDING");
  assert.equal(forward.json<{ assigneeId: string }>().assigneeId, ids.uzman);
  await verifyNotification(documentId, 3, "CONTROL_REQUESTED", ids.uzman);

  // Adım 2: kontrol yalnız uzman; sorumlu onaylayamaz; kontrol edildi ≠ onaylandı.
  const sorumluApprove = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/decision`, headers: headersFor(sorumlu), payload: { revision: 3, action: "approve" } });
  assert.equal(sorumluApprove.statusCode, 403);
  const uzmanApproveEarly = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/decision`, headers: headersFor(uzman), payload: { revision: 3, action: "approve" } });
  assert.equal(uzmanApproveEarly.statusCode, 403, "Uzmanın nihai onay izni yoktur.");
  const control = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/control`, headers: headersFor(uzman), payload: { revision: 3 } });
  assert.equal(control.statusCode, 200, control.body);
  assert.equal(control.json<{ status: string }>().status, "APPROVAL_PENDING");
  const controlled = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });
  assert.equal(controlled.status, "APPROVAL_PENDING");
  assert.equal(controlled.releasedVersionId, null, "Kontrol edildi kurumsal onay değildir; onaylı sürüm yoktur.");
  await verifyNotification(documentId, 4, "APPROVAL_REQUESTED", ids.mudur);

  // Adım 3: müdür iade eder → asistan düzeltip yeniden gönderir; akış baştan başlar.
  const returned = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/return`, headers: headersFor(mudur), payload: { revision: 4, reason: "Belge numarası eksik." } });
  assert.equal(returned.statusCode, 200, returned.body);
  assert.equal(returned.json<{ status: string; assigneeId: string }>().status, "RETURNED");
  assert.equal(returned.json<{ assigneeId: string }>().assigneeId, ids.asistan, "İade hazırlayana döner.");
  await verifyNotification(documentId, 5, "RETURNED", ids.asistan);
  const fix = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/metadata`, headers: headersFor(asistan), payload: { revision: 5, metadata: { ...metadata, notes: "Düzeltildi" } } });
  assert.equal(fix.statusCode, 201, fix.body);
  const resubmit = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/submit`, headers: headersFor(asistan), payload: { revision: 6 } });
  assert.equal(resubmit.statusCode, 200, resubmit.body);
  assert.equal(resubmit.json<{ status: string }>().status, "REVIEW");
  const forward2 = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/forward`, headers: headersFor(uzman), payload: { revision: 7 } });
  assert.equal(forward2.statusCode, 200, forward2.body);
  const control2 = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/control`, headers: headersFor(uzman), payload: { revision: 8 } });
  assert.equal(control2.statusCode, 200, control2.body);

  // Görev ayrılığı: hazırlayan (asistan) müdür rolü alsa bile kendi belgesini onaylayamaz.
  const asistanAsManager = await assign(ids.asistan, "MUDUR");
  const sodBlocked = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/decision`, headers: headersFor(asistan), payload: { revision: 9, action: "approve" } });
  assert.equal(sodBlocked.statusCode, 403, sodBlocked.body);
  assert.equal(sodBlocked.json<{ error: { code: string } }>().error.code, "SEPARATION_OF_DUTIES");
  const revokeExtra = await app.inject({ method: "DELETE", url: `/api/admin/access/assignments/${asistanAsManager}`, headers: headersFor(admin) });
  assert.equal(revokeExtra.statusCode, 204);

  // DENY istisnası: müdürün onay izni geçici olarak kapatılır, kaldırılınca geri gelir.
  const deny = await app.inject({ method: "POST", url: "/api/admin/access/overrides", headers: headersFor(admin), payload: { userId: ids.mudur, permission: "document.approve", scope: "UNIT", effect: "DENY", unitId, reason: "Soruşturma süresince" } });
  assert.equal(deny.statusCode, 201, deny.body);
  const deniedApprove = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/decision`, headers: headersFor(mudur), payload: { revision: 9, action: "approve" } });
  assert.equal(deniedApprove.statusCode, 403, "Ret istisnası rol iznini geçersiz kılar.");
  const undeny = await app.inject({ method: "DELETE", url: `/api/admin/access/overrides/${deny.json<{ id: string }>().id}`, headers: headersFor(admin) });
  assert.equal(undeny.statusCode, 204);

  // Vekalet: müdür yetkisini uzmana devreder; uzman vekaleten onaylar, denetim izinde asıl yetkili görünür.
  const delegation = await app.inject({ method: "POST", url: "/api/access/delegations", headers: headersFor(mudur), payload: { toUserId: ids.uzman, roleId: roles.get("MUDUR"), unitId, startsAt: new Date(Date.now() - 60_000).toISOString(), endsAt: new Date(Date.now() + 3_600_000).toISOString(), reason: "Yıllık izin" } });
  assert.equal(delegation.statusCode, 201, delegation.body);
  const delegatedApprove = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/decision`, headers: headersFor(uzman), payload: { revision: 9, action: "approve" } });
  assert.equal(delegatedApprove.statusCode, 200, delegatedApprove.body);
  assert.equal(delegatedApprove.json<{ status: string }>().status, "APPROVED");
  await verifyNotification(documentId, 10, "APPROVED", ids.asistan);
  const approvedRow = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });
  assert.equal(approvedRow.releasedVersionId, approvedRow.currentVersionId, "Onaylı sürüm bağlanmalı.");
  const approvalAudit = await prisma.activityLog.findFirst({ where: { objectId: documentId, action: "DOCUMENT_APPROVED" }, orderBy: { createdAt: "desc" } });
  assert.ok(approvalAudit, "Onay denetim izine yazılmalı.");
  assert.equal(approvalAudit!.onBehalfOfUserId, ids.mudur, "Vekaleten yapılan işlemde asıl yetkili görünür.");
  assert.match(approvalAudit!.actorRole ?? "", /vekaleten/i);
  assert.equal(approvalAudit!.previousStatus, "APPROVAL_PENDING");
  assert.equal(approvalAudit!.nextStatus, "APPROVED");
  assert.equal(typeof approvalAudit!.documentVersion, "number");
  const revokeDelegation = await app.inject({ method: "DELETE", url: `/api/access/delegations/${delegation.json<{ id: string }>().id}`, headers: headersFor(mudur) });
  assert.equal(revokeDelegation.statusCode, 204);
  const afterRevoke = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/decision`, headers: headersFor(uzman), payload: { revision: 10, action: "reject", reason: "x" } });
  assert.notEqual(afterRevoke.statusCode, 200, "Vekalet bitince yetki düşer.");

  // Onaylı belge değiştirilemez: müdür dahi doğrudan düzenleyemez; revizyon yeni sürüm açar ve eski sürüm korunur.
  const approvedRevision = (await detailOf(mudur)).body!.document.revision;
  const directEdit = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/metadata`, headers: headersFor(mudur), payload: { revision: approvedRevision, metadata } });
  assert.equal(directEdit.statusCode, 409, "Onaylı sürüm doğrudan değiştirilemez.");
  const revise = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/revise`, headers: headersFor(mudur), payload: { revision: approvedRevision, reason: "Yeni tedarikçi bilgisi" } });
  assert.equal(revise.statusCode, 201, revise.body);
  const revised = (await detailOf(mudur)).body!;
  assert.equal(revised.document.status, "IN_REVISION");
  assert.equal(revised.document.releasedVersionId, approvedRow.currentVersionId, "Onaylı sürüm geçmiş kayıt olarak korunur.");
  assert.notEqual(revised.document.currentVersionId, approvedRow.currentVersionId);
  const versions = await prisma.documentVersion.count({ where: { documentId } });
  assert.ok(versions >= 3, "Eski sürümler kaybolmaz.");

  // Belge erişimi yönetme: uzmanın rolünde bu izin yoktur.
  const uzmanGrant = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/grants`, headers: headersFor(uzman), payload: { userId: ids.yabanci, permissions: ["document.view"], clearance: 3, reason: "Denetim" } });
  assert.equal(uzmanGrant.statusCode, 403, "Uzmanın belge erişimi yönetme izni yoktur.");

  // Gizlilik: hazırlayan belgeyi ÇOK GİZLİ yapar → sorumlu ve uzman (yetki 3) ile müdür (yetki 4) göremez; hazırlayan görür.
  const revisionBeforeSecret = (await detailOf(asistan)).body!.document.revision;
  const secret = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/metadata`, headers: headersFor(asistan), payload: { revision: revisionBeforeSecret, metadata: { ...metadata, confidentiality: "TOP_SECRET" } } });
  assert.equal(secret.statusCode, 201, secret.body);
  assert.equal((await detailOf(sorumlu)).status, 404, "Kısıtlı yetki gizli belgeyi göremez.");
  assert.equal((await detailOf(uzman)).status, 404, "Uzman yetkisi (3) çok gizli belge için yetmez.");
  assert.equal((await detailOf(mudur)).status, 404, "Müdür yetkisi (4) çok gizli (5) için yetmez.");
  const sorumluList = await app.inject({ method: "GET", url: `/api/dms/documents?space=${departmentSpaceId}&status=IN_REVISION`, headers: { cookie: sorumlu.cookie } });
  assert.ok(!sorumluList.json<{ documents: Array<{ id: string }> }>().documents.some((row) => row.id === documentId), "Liste de gizlilik süzgecinden geçer.");
  assert.equal((await detailOf(asistan)).status, 200, "Hazırlayan kendi belgesini görmeye devam eder.");
  const revisionBeforeBack = (await detailOf(asistan)).body!.document.revision;
  const back = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/metadata`, headers: headersFor(asistan), payload: { revision: revisionBeforeBack, metadata: { ...metadata, confidentiality: "CONFIDENTIAL" } } });
  assert.equal(back.statusCode, 201, back.body);
  assert.equal((await detailOf(mudur)).status, 200, "Gizli (4) belgeyi müdür görür.");
  assert.equal((await detailOf(sorumlu)).status, 404, "Sorumlu gizli belgeyi göremez.");
  assert.equal((await detailOf(uzman)).status, 404, "Uzman gizli belgeyi göremez.");
  const grantByManager = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/grants`, headers: headersFor(mudur), payload: { userId: ids.yabanci, permissions: ["document.view", "document.download"], clearance: 5, reason: "Denetim" } });
  assert.equal(grantByManager.statusCode, 201, grantByManager.body);
  const outsiderView = await detailOf(yabanci);
  assert.equal(outsiderView.status, 200, "Belge bazlı özel erişim belgeyi açar.");
  assert.ok(outsiderView.body!.access.actions.includes("download") && !outsiderView.body!.access.actions.includes("edit"));

  // Sistem yöneticisi belge içeriğine örtük erişim kazanmaz; yetki yönetimi ise yalnız ona açıktır.
  const adminAsSpaceOwner = await detailOf(admin);
  assert.equal(adminAsSpaceOwner.status, 200, "Alan sahibi olan yönetici eski üyelik kuralıyla görür.");
  const managerRoleAdmin = await app.inject({ method: "GET", url: "/api/admin/access/roles", headers: { cookie: mudur.cookie } });
  assert.equal(managerRoleAdmin.statusCode, 403, "Müdür rol yönetimine erişemez.");

  // İptal: müdür revizyondaki belgeyi iptal eder (yumuşak); fiziksel kayıt kalır, arşivlenebilir.
  const cancelRevision = (await detailOf(mudur)).body!.document.revision;
  const cancel = await app.inject({ method: "POST", url: `/api/dms/documents/${documentId}/cancel`, headers: headersFor(mudur), payload: { revision: cancelRevision, reason: "Süreç kapatıldı" } });
  assert.equal(cancel.statusCode, 200, cancel.body);
  const cancelledRow = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });
  assert.equal(cancelledRow.status, "CANCELLED");
  assert.ok(cancelledRow.cancelledAt && cancelledRow.deletedAt === null);

  // Taslak silme: yalnız iş akışına girmemiş kendi taslağı; yumuşak silme.
  const draftUpload = multipart({ spaceId: departmentSpaceId, metadata: JSON.stringify({ ...metadata, number: `YT-D-${suffix}` }) }, { name: "taslak.txt", content: `Taslak ${suffix}`, type: "text/plain" });
  const draft = await app.inject({ method: "POST", url: "/api/dms/documents", headers: headersFor(asistan, { "content-type": draftUpload.contentType }), payload: draftUpload.payload });
  assert.equal(draft.statusCode, 201, draft.body);
  const draftId = draft.json<{ id: string }>().id;
  const sorumluDelete = await app.inject({ method: "DELETE", url: `/api/dms/documents/${draftId}`, headers: headersFor(sorumlu), payload: { revision: 1 } });
  assert.equal(sorumluDelete.statusCode, 403, "Başkasının taslağı silinemez.");
  const asistanDelete = await app.inject({ method: "DELETE", url: `/api/dms/documents/${draftId}`, headers: headersFor(asistan), payload: { revision: 1 } });
  assert.equal(asistanDelete.statusCode, 204, asistanDelete.body);
  const deletedRow = await prisma.document.findUniqueOrThrow({ where: { id: draftId } });
  assert.ok(deletedRow.deletedAt, "Silme yumuşaktır; kayıt korunur.");
  assert.equal((await app.inject({ method: "GET", url: `/api/dms/documents/${draftId}`, headers: { cookie: asistan.cookie } })).statusCode, 404);

  // Denetim izi CSV dışa aktarımı yeni sütunları içerir.
  const csv = await app.inject({ method: "GET", url: `/api/admin/activity/export?limit=50&spaceId=${departmentSpaceId}`, headers: { cookie: admin.cookie } });
  assert.equal(csv.statusCode, 200, csv.body);
  assert.match(csv.body.split("\n")[0], /"rol","ortak_alan".*"belge_surumu","onceki_durum","yeni_durum","gerekce","vekalet_veren_id"/);
  const denied = await prisma.activityLog.findFirst({ where: { userId: ids.asistan, action: "REQUEST_DENIED", objectName: "POST /api/dms/documents/:id/forward" }, orderBy: { createdAt: "desc" } });
  assert.ok(denied, "Yetkisiz istek reddi denetim izine yazılmalı.");
});
