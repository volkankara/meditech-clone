import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createCanvas } from "@napi-rs/canvas";
import type { APIResponse, Page } from "@playwright/test";
import { adminCredentials, apiClient, createReadyUser, createSpace, expect, loginViaUi, test as base, textFile, uniqueSuffix, type ApiClient } from "./support";

const lists = "/api/quality/audit-checklists";
const plans = "/api/quality/audit-plans";
const findings = "/api/quality/findings";
const documents = "/api/dms/documents";
type Account = Awaited<ReturnType<typeof createReadyUser>>;
type Staff = { bootstrap: ApiClient; auditor: Account; reviewer: Account };
type Area = {
  space: { id: string; name: string };
  owner: ApiClient;
  planner: Account;
  auditor: Account;
  reviewer: Account;
  auditorApi: ApiClient;
  reviewerApi: ApiClient;
  suffix: string;
};

async function status(response: APIResponse, expected: number) {
  expect(response.status(), await response.text()).toBe(expected);
}

const test = base.extend<{ area: Area }, { staff: Staff }>({
  staff: [async ({ playwright }, provideStaff, workerInfo) => {
    const url = String(workerInfo.project.use.baseURL);
    const bootstrap = await apiClient(playwright, url, adminCredentials.username, adminCredentials.password);
    try {
      const suffix = uniqueSuffix();
      const auditor = await createReadyUser(playwright, url, bootstrap, { username: "auditor." + suffix, displayName: "Saha denetçisi" });
      const reviewer = await createReadyUser(playwright, url, bootstrap, { username: "reviewer." + suffix, displayName: "Bağımsız kontrol" });
      await provideStaff({ bootstrap, auditor, reviewer });
    } finally {
      await bootstrap.dispose();
    }
  }, { scope: "worker" }],
  area: async ({ playwright, baseURL, staff }, runWithArea) => {
    const url = baseURL!;
    const { bootstrap, auditor, reviewer } = staff;
    const suffix = uniqueSuffix();
    const planner = await createReadyUser(playwright, url, bootstrap, { username: "planner." + suffix, displayName: "Denetim planlayıcısı" });
    const clients: ApiClient[] = [];
    try {
      const owner = await apiClient(playwright, url, planner.username, planner.password);
      clients.push(owner);
      const space = await createSpace(owner, { name: "Denetim test alanı " + suffix });
      for (const [id, role] of [[auditor.id, "CONTRIBUTOR"], [reviewer.id, "REVIEWER"]]) {
        await status(await owner.post("/api/spaces/" + space.id + "/members", { userId: id, role }), 201);
      }
      const auditorApi = await apiClient(playwright, url, auditor.username, auditor.password);
      clients.push(auditorApi);
      const reviewerApi = await apiClient(playwright, url, reviewer.username, reviewer.password);
      clients.push(reviewerApi);
      await runWithArea({ space, owner, planner, auditor, reviewer, auditorApi, reviewerApi, suffix });
    } finally {
      await Promise.all(clients.map(client => client.dispose()));
    }
  },
});

test.use({ actionTimeout: 15_000 });

const firstQuestion = "Tatbikat formunda sorumlu yazılı mı?";
const secondQuestion = "İyileştirme için hedef tarih var mı?";
const revisedQuestion = "Hedef tarih ve ikinci kontrol kaydı var mı?";
const newList = (area: Area) => ({ id: randomUUID(), versionId: randomUUID(), spaceId: area.space.id, title: "Kontrol listesi " + area.suffix,
  previousSequence: 0, questions: [firstQuestion, secondQuestion] });
const newPlan = (area: Area, checklistVersionId: string) => ({ id: randomUUID(), spaceId: area.space.id, checklistVersionId,
  auditorId: area.auditor.id, title: "Saha denetimi " + area.suffix, scope: "Tahliye tatbikatı kayıtları", scheduledOn: "2031-03-04" });
const newFinding = (area: Area, planId: string) => ({ id: randomUUID(), spaceId: area.space.id, planId, questionPosition: 2,
  title: "Takip tarihi eksik " + area.suffix, description: "Örnek kayıtta hedef tarih boş.", assigneeId: area.owner.user.id, dueAt: "2031-03-18" });

async function evidencePhoto() {
  return { name: "denetim-kaniti.png", mimeType: "image/png", buffer: await readFile("tests/fixtures/sertifika.png") };
}
async function openYear(page: Page, spaceId: string) {
  await expect(page.getByRole("heading", { name: "Yıllık iç denetim planı" })).toBeVisible();
  await page.getByLabel("Denetim alanı").selectOption(spaceId);
  await page.getByLabel("Plan yılı").fill("2031");
}

test("a revision stays with its audit through a mobile photo, a returned action and independent closure", async ({ area, page, browser, baseURL }) => {
  test.setTimeout(180_000);
  const { owner, auditor, auditorApi, reviewerApi, reviewer, space } = area;
  const checklist = newList(area);
  const scheduled = newPlan(area, checklist.versionId);
  const finding = newFinding(area, scheduled.id);
  await loginViaUi(page, area.planner.username, area.planner.password, "/#kalite-merkezi");
  await openYear(page, space.id);
  await expect(page.getByRole("button", { name: "Denetim planla", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Yeni soru listesi" }).click();
  await page.getByLabel("Liste adı").fill(checklist.title);
  await page.getByLabel(/^Sorular/).fill(checklist.questions.join("\n"));
  await page.getByRole("button", { name: "Sürüm 1 yayımla" }).click();
  await expect(page.getByRole("heading", { name: checklist.title + " · Sürüm 1" })).toBeVisible();
  await page.getByRole("button", { name: "Denetim planla", exact: true }).click();
  await page.getByLabel("Denetim adı", { exact: true }).fill(scheduled.title);
  await page.getByLabel("Denetim kapsamı").fill(scheduled.scope);
  await page.getByLabel("Denetim tarihi").fill(scheduled.scheduledOn);
  await page.getByLabel("Denetçi").selectOption(auditor.id);
  await page.getByLabel("Yayımlanmış soru listesi").selectOption({ label: checklist.title + " · Sürüm 1" });
  await page.getByRole("button", { name: "Denetimi planla", exact: true }).click();
  await expect(page.getByRole("heading", { name: new RegExp("^Denetim-.*" + scheduled.title) })).toBeVisible();
  await page.getByRole("button", { name: "Yıllık plana dön" }).click();
  await expect(page.getByLabel("Plan yılı")).toHaveValue("2031");
  await page.getByRole("button", { name: checklist.title + " · Sürüm 1", exact: true }).click();
  await page.getByRole("button", { name: "Yeni sürüm hazırla" }).click();
  await page.getByLabel(/^Sorular/).fill([firstQuestion, revisedQuestion].join("\n"));
  await page.getByRole("button", { name: "Sürüm 2 yayımla" }).click();
  await expect(page.getByText(revisedQuestion, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Önceki sürüm" }).click();
  await expect(page.getByText(secondQuestion, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sonraki sürüm" }).click();
  await expect(page.getByText(revisedQuestion, { exact: true })).toBeVisible();

  const calendar = await (await owner.get(plans + "?spaceId=" + space.id + "&year=2031")).json();
  expect(calendar.items).toHaveLength(1);
  const plan = calendar.items[0];
  const planLabel = "Denetim-" + plan.number + " · " + scheduled.title;
  const mobile = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
    timezoneId: "America/Los_Angeles", locale: "tr-TR" });
  mobile.setDefaultTimeout(15_000);
  try {
    const field = await mobile.newPage();
    await loginViaUi(field, auditor.username, auditor.password, "/#kalite-merkezi");
    await openYear(field, space.id);
    await field.getByRole("button", { name: planLabel, exact: true }).click();
    await expect(field.getByRole("heading", { name: checklist.title + " · Sürüm 1" })).toBeVisible();
    await expect(field.getByText("04 Mar 2031", { exact: true })).toBeVisible();
    await expect(field.getByText(secondQuestion, { exact: false })).toBeVisible();
    await expect(field.getByText(revisedQuestion, { exact: false })).toHaveCount(0);
    await field.getByRole("button", { name: "Soru 2 için bulgu ekle" }).click();
    await field.getByLabel("Bulgu sorumlusu").selectOption(owner.user.id);
    await field.getByLabel("Bulgu hedef tarihi").fill(finding.dueAt);
    await field.getByLabel("Bulgu başlığı").fill(finding.title);
    await field.getByLabel("Bulgu açıklaması").fill(finding.description);
    await field.getByRole("button", { name: "Bulguyu kaydet" }).click();
    await expect(field.getByRole("heading", { name: new RegExp("^Bulgu-.*" + finding.title) })).toBeVisible();
    await expect(field.getByText(secondQuestion, { exact: true })).toBeVisible();
    const image = await evidencePhoto();
    const photoInput = field.getByLabel("Kanıt fotoğrafı", { exact: true });
    await expect(photoInput).toHaveAttribute("capture", "environment");
    await photoInput.setInputFiles(image);
    await field.getByRole("button", { name: "Fotoğrafı bulguya ekle" }).click();
    const photoLink = field.getByRole("link", { name: image.name + " · Sürüm 1" });
    await expect(photoLink).toBeVisible();
    const imageResponse = await field.request.get((await photoLink.getAttribute("href"))!);
    expect(imageResponse.status()).toBe(200);
    expect(imageResponse.headers()["content-type"]).toContain("image/png");
    expect((await imageResponse.body()).equals(image.buffer)).toBe(true);
    await expect(field.getByLabel("DÖF sorumlusu")).toHaveValue(owner.user.id);
    await expect(field.getByLabel("DÖF hedef tarihi")).toHaveValue(finding.dueAt);
    await field.getByRole("button", { name: "DÖF aç", exact: true }).click();
    await expect(field.getByRole("heading", { name: new RegExp("^DÖF-.*" + finding.title) })).toBeVisible();
  } finally { await mobile.close(); }

  const planPath = plans + "/" + plan.id;
  const detail = await (await owner.get(planPath)).json();
  const [row] = detail.findings;
  expect(row).toMatchObject({ title: finding.title, questionPosition: 2, assignee: { id: owner.user.id }, qualityCase: { status: "OPEN" } });
  const savedFinding = await (await auditorApi.get(findings + "/" + row.id)).json();
  expect(savedFinding).toMatchObject({ plan: { id: plan.id }, question: { position: 2, text: secondQuestion }, reporter: { id: auditor.id } });
  const recordPath = "/api/quality/cases/" + row.qualityCase.id;
  const state = async () => (await (await owner.get(recordPath)).json());
  async function transition(client: ApiClient, fields: Record<string, unknown>) {
    await status(await client.post(recordPath + "/transitions", { ...fields, revision: (await state()).revision }), 200);
  }
  await transition(owner, { kind: "plan", actionType: "CORRECTIVE", rootCause: "Tarih alanı isteğe bağlı.", description: "Zorunlu alan kontrolü ekle.",
    assigneeId: auditor.id, dueAt: "2031-03-15" });
  const actionId = (await state()).actions[0].id;
  const complete = { kind: "complete", actionId, result: "Tarih kontrolü eklendi.", evidence: "Örnek kayıtlar kontrol edildi.", evidenceVersionId: null };
  await transition(auditorApi, complete);
  await transition(owner, { kind: "submit" });
  await transition(reviewerApi, { kind: "return", actionId, note: "İkinci örneği de kontrol edin." });
  await page.getByRole("button", { name: planLabel, exact: true }).click();
  const linked = page.getByRole("row").filter({ hasText: finding.title });
  await expect(linked).toContainText("Aksiyon iadeye alındı");
  await transition(auditorApi, { ...complete, evidence: "İki örnek de doğrulandı." });
  await transition(owner, { kind: "submit" });
  await transition(reviewerApi, { kind: "close", note: "İki örnekte de tarih zorunlu." });
  await page.getByRole("button", { name: "Yenile", exact: true }).click();
  await expect(linked).toContainText("Etkinliği doğrulandı ve kapatıldı");
  await linked.getByRole("button", { name: "DÖF-" + row.qualityCase.number + " · Kapalı" }).click();
  await page.getByRole("button", { name: "Bulgu-" + row.number + " · " + finding.title }).click();
  await expect(page.getByRole("link", { name: "denetim-kaniti.png · Sürüm 1" })).toBeVisible();
  await page.getByRole("button", { name: planLabel }).click();
  await expect(page.getByRole("heading", { name: checklist.title + " · Sürüm 1" })).toBeVisible();
  const closed = await state();
  expect(closed.status).toBe("CLOSED");
  expect(closed.events.filter((e: { kind: string }) => e.kind === "Aksiyon tamamlandı").at(-1).actor.id).toBe(auditor.id);
  expect(closed.events.at(-1).actor.id).toBe(reviewer.id);
});

test("concurrent publications and repeated plan submissions preserve a single published revision and its original assignments", async ({ area }) => {
  const { owner, auditorApi, reviewerApi, space } = area;
  const list = newList(area);
  await status(await auditorApi.post(lists, list), 403);
  const published = await Promise.all([owner.post(lists, list), owner.post(lists, list)]);
  expect(published.map(r => r.status()).sort()).toEqual([200, 201]);
  const both = await Promise.all(published.map(r => r.json()));
  expect(both.map(r => r.versionId)).toEqual([list.versionId, list.versionId]);
  const plan = newPlan(area, list.versionId);
  await status(await reviewerApi.post(plans, plan), 403);
  const duplicates = await Promise.all([owner.post(plans, plan), owner.post(plans, plan)]);
  expect(duplicates.map(r => r.status()).sort()).toEqual([200, 201]);
  await status(await owner.post(plans, { ...plan, scope: "Başka kapsam" }), 409);
  const revisions = ["İlk düzenleme?", "İkinci düzenleme?"].map(text => ({ ...list, versionId: randomUUID(), previousSequence: 1, questions: [text] }));
  const responses = await Promise.all(revisions.map(revision => owner.post(lists, revision)));
  expect(responses.map(r => r.status()).sort()).toEqual([201, 409]);
  const winner = revisions[responses.findIndex(r => r.status() === 201)];
  const latest = await (await owner.get(lists + "/" + list.id)).json();
  expect(latest.version).toMatchObject({ id: winner.versionId, sequence: 2, questions: [{ position: 1, text: winner.questions[0] }] });
  await status(await owner.post(lists, winner), 200);
  await status(await owner.post(plans, plan), 200);
  await status(await owner.post(plans, { ...plan, id: randomUUID() }), 409);
  const nextPlan = { ...plan, id: randomUUID(), checklistVersionId: winner.versionId };
  await status(await owner.post(plans, nextPlan), 201);
  const old = await (await reviewerApi.get(plans + "/" + plan.id)).json();
  expect(old.checklistVersion).toMatchObject({ id: list.versionId, sequence: 1, questions: list.questions.map((text, i) => ({ position: i + 1, text })) });
  expect((await (await auditorApi.get(plans + "/" + nextPlan.id)).json()).checklistVersion.id).toBe(winner.versionId);
  for (const [action, expected] of [["AUDIT_CHECKLIST_PUBLISHED", 2], ["INTERNAL_AUDIT_PLANNED", 2]] as const) {
    const log = await (await owner.get("/api/spaces/" + space.id + "/activity?outcome=SUCCESS&action=" + action)).json();
    expect(log.items).toHaveLength(expected);
  }
});

test("finding and photo assignments respect the area, file permission and upload retry", async ({ area }) => {
  const { owner, auditorApi, reviewerApi, reviewer, auditor, space } = area;
  const list = newList(area), plan = newPlan(area, list.versionId);
  await status(await owner.post(lists, list), 201);
  await status(await owner.post(plans, plan), 201);
  const other = await createSpace(owner, { name: "Ayrı denetim alanı " + area.suffix });
  const otherPlans = plans + "?spaceId=" + other.id + "&year=2031";
  await status(await auditorApi.get(otherPlans), 404);
  await status(await owner.post(plans, { ...plan, id: randomUUID(), auditorId: owner.user.id, spaceId: other.id }), 404);
  const finding = newFinding(area, plan.id);
  await status(await owner.post(findings, { ...finding, spaceId: other.id }), 404);
  await status(await auditorApi.post(findings, { ...finding, questionPosition: 3 }), 404);
  await status(await reviewerApi.post(findings, finding), 403);
  const member = "/api/spaces/" + space.id + "/members/" + reviewer.id;
  await status(await owner.patch(member, { role: "CONTRIBUTOR" }), 200);
  await status(await reviewerApi.post(findings, finding), 403);
  const sameFinding = await Promise.all([auditorApi.post(findings, finding), auditorApi.post(findings, finding)]);
  expect(sameFinding.map(r => r.status()).sort()).toEqual([200, 201]);
  await status(await auditorApi.post(findings, { ...finding, questionPosition: 1 }), 409);
  const findingPath = findings + "/" + finding.id;
  const fields = { auditFindingId: finding.id, spaceId: space.id, metadata: JSON.stringify({ title: "Denetim kanıtı", type: "Diğer" }) };
  const upload = { ...fields, uploadId: randomUUID() };
  const image = await evidencePhoto();
  await status(await auditorApi.upload(documents, fields, image), 400);
  await status(await auditorApi.upload(documents, upload, textFile("ornek.txt", "Kanıt açıklaması")), 400);
  await status(await reviewerApi.upload(documents, upload, image), 403);
  expect((await (await owner.get(findingPath)).json()).photos).toEqual([]);
  const response = await auditorApi.upload(documents, upload, image);
  await status(response, 201);
  const saved = await response.json();
  const retry = await auditorApi.upload(documents, upload, image);
  await status(retry, 200);
  expect(await retry.json()).toMatchObject({ id: saved.id, versionId: saved.versionId, replayed: true });
  const photos = (await (await reviewerApi.get(findingPath)).json()).photos;
  expect(photos).toEqual([{ versionId: saved.versionId, documentId: saved.id, sequence: 1, filename: image.name }]);
  const log = await (await owner.get("/api/spaces/" + space.id + "/activity?outcome=SUCCESS&action=AUDIT_FINDING_PHOTO_ADDED")).json();
  expect(log.items).toHaveLength(1);
  expect(log.items[0]).toMatchObject({ objectId: finding.id, userId: auditor.id, metadata: { versionId: saved.versionId } });
  await status(await owner.patch(member, { role: "CUSTOM", permissions: 1 }), 200);
  const limited = await (await reviewerApi.get(findingPath)).json();
  expect(limited).toMatchObject({ id: finding.id, photos: [], canAddPhoto: false });
  await status(await reviewerApi.get(documents + "/" + saved.id + "/file?version=" + saved.versionId), 403);
  expect((await (await auditorApi.get(findingPath)).json()).photos).toHaveLength(1);
});

test("the annual calendar and finding pages keep year boundaries and same-day records in order", async ({ area }) => {
  const list = newList(area);
  await status(await area.owner.post(lists, list), 201);
  const template = newPlan(area, list.versionId);
  const expectedIds: string[] = [];
  const dates = ["2030-12-31", "2031-01-01", ...Array<string>(25).fill("2031-03-04"), "2031-12-31", "2032-01-01"];
  for (const scheduledOn of dates) {
    const id = randomUUID();
    await status(await area.owner.post(plans, { ...template, id, scheduledOn }), 201);
    if (scheduledOn.startsWith("2031")) expectedIds.push(id);
  }
  const path = plans + "?spaceId=" + area.space.id + "&year=2031";
  const first = await (await area.reviewerApi.get(path)).json();
  expect(first.items).toHaveLength(25);
  const second = await (await area.reviewerApi.get(path + "&afterDate=" + first.next.date + "&afterNumber=" + first.next.number)).json();
  expect(second.next).toBeNull();
  expect([...first.items, ...second.items].map(row => row.id)).toEqual(expectedIds);
  await status(await area.owner.get(path + "&afterNumber=" + first.next.number), 400);

  const parent = expectedIds[0];
  const issue = newFinding(area, parent);
  const ordered: string[] = [];
  for (let i = 0; i < 26; i++) {
    const id = randomUUID();
    await status(await area.auditorApi.post(findings, { ...issue, id, title: "Bulgu örneği " + (i + 1) }), 201);
    ordered.unshift(id);
  }
  const firstFindings = await (await area.reviewerApi.get(plans + "/" + parent)).json();
  expect(firstFindings._count.findings).toBe(26);
  expect(firstFindings.findings).toHaveLength(25);
  const tail = await (await area.reviewerApi.get(plans + "/" + parent + "?before=" + firstFindings.nextBefore)).json();
  expect(tail.nextBefore).toBeNull();
  expect([...firstFindings.findings, ...tail.findings].map(f => f.id)).toEqual(ordered);
});

test("a finding keeps the original evidence photo after a document revision and an unsuccessful new attachment", async ({ area }) => {
  const { owner, auditorApi, auditor, space } = area;
  const list = newList(area), plan = newPlan(area, list.versionId), finding = newFinding(area, plan.id);
  await status(await owner.post(lists, list), 201);
  await status(await owner.post(plans, plan), 201);
  await status(await auditorApi.post(findings, finding), 201);
  const initial = await evidencePhoto();
  const fields = { auditFindingId: finding.id, uploadId: randomUUID(), spaceId: space.id, metadata: JSON.stringify({ title: "İlk saha fotoğrafı", type: "Diğer" }) };
  const uploaded = await auditorApi.upload(documents, fields, initial);
  await status(uploaded, 201);
  const photo = await uploaded.json();
  const docPath = documents + "/" + photo.id;
  const state = await (await owner.get(docPath)).json();
  const next = { name: "yeni-goruntu.png", mimeType: "image/png", buffer: createCanvas(8, 8).toBuffer("image/png") };
  const revised = await owner.upload(docPath + "/versions", { revision: String(state.document.revision) }, next);
  await status(revised, 201);
  const head = await (await owner.get(docPath)).json();
  expect(head.currentVersion.sequence).toBe(2);
  expect((await (await owner.get(docPath + "/file")).body()).equals(next.buffer)).toBe(true);
  const readEvidence = async () => (await (await owner.get(findings + "/" + finding.id)).json()).photos;
  const pinned = [{ documentId: photo.id, versionId: photo.versionId, filename: initial.name, sequence: 1 }];
  expect(await readEvidence()).toEqual(pinned);
  expect((await (await owner.get(docPath + "/file?version=" + photo.versionId)).body()).equals(initial.buffer)).toBe(true);

  // The auditor keeps area upload access but cannot read new evidence files. The file and the finding link must roll back together.
  await status(await owner.patch("/api/spaces/" + space.id + "/members/" + auditor.id, { role: "CUSTOM", permissions: 5 }), 200);
  const failedId = randomUUID();
  const used = async () => (await (await owner.get("/api/spaces/" + space.id)).json()).usedBytes;
  const before = await used();
  expect(BigInt(before)).toBeGreaterThan(0n);
  await status(await auditorApi.upload(documents, { ...fields, uploadId: failedId }, next), 403);
  await status(await owner.get(documents + "/" + failedId), 404);
  expect(await used()).toBe(before);
  expect(await readEvidence()).toEqual(pinned);
});
