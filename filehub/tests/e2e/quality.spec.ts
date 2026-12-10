import { randomUUID } from "node:crypto";
import { enqueueQualityDeadlines } from "../../server/services/quality-deadlines";
import type { Browser, Page, PlaywrightWorkerArgs } from "@playwright/test";
import { adminCredentials, apiClient, createReadyUser, createSpace, expect, expectLoggedIn, loginViaUi, test, textFile, uniqueSuffix, type ApiClient } from "./support";

async function fixtures(playwright: PlaywrightWorkerArgs["playwright"]) {
  const baseURL = String(test.info().project.use.baseURL);
  const suffix = uniqueSuffix();
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  const space = await createSpace(admin, { name: "Kalite pilotu " + suffix });
  const accounts = await Promise.all(["Saha","Kontrol","Dış"].map((name, i) => createReadyUser(playwright, baseURL, admin,
    { username: `qms.${i}.${suffix}`, displayName: name + " " + suffix })));
  const [worker, verifier, outsider] = accounts;
  for (const [user, role] of [[worker, "CONTRIBUTOR"], [verifier, "REVIEWER"]] as const) {
    expect((await admin.post(`/api/spaces/${space.id}/members`, { userId: user.id, role })).ok()).toBeTruthy();
  }
  const title = "Montaj talimatı " + suffix;
  const response = await admin.upload("/api/dms/documents", { spaceId: space.id, metadata: JSON.stringify({ title, type:"Diğer" }) }, textFile("montaj.txt", "Montaj sırasında ölçüm kayıtları kontrol edilir."));
  expect(response.status(), await response.text()).toBe(201);
  const doc = await response.json() as { id: string; versionId: string };
  const path = "/api/dms/documents/" + doc.id;
  const settings = await (await admin.get("/api/dms/settings")).json();
  if (settings.serverProcessing === false) {
    expect((await admin.post(path + "/processing", { versionId: doc.versionId, pages:[{ text:"Montaj sırasında ölçüm kayıtları kontrol edilir." }], processor:"e2e" })).ok()).toBeTruthy();
  }
  await expect.poll(async () => (await (await admin.get(path)).json()).currentVersion.processing).toBe("READY");
  const [workerApi, verifyApi, outsideApi] = await Promise.all(accounts.map(u => apiClient(playwright, baseURL, u.username, u.password)));
  return { baseURL, suffix, admin, space, title, doc, path, worker, verifier, outsider, workerApi, verifyApi, outsideApi, serverProcessing: settings.serverProcessing,
    dispose: () => Promise.all([admin,workerApi,verifyApi,outsideApi].map(api => api.dispose())) };
}

async function screen(browser: Browser, baseURL: string, user: { username:string; password:string }) {
  const page = await browser.newPage({ baseURL });
  await loginViaUi(page, user.username, user.password);
  await expectLoggedIn(page);
  return page;
}
async function openDocument(page: Page, title: string) {
  await page.getByRole("button", { name:"Belge Merkezi", exact:true }).click();
  await page.getByLabel("Ara", { exact:true }).fill(title);
  await page.locator(".dms-doc-link").filter({hasText:title}).first().click();
  return page.getByRole("dialog", { name:title, exact:true });
}
async function release(api: ApiClient, reviewer: ApiClient, path: string) {
  const state = async () => (await (await api.get(path)).json()).document;
  const submitted = await api.post(path + "/submit", { revision: (await state()).revision });
  expect(submitted.ok(), await submitted.text()).toBeTruthy();
  const approved = await reviewer.post(path + "/decision", { revision: (await state()).revision, action:"approve" });
  expect(approved.ok(), await approved.text()).toBeTruthy();
  return state();
}

test("quality link survives login and reload and explains an account with no quality assignments", async ({ page, playwright }) => {
  const baseURL = String(test.info().project.use.baseURL);
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  try {
    const reader = await createReadyUser(playwright, baseURL, admin,
      { username: "qms.new." + uniqueSuffix(), displayName: "Yeni kalite kullanıcısı", role: "SYSTEM_ADMIN" });
    await loginViaUi(page, reader.username, reader.password, "/#kalite-merkezi");
    const heading = page.getByRole("heading", { name: "Kalite Merkezi", exact: true });
    await expect(heading).toBeVisible();
    await page.reload();
    await expect(heading).toBeVisible();
    await expect(page.getByText("Bekleyen okuma veya gözden geçirme bulunmuyor.")).toBeVisible();
    await expect(page.getByText("Erişebildiğiniz ortak alanlarda henüz bir uygunsuzluk kaydı yok.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Uygunsuzluk aç" })).toHaveCount(0);
    await page.getByLabel("Kayıt durumu").selectOption("closed");
    await expect(page.getByText("Seçilen filtrelere uyan kayıt bulunmuyor.")).toBeVisible();
    await page.getByRole("button", { name: "Belge Merkezi", exact: true }).click();
    await expect(page).not.toHaveURL(/#kalite-merkezi$/);
    await page.goBack();
    await expect(heading).toBeVisible();
  } finally { await admin.dispose(); }
});

test("controlled publication distributes each approved revision, records individual acknowledgements, review and physical recall", async ({browser, playwright}) => {
  test.setTimeout(180000);
  const f = await fixtures(playwright);
  const ownerPage = await screen(browser, f.baseURL, adminCredentials);
  const readerPage = await screen(browser, f.baseURL, f.worker);
  const verifierPage = await screen(browser, f.baseURL, f.verifier);
  try {
    const detail = await openDocument(ownerPage, f.title);
    await detail.getByRole("tab", { name:"Dağıtım ve okuma" }).click();
    await detail.getByRole("checkbox", {name:"Saha " + f.suffix}).check();
    await detail.getByRole("checkbox", {name:"Kontrol " + f.suffix}).check();
    await detail.getByLabel("Gözden geçirme periyodu (gün)").fill("30");
    await detail.getByLabel("Yeni okuma atamalarının süresi (gün)").fill("7");
    await detail.getByRole("button", {name:"Dağıtım listesini kaydet"}).click();
    const info = async () => (await (await f.admin.get(f.path + "/distribution")).json());
    await expect.poll(async () => (await info()).plan?.userIds.length).toBe(2);
    expect((await info()).receipts).toHaveLength(0);
    await detail.getByRole("button",{name:"Onaya gönder", exact:true}).click();
    await expect(detail.locator(".dms-pill").first()).toContainText("Onay");
    const verifierDetail = await openDocument(verifierPage, f.title);
    await verifierDetail.getByRole("button",{name:"Onayla",exact:true}).click();
    await expect.poll(async () => (await info()).receipts.length).toBe(2);
    await detail.getByRole("button",{name:"Kapat",exact:true}).click();
    const assigned = await openDocument(ownerPage, f.title);
    await assigned.getByRole("tab",{name:"Dağıtım ve okuma"}).click();
    const deadline = assigned.getByLabel(f.worker.username + " son teyit tarihi");
    await expect(deadline).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    await deadline.fill("2020-01-01");
    await assigned.getByRole("row").filter({hasText:f.worker.username}).getByRole("button",{name:"Tarihi kaydet"}).click();
    await expect.poll(async () => (await info()).receipts.find((r:{userId:string})=>r.userId===f.worker.id).dueOn.slice(0,10)).toBe("2020-01-01");
    await Promise.all([enqueueQualityDeadlines(),enqueueQualityDeadlines()]);
    const notices=async ()=>(await (await f.workerApi.get("/api/quality/reminders")).json()).filter((n:{target:string})=>n.target===f.doc.id);
    const indicators=async ()=>(await (await f.admin.get("/api/quality/indicators?spaceId="+f.space.id)).json());
    expect(await notices()).toHaveLength(1);
    expect((await (await f.workerApi.get("/api/notifications")).json()).qualityCount).toBe(1);
    const edit={versionId:f.doc.versionId,userId:f.worker.id,previousDueOn:null,dueOn:null};
    expect((await f.workerApi.post(f.path+"/distribution/deadline",edit)).status()).toBe(403);
    expect((await f.admin.post(f.path+"/distribution/deadline",edit)).status()).toBe(409);
    expect((await indicators()).pending).toBe(2);
    expect((await f.outsideApi.get("/api/quality/indicators?spaceId="+f.space.id)).status()).toBe(404);
    await assigned.getByRole("button",{name:"Kapat",exact:true}).click();

    await readerPage.getByRole("button",{name:"Kalite Merkezi",exact:true}).click();
    await readerPage.getByRole("button",{name:f.title + " · Sürüm 1",exact:true}).click();
    const readerDetail = readerPage.getByRole("dialog",{name:f.title,exact:true});
    const acknowledge = readerDetail.getByRole("button",{name:"Sürüm 1 için okuduğumu teyit ediyorum"});
    await expect(acknowledge).toBeDisabled();
    await readerDetail.getByRole("button",{name:"Yayımlanmış sürümü görüntüle"}).click();
    await expect(readerDetail.locator(".dms-text-preview")).toContainText("Montaj");
    await acknowledge.click();
    await expect(readerDetail.getByRole("status")).toContainText("Okuma teyidiniz kaydedildi");
    await expect(readerDetail.getByRole("status")).toContainText(f.worker.username);
    await expect(readerDetail.getByRole("status")).toContainText(/\d{2}:\d{2}:\d{2} TSİ/);
    expect(await notices()).toHaveLength(0);
    expect((await indicators()).pending).toBe(1);
    const prior = (await info()).receipts.find((r:{userId:string}) => r.userId === f.worker.id).acknowledgedAt;
    const repeat = await f.workerApi.post(f.path + "/distribution/acknowledge",{versionId:f.doc.versionId});
    expect((await repeat.json()).acknowledgedAt).toBe(prior);
    expect((await f.outsideApi.get(f.path + "/distribution")).status()).toBe(404);
    expect((await f.admin.post(f.path + "/distribution/acknowledge", {versionId:f.doc.versionId})).status()).toBe(403);
    await readerDetail.getByRole("button",{name:"Kapat",exact:true}).click();

    const published = await openDocument(ownerPage, f.title);
    await published.getByRole("tab",{name:"Dağıtım ve okuma"}).click();
    await published.getByText("Periyodik gözden geçirme ve basılı kopyalar",{exact:true}).click();
    await published.getByLabel("Gözden geçirme sonucu").fill("Talimat saha uygulamasıyla karşılaştırıldı.");
    await published.getByRole("button",{name:"Gözden geçirmeyi kaydet"}).click();
    await expect.poll(async () => (await info()).reviews.length).toBe(1);
    await published.getByLabel("Kopya numarası").fill("AT-01");
    await published.getByLabel("Kopyanın bulunduğu yer").fill("Atölye panosu");
    await published.getByRole("button",{name:"Basılı kopyayı kaydet"}).click();
    await expect.poll(async () => (await info()).copies.length).toBe(1);
    const current = (await (await f.admin.get(f.path)).json()).document;
    const revision = await f.admin.post(f.path + "/revise", {revision:current.revision,reason:"Montaj yönteminde değişiklik"});
    expect(revision.ok(), await revision.text()).toBeTruthy();
    const next = await release(f.admin, f.verifyApi, f.path);
    expect(next.releasedVersionId).not.toBe(f.doc.versionId);
    const after = await info();
    expect(after.receipts).toHaveLength(4);
    expect(after.receipts.filter((r:{version:{id:string};acknowledgedAt:string|null}) => r.version.id === next.releasedVersionId && r.acknowledgedAt === null)).toHaveLength(2);
    expect(after.receipts.find((r:{userId:string;version:{id:string}}) => r.userId === f.worker.id && r.version.id === f.doc.versionId).acknowledgedAt).toBe(prior);
    expect((await f.workerApi.post(f.path + "/distribution/acknowledge",{versionId:f.doc.versionId})).status()).toBe(409);
    await published.getByRole("button",{name:"Kapat",exact:true}).click();
    const latest = await openDocument(ownerPage, f.title);
    await latest.getByRole("tab",{name:"Dağıtım ve okuma"}).click();
    await latest.getByText("Periyodik gözden geçirme ve basılı kopyalar",{exact:true}).click();
    await expect(latest.getByText(/AT-01.*Geri alınmalı/)).toBeVisible();
    await latest.getByRole("button",{name:"İadeyi kaydet"}).click();
    await expect(latest.getByText(/AT-01.*Geri alındı/)).toBeVisible();
    await readerPage.getByRole("button",{name:"Yenile",exact:true}).click();
    await readerPage.getByRole("button",{name:f.title + " · Sürüm 2",exact:true}).click();
    await readerDetail.getByRole("button",{name:"Yayımlanmış sürümü görüntüle"}).click();
    await readerDetail.getByRole("button",{name:"Sürüm 2 için okuduğumu teyit ediyorum"}).click();
    await expect(readerDetail.getByRole("status")).toContainText("Okuma teyidiniz kaydedildi");
  } finally { await Promise.all([ownerPage.close(),readerPage.close(),verifierPage.close(),f.dispose()]); }
});

test("nonconformity is planned, evidenced, returned, corrected and independently verified through the portal", async ({browser, playwright}) => {
  test.setTimeout(180000);
  const f = await fixtures(playwright);
  await release(f.admin, f.verifyApi, f.path);
  const reporterPage = await screen(browser, f.baseURL, adminCredentials);
  const workerPage = await screen(browser, f.baseURL, f.worker);
  const verifyPage = await screen(browser, f.baseURL, f.verifier);
  const title = "Montaj kontrol bulgusu " + f.suffix;
  const openCase = async (page:Page) => {
    await page.getByRole("button",{name:"Kalite Merkezi",exact:true}).click();
    await page.getByRole("button",{name:new RegExp("DÖF-.*" + title)}).click();
    await expect(page.getByRole("heading",{name:new RegExp(title)})).toBeVisible();
  };
  try {
    await reporterPage.getByRole("button",{name:"Kalite Merkezi",exact:true}).click();
    await reporterPage.getByRole("button",{name:"Uygunsuzluk aç"}).click();
    await reporterPage.getByLabel("Kayıt alanı").selectOption(f.space.id);
    await reporterPage.getByLabel("Uygunsuzluk başlığı").fill(title);
    await reporterPage.getByLabel("Bulgu açıklaması").fill("Ölçüm çizelgesinde eksik kontrol görüldü.");
    await reporterPage.getByLabel("İlgili yayımlanmış belge").selectOption(f.doc.versionId);
    await reporterPage.getByLabel("Kayıt sorumlusu").selectOption(f.admin.user.id);
    await reporterPage.getByLabel("Hedef kapanış tarihi").fill("2025-02-10");
    await reporterPage.getByRole("button",{name:"Uygunsuzluğu kaydet"}).click();
    await expect(reporterPage.getByRole("heading",{name:new RegExp(title)})).toBeVisible();
    const list = await (await f.admin.get("/api/quality/cases")).json();
    const row = list.find((r:{title:string}) => r.title === title);
    expect(row.overdue).toBe(true);
    const path = "/api/quality/cases/" + row.id;
    const state = async () => (await (await f.admin.get(path)).json());
    expect((await f.outsideApi.get(path)).status()).toBe(404);
    expect((await (await f.outsideApi.get("/api/quality/cases")).json()).some((r:{id:string}) => r.id === row.id)).toBe(false);
    await reporterPage.getByRole("button",{name:"DÖF planla"}).click();
    await reporterPage.getByLabel("Kök neden analizi").fill("Sorumlunun kontrol sırası belirtilmemiş.");
    await reporterPage.getByLabel("Yapılacak işlem").fill("Sahada ikinci kontrol uygula");
    await reporterPage.getByLabel("Aksiyon sorumlusu").selectOption(f.worker.id);
    await reporterPage.getByLabel("Aksiyon hedef tarihi").fill("2025-02-09");
    await reporterPage.getByRole("button",{name:"Aksiyon planını kaydet"}).click();
    await expect(reporterPage.getByRole("button",{name:"Etkinlik kontrolüne gönder"})).toBeDisabled();
    const started = await state();
    await Promise.all([enqueueQualityDeadlines(),enqueueQualityDeadlines()]);
    const reminders=async ()=>(await (await f.workerApi.get("/api/quality/reminders")).json()).filter((n:{target:string})=>n.target===row.id);
    expect(await reminders()).toHaveLength(1);
    const indicator=async ()=>(await (await f.workerApi.get("/api/quality/indicators?spaceId="+f.space.id)).json());
    expect((await indicator()).actions.map((a:{id:string})=>a.id)).toEqual([started.actions[0].id]);
    const stale = await f.admin.post(path + "/transitions",{kind:"submit",revision:1});
    expect(stale.status()).toBe(409);
    expect((await f.admin.post(path + "/transitions",{kind:"submit",revision:started.revision})).status()).toBe(409);
    const firstAction = started.actions[0].id;
    await reporterPage.getByRole("button",{name:"Aksiyon ekle"}).click();
    await reporterPage.getByLabel("Faaliyet türü").selectOption("PREVENTIVE");
    const preventiveTitle = "Kontrol formuna zorunlu ölçüm alanı ekle";
    await reporterPage.getByLabel("Yapılacak işlem").fill(preventiveTitle);
    await reporterPage.getByLabel("Aksiyon sorumlusu").selectOption(f.admin.user.id);
    await reporterPage.getByLabel("Aksiyon hedef tarihi").fill("2025-02-10");
    await reporterPage.getByRole("button",{name:"Aksiyon planını kaydet"}).click();
    const preventive = reporterPage.getByRole("article").filter({has:reporterPage.getByRole("heading",{name:preventiveTitle})});
    await expect(preventive).toContainText("Önleyici faaliyet");
    await preventive.getByLabel("Uygulama sonucu").fill("Ölçüm girilmeden kontrol formu kapatılamıyor.");
    await preventive.getByLabel("Kanıt açıklaması").fill("Değişiklik kaydı 8.");
    await preventive.getByRole("button",{name:"Aksiyonu tamamla"}).click();
    await expect(preventive).toContainText("Tamamlandı");
    await expect(reporterPage.getByRole("button",{name:"Etkinlik kontrolüne gönder"})).toBeDisabled();
    await openCase(workerPage);
    await workerPage.getByLabel("Uygulama sonucu").fill("İkinci kontrol devreye alındı.");
    await workerPage.getByRole("button",{name:"Aksiyonu tamamla"}).click();
    await expect(workerPage.getByRole("alert")).toContainText("Kanıt");
    await workerPage.getByLabel("Kanıt açıklaması").fill("İmzalı ölçüm çizelgesi, kayıt 17.");
    await workerPage.getByLabel("Kanıt belgesi").selectOption(f.doc.versionId);
    await workerPage.getByRole("button",{name:"Aksiyonu tamamla"}).click();
    await expect(workerPage.getByText("Kanıt · İmzalı ölçüm çizelgesi, kayıt 17.",{exact:true})).toBeVisible();
    await reporterPage.getByRole("button",{name:"Kayıt listesine dön"}).click();
    await openCase(reporterPage);
    await reporterPage.getByRole("button",{name:"Etkinlik kontrolüne gönder"}).click();
    await expect(reporterPage.getByText("Bağımsız onay yetkilisinin etkinlik değerlendirmesi bekleniyor.")).toBeVisible();
    const verifying = await state();
    expect((await f.admin.post(path + "/transitions",{kind:"close",revision:verifying.revision,note:"Kendi faaliyetim"})).status()).toBe(403);
    await openCase(verifyPage);
    await verifyPage.getByLabel("Etkinlik değerlendirmesi").fill("İkinci vardiyadan da ölçüm kanıtı gerekiyor.");
    await verifyPage.getByLabel("İade edilecek aksiyon").selectOption(firstAction);
    await verifyPage.getByRole("button",{name:"Aksiyonu iade et"}).click();
    await expect(verifyPage.getByText("Aksiyon iadeye alındı",{exact:true})).toBeVisible();
    await workerPage.getByRole("button",{name:"Kayıt listesine dön"}).click();
    await openCase(workerPage);
    await workerPage.getByLabel("Uygulama sonucu").fill("İki vardiyada da ikinci kontrol tamamlandı.");
    await workerPage.getByLabel("Kanıt açıklaması").fill("Vardiya kayıtları 17 ve 18.");
    await workerPage.getByLabel("Kanıt belgesi").selectOption(f.doc.versionId);
    await workerPage.getByRole("button",{name:"Aksiyonu tamamla"}).click();
    await expect(workerPage.getByText("Kanıt · Vardiya kayıtları 17 ve 18.",{exact:true})).toBeVisible();
    await reporterPage.getByRole("button",{name:"Kayıt listesine dön"}).click();
    await openCase(reporterPage);
    await reporterPage.getByRole("button",{name:"Etkinlik kontrolüne gönder"}).click();
    await expect.poll(async () => (await state()).status).toBe("VERIFY");
    await verifyPage.getByRole("button",{name:"Kayıt listesine dön"}).click();
    await openCase(verifyPage);
    await verifyPage.getByLabel("Etkinlik değerlendirmesi").fill("İki vardiyanın örneklemesi uygun.");
    await verifyPage.getByRole("button",{name:"Etkinliği doğrula ve kapat"}).click();
    await expect(verifyPage.getByText("Etkinliği doğrulandı ve kapatıldı",{exact:true})).toBeVisible();
    await verifyPage.reload();
    await openCase(verifyPage);
    await expect(verifyPage.getByText("Kapalı",{exact:true})).toBeVisible();
    const closed = await state();
    const closeEvent=verifyPage.locator(".quality-events li").filter({hasText:"Etkinliği doğrulandı ve kapatıldı"});
    await expect(closeEvent).toContainText(f.verifier.username);
    await expect(closeEvent).toContainText(/\d{2}:\d{2}:\d{2} TSİ/);
    expect(await reminders()).toHaveLength(0);
    expect((await indicator()).actions).toHaveLength(0);
    expect(closed.closedAt).toBeTruthy();
    expect(closed.actions.map((a:{actionType:string}) => a.actionType).sort()).toEqual(["CORRECTIVE", "PREVENTIVE"]);
    expect(closed.actions.find((a:{id:string}) => a.id === firstAction).evidenceDocument.id).toBe(f.doc.versionId);
    expect(closed.events.find((e:{kind:string}) => e.kind === "Aksiyon iadeye alındı").actionId).toBe(firstAction);
    const completions = closed.events.filter((e:{kind:string;actionId:string}) => e.kind === "Aksiyon tamamlandı" && e.actionId === firstAction);
    expect(completions.map((e:{evidence:string}) => e.evidence)).toEqual(["İmzalı ölçüm çizelgesi, kayıt 17.", "Vardiya kayıtları 17 ve 18."]);
    expect(completions[0].evidenceDocument.id).toBe(f.doc.versionId);
    expect(closed.events.at(-1).actor.id).toBe(f.verifier.id);
    expect(closed.events).toHaveLength(10);
    const standalone = { id:randomUUID(), spaceId:f.space.id, versionId:null, title:"Belgesiz saha kaydı " + f.suffix, description:"Saha gözlemi", source:"Saha", ownerId:f.worker.id, dueAt:"2027-01-01" };
    expect((await f.workerApi.post("/api/quality/cases",standalone)).status()).toBe(201);
    expect((await f.workerApi.post("/api/quality/cases",standalone)).status()).toBe(200);
    expect((await (await f.admin.get("/api/quality/cases/" + standalone.id)).json()).events).toHaveLength(1);
  } finally { await Promise.all([reporterPage.close(),workerPage.close(),verifyPage.close(),f.dispose()]); }
});

test("an internal audit finding opens a linked case through the portal and reflects its independent closure", async ({ browser, playwright }) => {
  test.setTimeout(180000);
  const f = await fixtures(playwright);
  const [reporter, worker, verifier] = await Promise.all([
    screen(browser, f.baseURL, adminCredentials), screen(browser, f.baseURL, f.worker), screen(browser, f.baseURL, f.verifier),
  ]);
  const title = "İç denetim kalibrasyon bulgusu " + f.suffix;
  const ref = "İD-" + f.suffix;
  const description = "Ölçüm cihazının ara kontrol kaydı eksik.";
  async function enterArea(page: Page) {
    await page.getByRole("button", { name: "Kalite Merkezi", exact: true }).click();
    await page.getByLabel("Bulgu alanı").selectOption(f.space.id);
  }
  try {
    await enterArea(reporter);
    await reporter.getByRole("button", { name: "Yeni bulgu", exact: true }).click();
    await reporter.getByLabel("Denetim referansı").fill(ref);
    await reporter.getByLabel("Bulgu başlığı").fill(title);
    await reporter.getByLabel("Bulgu açıklaması").fill(description);
    await reporter.getByRole("button", { name: "Bulguyu kaydet" }).click();
    await expect(reporter.getByRole("heading", { name: new RegExp("^Bulgu-.*" + title) })).toBeVisible();
    await expect(reporter.getByText(ref, { exact: true })).toBeVisible();
    const list = await (await f.admin.get("/api/quality/findings?spaceId=" + f.space.id)).json();
    const finding = list.items.find((r: { title: string }) => r.title === title);
    const findingLabel = "Bulgu-" + finding.number + " · " + title;
    const findingPath = "/api/quality/findings/" + finding.id;

    // A reviewer can read the original observation before it has a case.
    await enterArea(verifier);
    await verifier.getByRole("button", { name: findingLabel, exact: true }).click();
    await expect(verifier.getByText("Bu bulgu için henüz DÖF açılmadı.")).toBeVisible();
    await expect(verifier.getByRole("button", { name: "DÖF aç", exact: true })).toHaveCount(0);

    await reporter.getByLabel("DÖF sorumlusu").selectOption(f.worker.id);
    await reporter.getByLabel("DÖF hedef tarihi").fill("2027-02-10");
    await reporter.getByRole("button", { name: "DÖF aç", exact: true }).click();
    await expect(reporter.getByRole("heading", { name: new RegExp("^DÖF-.*" + title) })).toBeVisible();
    const linked = (await (await f.admin.get(findingPath)).json()).qualityCase;
    const casePath = "/api/quality/cases/" + linked.id;
    const detail = async () => (await (await f.admin.get(casePath)).json());
    expect(await detail()).toMatchObject({ findingId: finding.id, spaceId: f.space.id, title, description,
      source: "İç denetim", ownerId: f.worker.id, reporterId: f.admin.user.id, status: "OPEN" });
    await reporter.getByRole("button", { name: findingLabel, exact: true }).click();
    const linkedButton = "DÖF-" + linked.number + " kaydını görüntüle";
    await expect(reporter.getByRole("button", { name: linkedButton })).toBeVisible();

    await enterArea(worker);
    await worker.getByRole("button", { name: findingLabel, exact: true }).click();
    await worker.getByRole("button", { name: linkedButton }).click();
    await worker.getByRole("button", { name: "DÖF planla" }).click();
    await worker.getByLabel("Kök neden analizi").fill("Ara kontrol sıklığı tanımlanmamış.");
    await worker.getByLabel("Yapılacak işlem").fill("Ara kontrol tarihlerini kayıt altına al.");
    await worker.getByLabel("Aksiyon sorumlusu").selectOption(f.worker.id);
    await worker.getByLabel("Aksiyon hedef tarihi").fill("2027-02-08");
    await worker.getByRole("button", { name: "Aksiyon planını kaydet" }).click();
    await worker.getByLabel("Uygulama sonucu").fill("Ara kontrol tamamlandı.");
    await worker.getByLabel("Kanıt açıklaması").fill("İmzalı ara kontrol çizelgesi 17.");
    await worker.getByRole("button", { name: "Aksiyonu tamamla" }).click();
    await worker.getByRole("button", { name: "Etkinlik kontrolüne gönder" }).click();
    await expect(worker.getByText("Bağımsız onay yetkilisinin etkinlik değerlendirmesi bekleniyor.")).toBeVisible();

    await verifier.getByRole("button", { name: "Yenile", exact: true }).click();
    await expect(verifier.getByText("Etkinlik kontrolünde", { exact: true })).toBeVisible();
    await verifier.getByRole("button", { name: linkedButton }).click();
    await verifier.getByLabel("Etkinlik değerlendirmesi").fill("Son iki ara kontrol çizelgesini doğruladım.");
    await verifier.getByRole("button", { name: "Etkinliği doğrula ve kapat" }).click();
    await expect(verifier.getByText("Etkinliği doğrulandı ve kapatıldı", { exact: true })).toBeVisible();
    await verifier.reload();
    await enterArea(verifier);
    await verifier.getByRole("button", { name: findingLabel, exact: true }).click();
    await expect(verifier.getByText("Kapalı", { exact: true })).toBeVisible();
    await verifier.getByRole("button", { name: linkedButton }).click();
    await expect(verifier.getByRole("button", { name: findingLabel })).toBeVisible();
    expect((await detail()).events.at(-1)).toMatchObject({ actor: { id: f.verifier.id }, note: "Son iki ara kontrol çizelgesini doğruladım." });
  } finally { await Promise.all([reporter.close(), worker.close(), verifier.close(), f.dispose()]); }
});

test("a finding stays in its area and concurrent case openings share one case and one opening event", async ({ playwright }) => {
  const f = await fixtures(playwright);
  const path = "/api/quality/findings";
  const input = { id: randomUUID(), spaceId: f.space.id, auditReference: "İD-17", title: "Kontrol bulgusu " + f.suffix,
    description: "İkinci kontrol imzası eksik." };
  const findingPath = path + "/" + input.id;
  const openPath = findingPath + "/case";
  const assignment = { ownerId: f.worker.id, dueAt: "2027-03-05" };
  try {
    expect((await f.verifyApi.post(path, input)).status()).toBe(403);
    expect((await f.admin.post(path, input)).status()).toBe(201);
    expect((await f.admin.post(path, input)).status()).toBe(200);
    expect((await f.admin.post(path, { ...input, title: "Başka bulgu" })).status()).toBe(409);
    expect((await f.outsideApi.get(path + "?spaceId=" + f.space.id)).status()).toBe(404);
    expect((await f.outsideApi.get(findingPath)).status()).toBe(404);
    expect((await f.outsideApi.post(openPath, assignment)).status()).toBe(404);
    expect((await f.verifyApi.post(openPath, assignment)).status()).toBe(403);
    expect((await f.admin.post(openPath, { ...assignment, ownerId: f.outsider.id })).status()).toBe(404);
    expect((await f.admin.post(openPath, { ...assignment, spaceId: randomUUID() })).status()).toBe(400);
    expect((await (await f.admin.get(findingPath)).json()).qualityCase).toBeNull();
    const responses = await Promise.all([f.admin.post(openPath, assignment), f.workerApi.post(openPath, assignment)]);
    expect(responses.map(r => r.status()).sort()).toEqual([200, 201]);
    const [first, second] = await Promise.all(responses.map(r => r.json()));
    expect(first.id).toBe(second.id);
    const retry = await f.admin.post(openPath, { ownerId: f.admin.user.id, dueAt: "2027-04-01" });
    expect(retry.status()).toBe(200);
    expect(await retry.json()).toEqual({ id: first.id, created: false });
    const casePath = "/api/quality/cases/" + first.id;
    const record = await (await f.admin.get(casePath)).json();
    expect(record.finding).toMatchObject({ id: input.id, title: input.title });
    expect(record.ownerId).toBe(f.worker.id);
    expect(record.dueAt.slice(0, 10)).toBe(assignment.dueAt);
    expect(record.events.map((e: { kind: string }) => e.kind)).toEqual(["Açıldı"]);
    expect((await (await f.verifyApi.get(findingPath)).json()).qualityCase.id).toBe(first.id);
    expect((await f.outsideApi.get(casePath)).status()).toBe(404);
    const rows = await (await f.admin.get("/api/quality/cases?spaceId=" + f.space.id)).json();
    expect(rows.filter((r: { title: string }) => r.title === input.title)).toHaveLength(1);

    const standalone = { id: randomUUID(), spaceId: f.space.id, source: "İç denetim", versionId: null,
      title: input.title, description: input.description, ...assignment };
    expect((await f.admin.post("/api/quality/cases", standalone)).status()).toBe(201);
    const oldStyle = await (await f.admin.get("/api/quality/cases/" + standalone.id)).json();
    expect(oldStyle.finding).toBeNull();
    expect((await (await f.admin.get(findingPath)).json()).qualityCase.id).toBe(first.id);
  } finally { await f.dispose(); }
});

test("department distribution takes a new membership snapshot on approval and notification reads do not acknowledge a release", async ({browser, playwright}) => {
  test.setTimeout(150000);
  const f = await fixtures(playwright);
  const owner = await screen(browser, f.baseURL, adminCredentials);
  const reader = await screen(browser, f.baseURL, f.worker);
  try {
    const unitName = "Montaj ekibi " + f.suffix;
    const unit = await (await f.admin.post("/api/admin/access/units",{name:unitName})).json();
    const role = await (await f.admin.post("/api/admin/access/roles",{key:"Q_" + f.suffix.toUpperCase(),name:unitName,permissions:[]})).json();
    const assign = async (userId:string) => {
      const result = await f.admin.post("/api/admin/access/assignments",{roleId:role.id,unitId:unit.id,userId});
      expect(result.ok(),await result.text()).toBeTruthy(); return result.json();
    };
    const firstMember = await assign(f.worker.id);
    await assign(f.outsider.id);
    const detail = await openDocument(owner,f.title);
    await detail.getByRole("tab",{name:"Dağıtım ve okuma"}).click();
    await detail.getByRole("checkbox",{name:unitName,exact:true}).check();
    await detail.getByRole("button",{name:"Dağıtım listesini kaydet"}).click();
    const info = async () => (await (await f.admin.get(f.path + "/distribution")).json());
    await expect.poll(async () => (await info()).plan?.unitIds).toEqual([unit.id]);
    await release(f.admin,f.verifyApi,f.path);
    expect((await info()).receipts.map((r:{userId:string})=>r.userId)).toEqual([f.worker.id]);
    if (f.serverProcessing) {
      await expect.poll(async () => {
        const page = await (await f.workerApi.get("/api/notifications")).json();
        return page.notifications.some((n:{documentId:string;kind:string})=>n.documentId===f.doc.id && n.kind==="READ_REQUESTED");
      },{timeout:30000}).toBe(true);
      await reader.getByRole("button",{name:"Bildirimler",exact:true}).click();
      const notice = reader.getByRole("listitem").filter({hasText:"Yayımlanmış sürüm için okuma teyidiniz bekleniyor"}).filter({hasText:f.title});
      await notice.getByRole("button",{name:"Belgeyi aç"}).click();
    } else {
      await reader.getByRole("button",{name:"Kalite Merkezi",exact:true}).click();
      await reader.getByRole("button",{name:f.title + " · Sürüm 1",exact:true}).click();
    }
    const view = reader.getByRole("dialog",{name:f.title,exact:true});
    await expect(view.getByRole("tab",{name:"Dağıtım ve okuma"})).toHaveAttribute("aria-selected","true");
    expect((await info()).receipts[0].acknowledgedAt).toBeNull();
    const setUnits = async (unitIds: string[]) => {
      const { document } = await (await f.admin.get(f.path)).json();
      const result = await f.admin.post(f.path + "/distribution",{revision:document.revision,userIds:[],unitIds,reviewDays:null});
      expect(result.ok(),await result.text()).toBeTruthy();
    };
    const readNotices = async () => {
      const page = await (await f.workerApi.get("/api/notifications")).json();
      return page.notifications.filter((n:{documentId:string;kind:string})=>n.documentId===f.doc.id && n.kind==="READ_REQUESTED");
    };
    await setUnits([]);
    expect((await (await f.admin.get("/api/quality/indicators?spaceId="+f.space.id)).json()).pending).toBe(0);
    expect((await info()).receipts[0].withdrawnAt).toBeTruthy();
    expect(await readNotices()).toHaveLength(0);
    expect((await f.workerApi.post(f.path+"/distribution/acknowledge",{versionId:f.doc.versionId})).status()).toBe(403);
    await setUnits([unit.id]);
    expect((await info()).receipts).toHaveLength(1);
    expect((await info()).receipts[0].withdrawnAt).toBeNull();
    if (f.serverProcessing) await expect.poll(async () => (await readNotices()).filter((n:{readAt:string|null}) => !n.readAt).length).toBe(1);
    expect((await f.admin.delete("/api/admin/access/assignments/" + firstMember.id)).ok()).toBeTruthy();
    await assign(f.verifier.id);
    const changed = (await (await f.admin.get(f.path)).json()).document;
    expect((await f.admin.post(f.path + "/revise",{revision:changed.revision,reason:"Vardiya değişikliği"})).ok()).toBeTruthy();
    const next = await release(f.admin,f.verifyApi,f.path);
    const all = (await info()).receipts;
    expect(await readNotices()).toHaveLength(0);
    expect(all.filter((r:{version:{id:string}}) => r.version.id===next.releasedVersionId).map((r:{userId:string})=>r.userId)).toEqual([f.verifier.id]);
    expect(all.find((r:{userId:string})=>r.userId===f.worker.id).version.id).toBe(f.doc.versionId);
    expect((await f.workerApi.post(f.path+"/distribution/acknowledge",{versionId:next.releasedVersionId})).status()).toBe(403);
    expect((await (await f.outsideApi.get("/api/quality/readings")).json()).some((r:{id:string})=>r.id===f.doc.id)).toBe(false);
  } finally { await Promise.all([owner.close(),reader.close(),f.dispose()]); }
});

