import assert from "node:assert/strict";
import test from "node:test";
import { defaultRoles, type PermissionKey, type Scope } from "../../server/access/catalog.js";
import { allowedActions, canSee, evaluate, findGrant, type DocumentContext, type Grant, type Subject } from "../../server/access/policy.js";
import { legacyGrants } from "../../server/access/subject.js";
import { RolePermissions } from "../../server/lib/permissions.js";

// Yetki motoru saf fonksiyonlardan oluşur: rol + birim + gizlilik + durum + sahiplik birlikte değerlendirilir.

const hukuk = "unit-hukuk";
const finans = "unit-finans";
const hukukTeam = "unit-hukuk-sozlesme";

function roleGrants(roleKey: string, unitId: string | null, clearance?: number): Grant[] {
  const role = defaultRoles.find((entry) => entry.key === roleKey)!;
  return role.permissions.map(([permission, scope]) => ({ permission, scope, unitIds: unitId ? [unitId] : null, clearance: clearance ?? role.clearance, source: "role" as const, roleKey, roleName: role.name }));
}

function subject(userId: string, grants: Grant[], denials: Subject["denials"] = []): Subject {
  return { userId, isSystemAdmin: false, grants, denials };
}

function doc(overrides: Partial<DocumentContext> = {}): DocumentContext {
  return {
    id: "doc-1",
    spaceId: "space-hukuk",
    createdById: "asistan",
    assigneeId: null,
    status: "DRAFT",
    confidentiality: "INTERNAL",
    unitId: hukuk,
    unitPath: [hukuk],
    governed: true,
    hold: false,
    closedSpace: false,
    deleted: false,
    ...overrides,
  };
}

test("varsayılan karar rettir: izinsiz kullanıcı belgeyi göremez ve hiçbir işlem yapamaz", () => {
  const nobody = subject("yabanci", []);
  assert.equal(canSee(nobody, doc()).allowed, false);
  assert.deepEqual(allowedActions(nobody, doc()), []);
});

test("asistan kendi taslağını düzenleyip gönderebilir, başkasının taslağına dokunamaz, onay veremez", () => {
  const asistan = subject("asistan", roleGrants("ASISTAN", hukuk));
  const own = doc();
  const actions = allowedActions(asistan, own);
  assert.ok(actions.includes("edit") && actions.includes("submit") && actions.includes("delete") && actions.includes("comment"));
  assert.ok(!actions.includes("approve") && !actions.includes("forward") && !actions.includes("cancel") && !actions.includes("control"));
  const other = doc({ createdById: "uzman" });
  assert.equal(canSee(asistan, other).allowed, false, "Asistan atanmamış başka belgeyi göremez.");
  const assigned = doc({ createdById: "uzman", assigneeId: "asistan" });
  assert.equal(canSee(asistan, assigned).allowed, true, "Kendisine atanan belgeyi görür.");
  assert.equal(evaluate(asistan, assigned, "edit").allowed, false, "Atanan belgeyi düzenleyemez (düzenleme yalnız kendi belgesi).");
});

test("hiyerarşi: sorumlu havale eder ama onaylayamaz, uzman kontrol eder, müdür onaylar", () => {
  const sorumlu = subject("sorumlu", roleGrants("SORUMLU", hukuk));
  const uzman = subject("uzman", roleGrants("UZMAN", hukuk));
  const mudur = subject("mudur", roleGrants("MUDUR", hukuk));
  const inReview = doc({ status: "REVIEW" });
  assert.ok(allowedActions(sorumlu, inReview).includes("forward"));
  assert.ok(allowedActions(sorumlu, inReview).includes("return"));
  assert.ok(!allowedActions(sorumlu, doc({ status: "APPROVAL_PENDING" })).includes("approve"), "Sorumluya nihai onay verilmez.");
  const controlPending = doc({ status: "CONTROL_PENDING" });
  assert.ok(allowedActions(uzman, controlPending).includes("control"));
  assert.ok(!allowedActions(uzman, doc({ status: "APPROVAL_PENDING" })).includes("approve"), "Kontrol edildi kurumsal onay değildir.");
  const approvalPending = doc({ status: "APPROVAL_PENDING" });
  assert.ok(allowedActions(mudur, approvalPending).includes("approve") && allowedActions(mudur, approvalPending).includes("reject"));
  assert.ok(!allowedActions(mudur, approvalPending).includes("edit"), "Onay bekleyen belge düzenlenemez.");
});

test("onaylı belge yönetilen akışta değiştirilemez; yalnız revizyon açılır, eski tek adımlı alanda taslak açılabilir", () => {
  const mudur = subject("mudur", roleGrants("MUDUR", hukuk));
  const approved = doc({ status: "APPROVED", createdById: "uzman" });
  const actions = allowedActions(mudur, approved);
  assert.ok(!actions.includes("edit"), "Yönetilen belgede onaylı sürüm doğrudan düzenlenemez.");
  assert.ok(actions.includes("revise") && actions.includes("archive"));
  assert.ok(!actions.includes("delete") && !actions.includes("cancel"));
  const legacyOwner = subject("owner", legacyGrants("owner", [{ id: "space-proje", ownerId: "owner", visibility: "PRIVATE", memberPermissions: null }]));
  const legacyApproved = doc({ spaceId: "space-proje", unitId: null, unitPath: [], governed: false, status: "APPROVED", createdById: "owner" });
  assert.ok(allowedActions(legacyOwner, legacyApproved).includes("edit"), "Birimsiz alanda onaylı belge düzenlenince yeni taslak açılır (eski davranış).");
});

test("gizlilik: rol yetkisi seviyeyi karşılamıyorsa belge görünmez; gizli için ayrıca gizli belge izni gerekir", () => {
  const asistan = subject("asistan", roleGrants("ASISTAN", hukuk));
  const sorumlu = subject("sorumlu", roleGrants("SORUMLU", hukuk));
  const mudur = subject("mudur", roleGrants("MUDUR", hukuk));
  const restricted = doc({ createdById: "uzman", confidentiality: "RESTRICTED", assigneeId: null });
  assert.equal(canSee(asistan, doc({ createdById: "uzman", assigneeId: "asistan", confidentiality: "RESTRICTED" })).allowed, true, "Atanan kişi belgeyi seviyeden bağımsız görür.");
  assert.equal(canSee(sorumlu, restricted).allowed, true);
  const confidential = doc({ createdById: "uzman", confidentiality: "CONFIDENTIAL" });
  assert.equal(canSee(sorumlu, confidential).allowed, false, "Sorumlu (yetki 3) gizli belgeyi göremez.");
  assert.equal(canSee(mudur, confidential).allowed, true, "Müdür (yetki 4 + gizli belge izni) görür.");
  const topSecret = doc({ createdById: "uzman", confidentiality: "TOP_SECRET" });
  assert.equal(canSee(mudur, topSecret).allowed, false, "Çok gizli için yetki 5 gerekir.");
  const grantHolder = subject("denetci", [{ permission: "document.view", scope: "DOCUMENT", unitIds: null, documentId: "doc-1", clearance: 5, source: "grant" }, { permission: "document.view_confidential", scope: "DOCUMENT", unitIds: null, documentId: "doc-1", clearance: 5, source: "grant" }]);
  assert.equal(canSee(grantHolder, topSecret).allowed, true, "Belge bazlı özel erişim çok gizli belgeyi açar.");
  assert.equal(canSee(grantHolder, doc({ id: "doc-2", createdById: "uzman" })).allowed, false, "Belge bazlı erişim başka belgeye taşınmaz.");
});

test("birim sınırı: başka birimin müdürü gizli belgeyi göremez, kurum geneli atama görür", () => {
  const finansMudur = subject("finans-mudur", roleGrants("MUDUR", finans));
  const hukukDoc = doc({ createdById: "uzman", confidentiality: "CONFIDENTIAL" });
  assert.equal(canSee(finansMudur, hukukDoc).allowed, false, "Satın alma/finans müdürü yalnız müdür olduğu için başka birimin gizli belgesini göremez.");
  const denetci = subject("denetci", roleGrants("MUDUR", null));
  assert.equal(canSee(denetci, hukukDoc).allowed, true, "Kurum geneli rol ataması tüm birimleri kapsar.");
  const teamGrant: Grant[] = [{ permission: "document.view", scope: "TEAM", unitIds: [hukukTeam], clearance: 2, source: "role" }];
  const teamMember = subject("ekip", teamGrant);
  assert.equal(canSee(teamMember, doc({ createdById: "uzman", unitId: hukukTeam, unitPath: [hukukTeam, hukuk] })).allowed, true);
  assert.equal(canSee(teamMember, doc({ createdById: "uzman", unitId: hukuk, unitPath: [hukuk] })).allowed, false, "Ekip kapsamı üst birimin belgelerini kapsamaz.");
  const unitOnParent = subject("hukuk-uzman", roleGrants("UZMAN", hukuk));
  assert.equal(canSee(unitOnParent, doc({ createdById: "x", unitId: hukukTeam, unitPath: [hukukTeam, hukuk] })).allowed, true, "Birim kapsamı alt birimleri kapsar.");
});

test("DENY istisnası rol iznini geçersiz kılar; ALLOW istisnası izin ekler", () => {
  const denied = subject("sorumlu", roleGrants("SORUMLU", hukuk), [{ permission: "document.forward", scope: "UNIT", unitIds: [hukuk] }]);
  assert.ok(!allowedActions(denied, doc({ status: "REVIEW" })).includes("forward"));
  assert.ok(allowedActions(denied, doc({ status: "REVIEW" })).includes("return"), "Ret yalnız belirtilen izni kapatır.");
  const extra: Grant = { permission: "document.approve", scope: "UNIT", unitIds: [hukuk], clearance: 3, source: "override" };
  const allowed = subject("sorumlu", [...roleGrants("SORUMLU", hukuk), extra]);
  assert.ok(allowedActions(allowed, doc({ status: "APPROVAL_PENDING", createdById: "uzman" })).includes("approve"));
});

test("kapalı alan ve saklama kilidi: yalnız okuma işlemleri kalır", () => {
  const mudur = subject("mudur", roleGrants("MUDUR", hukuk));
  const closed = doc({ closedSpace: true, createdById: "uzman" });
  const actions = allowedActions(mudur, closed);
  assert.ok(actions.includes("view") && actions.includes("download") && actions.includes("comment"));
  assert.ok(!actions.includes("edit") && !actions.includes("submit") && !actions.includes("cancel"));
  const held = doc({ hold: true, status: "APPROVED", createdById: "uzman" });
  assert.equal(evaluate(mudur, held, "archive").allowed, false);
  assert.equal(evaluate(mudur, held, "revise").allowed, true);
  assert.equal(evaluate(mudur, held, "manage_relations").allowed, false);
});

test("relation management reuses edit permission without rewriting approved content; deny and state gates remain", () => {
  const editor = subject("uzman", roleGrants("UZMAN", hukuk));
  const approved = doc({ status: "APPROVED", createdById: "other" });
  assert.equal(evaluate(editor, approved, "edit").allowed, false);
  assert.equal(evaluate(editor, approved, "manage_relations").allowed, true);
  for (const state of ["REVIEW", "APPROVAL_PENDING", "ARCHIVED", "CANCELLED"] as const) assert.equal(evaluate(editor, doc({ status: state }), "manage_relations").allowed, false);
  assert.equal(evaluate(editor, doc({ closedSpace: true }), "manage_relations").allowed, false);
  const denied = subject("uzman", roleGrants("UZMAN", hukuk), [{ permission: "document.edit", scope: "UNIT", unitIds: [hukuk] }]);
  assert.equal(evaluate(denied, approved, "manage_relations").allowed, false);
});

test("eski alan izinleri belge izinlerine eşlenir: onaylayan üye onaylar ama düzenleyemez", () => {
  const reviewer = subject("reviewer", legacyGrants("reviewer", [{ id: "space-proje", ownerId: "owner", visibility: "PRIVATE", memberPermissions: RolePermissions.REVIEWER }]));
  const legacyDoc = doc({ spaceId: "space-proje", unitId: null, unitPath: [], governed: false, status: "APPROVAL_PENDING", createdById: "owner" });
  assert.ok(allowedActions(reviewer, legacyDoc).includes("approve"));
  assert.ok(!allowedActions(reviewer, legacyDoc).includes("edit"));
  assert.equal(findGrant(reviewer, legacyDoc, "document.submit"), null, "Onaylayan rolü belgeyi iş akışına gönderemez.");
  const outsider = subject("outsider", legacyGrants("outsider", [{ id: "space-proje", ownerId: "owner", visibility: "PRIVATE", memberPermissions: null }]));
  assert.equal(canSee(outsider, legacyDoc).allowed, false);
  const publicViewer = subject("viewer", legacyGrants("viewer", [{ id: "space-proje", ownerId: "owner", visibility: "COMPANY_PUBLIC", memberPermissions: null }]));
  assert.equal(canSee(publicViewer, legacyDoc).allowed, true, "Şirket geneline açık alan görüntülenir.");
  assert.equal(canSee(publicViewer, { ...legacyDoc, confidentiality: "RESTRICTED" }).allowed, false, "Şirket geneli görünürlük kısıtlı belgeyi açmaz.");
});

test("varsayılan rol matrisi prompt tablosuyla uyumludur", () => {
  const has = (roleKey: string, permission: PermissionKey, scope?: Scope) => {
    const role = defaultRoles.find((entry) => entry.key === roleKey)!;
    const entry = role.permissions.find(([key]) => key === permission);
    return Boolean(entry) && (!scope || entry![1] === scope);
  };
  assert.ok(has("ASISTAN", "document.create") && has("ASISTAN", "document.submit", "OWN") && !has("ASISTAN", "document.forward") && !has("ASISTAN", "document.approve"));
  assert.ok(has("SORUMLU", "document.forward") && has("SORUMLU", "document.assign") && has("SORUMLU", "document.return") && !has("SORUMLU", "document.approve") && !has("SORUMLU", "document.control"));
  assert.ok(has("UZMAN", "document.control") && has("UZMAN", "document.review") && !has("UZMAN", "document.approve") && !has("UZMAN", "document.cancel"));
  assert.ok(has("MUDUR", "document.approve") && has("MUDUR", "document.reject") && has("MUDUR", "document.cancel") && has("MUDUR", "document.view_confidential"));
  assert.ok(has("UZMAN", "document.transfer", "UNIT") && has("MUDUR", "document.transfer", "UNIT") && !has("SORUMLU", "document.transfer") && !has("ASISTAN", "document.transfer"), "Departmana yönlendirme yalnız uzman ve müdürdedir.");
  for (const role of defaultRoles) {
    assert.ok(!role.permissions.some(([key]) => key === "user.manage" || key === "role.manage"), `${role.key} sistem izinlerini taşımamalı.`);
  }
});
