import { randomUUID } from "node:crypto";
import type { APIResponse, Page } from "@playwright/test";
import { complaintToday } from "../../server/dms/complaints";
import { adminCredentials, apiClient, createReadyUser, createSpace, expect, loginViaUi, test as base, textFile, uniqueSuffix, type ApiClient } from "./support";

const complaints = "/api/quality/complaints";
type Account = Awaited<ReturnType<typeof createReadyUser>>;
type Staff = { owner: Account; agent: Account; reviewer: Account; ownerApi: ApiClient; agentApi: ApiClient; reviewApi: ApiClient; outside: ApiClient };
type Area = Awaited<ReturnType<typeof createSpace>>;
async function status(res: APIResponse, expected: number) {
  expect(res.status(), await res.text()).toBe(expected);
}
const test = base.extend<{ area: Area }, { staff: Staff }>({
  staff: [async ({ playwright }, provideStaff, info) => {
    const url = String(info.project.use.baseURL);
    const outside = await apiClient(playwright, url, adminCredentials.username, adminCredentials.password);
    const clients = [outside];
    try {
      const suffix = uniqueSuffix();
      const [owner, agent, reviewer] = await Promise.all(["Sorumlu", "Müşteri temsilcisi", "Kontrolör"].map((displayName, i) =>
        createReadyUser(playwright, url, outside, { username: "complaint." + i + "." + suffix, displayName })));
      async function login(account: Account) {
        const client = await apiClient(playwright, url, account.username, account.password);
        clients.push(client);
        return client;
      }
      await provideStaff({ owner, agent, reviewer, outside, ownerApi: await login(owner), agentApi: await login(agent), reviewApi: await login(reviewer) });
    } finally {
      await Promise.all(clients.map(client => client.dispose()));
    }
  }, { scope: "worker" }],
  area: async ({ staff }, provideArea) => {
    const area = await createSpace(staff.ownerApi, { name: "Şikâyet alanı " + uniqueSuffix() });
    for (const [userId, role] of [[staff.agent.id, "CONTRIBUTOR"], [staff.reviewer.id, "REVIEWER"]]) {
      await status(await staff.ownerApi.post("/api/spaces/" + area.id + "/members", { userId, role }), 201);
    }
    await provideArea(area);
  },
});
test.use({ actionTimeout: 15_000 });

function intake(area: Area, staff: Staff) {
  return { id: randomUUID(), spaceId: area.id, company: "Örnek Ray", referenceKind: "PRODUCT", reference: "P-17", channel: "PHONE",
    title: "Teslimat kaydı " + uniqueSuffix(), description: "Teslimat belgesinin eki eksik.", receivedOn: "2020-01-01", responseDueOn: "2020-01-03",
    ownerId: staff.owner.id, teamIds: [staff.agent.id] };
}
async function openArea(page: Page, user: Account, area: Area) {
  await loginViaUi(page, user.username, user.password, "/#kalite-merkezi");
  await page.getByLabel("Şikâyet alanı", { exact: true }).selectOption(area.id);
}
async function publishEvidence(area: Area, staff: Staff) {
  const title = "Teslim tutanağı " + uniqueSuffix();
  const res = await staff.ownerApi.upload("/api/dms/documents", { spaceId: area.id, metadata: JSON.stringify({ title, type: "Diğer" }) }, textFile("teslim.txt", "Teslim kaydı."));
  await status(res, 201);
  const { id, versionId } = await res.json();
  const path = "/api/dms/documents/" + id;
  const read = async () => (await staff.ownerApi.get(path)).json();
  if (!(await (await staff.ownerApi.get("/api/dms/settings")).json()).serverProcessing) {
    await status(await staff.ownerApi.post(path + "/processing", { versionId, pages: [{ text: "Teslim kaydı." }], processor: "e2e" }), 200);
  }
  await expect.poll(async () => (await read()).currentVersion.processing).toBe("READY");
  const submitted = await staff.ownerApi.post(path + "/submit", { revision: (await read()).document.revision });
  expect(submitted.ok(), await submitted.text()).toBeTruthy();
  const approved = await staff.reviewApi.post(path + "/decision", { revision: (await read()).document.revision, action: "approve" });
  expect(approved.ok(), await approved.text()).toBeTruthy();
  return { id, versionId, title };
}

test("a team member records the customer's dated reply, resolves directly and attaches later evidence through the portal", async ({ area, staff, page, browser, baseURL }) => {
  const input = intake(area, staff);
  const proof = await publishEvidence(area, staff);
  await openArea(page, staff.owner, area);
  await page.getByRole("button", { name: "Yeni şikâyet", exact: true }).click();
  await page.getByLabel("Müşteri firması").fill(input.company);
  await page.getByLabel("Alım kanalı").selectOption(input.channel);
  await page.getByLabel("Referans türü").selectOption(input.referenceKind);
  await page.getByLabel("Proje veya ürün referansı").fill(input.reference);
  await page.getByLabel("Şikâyet başlığı").fill(input.title);
  await page.getByLabel("Şikâyetin açıklaması").fill(input.description);
  await page.getByLabel("Şikâyetin alındığı tarih").fill(input.receivedOn);
  await page.getByLabel("Son yanıt tarihi").fill(input.responseDueOn);
  await page.getByLabel("Şikâyet sorumlusu").selectOption(staff.owner.id);
  await page.getByLabel("Çözüm ekibi").selectOption(staff.agent.id);
  await page.getByRole("button", { name: "Şikâyeti kaydet" }).click();
  await expect(page.getByRole("heading", { name: new RegExp(input.title) })).toBeVisible();
  await expect(page.getByRole("button", { name: "Doğrudan çöz" })).toBeDisabled();
  const list = complaints + "?spaceId=" + area.id + "&filter=late";
  const [saved] = (await (await staff.ownerApi.get(list)).json()).items;
  expect(saved).toMatchObject({ title: input.title, outcome: "OPEN", overdue: true });
  const record = complaints + "/" + saved.id;
  const label = "Şikâyet-" + saved.number + " · " + input.title;
  const member = await browser.newPage({ baseURL });
  try {
    await openArea(member, staff.agent, area);
    await member.getByLabel("Şikâyet filtresi").selectOption("late");
    await member.getByRole("button", { name: label }).click();
    await member.getByRole("button", { name: "Müşteri yanıtı ekle" }).click();
    await member.getByLabel("Müşteriye yanıt tarihi").fill("2020-01-04");
    await member.getByLabel("Müşteriye verilen yanıt").fill("Eksik belge müşteriye iletildi.");
    await member.getByRole("button", { name: "Müşteri yanıtını kaydet" }).click();
    await expect(member.getByText("04 Oca 2020 · 3 gün", { exact: true })).toBeVisible();
    expect((await (await staff.ownerApi.get(list)).json()).items).toEqual([]);
    await member.getByRole("button", { name: "Doğrudan çöz" }).click();
    await member.getByLabel("Çözüm açıklaması").fill("Müşteri eki teslim aldığını doğruladı.");
    await member.getByRole("button", { name: "Çözümü kaydet" }).click();
    await expect(member.getByText("Müşteri eki teslim aldığını doğruladı.")).toBeVisible();
    await member.getByRole("button", { name: "Not veya kanıt ekle" }).click();
    await member.getByLabel("Takip notu").fill("Sonradan gelen teslim tutanağı eklendi.");
    await member.getByLabel("Kanıt belgesi").selectOption(proof.versionId);
    await member.getByRole("button", { name: "Takip kaydını ekle" }).click();
    await member.getByRole("button", { name: proof.title + " · Sürüm 1" }).click();
    await expect(member.getByRole("dialog", { name: proof.title })).toBeVisible();
  } finally { await member.close(); }
  const state = await (await staff.reviewApi.get(record)).json();
  expect(state).toMatchObject({ outcome: "RESOLVED", qualityCase: null, canHandle: false, responseDays: 3, team: [{ id: staff.agent.id }] });
  expect(state.events.map((row: { kind: string }) => row.kind)).toEqual(["RESPONSE", "RESOLUTION", "NOTE"]);
  expect(state.events[0]).toMatchObject({ respondedOn: "2020-01-04T00:00:00.000Z", actor: { username: staff.agent.username } });
  expect(state.events[2].evidenceDocument).toMatchObject({ id: proof.versionId, document: { id: proof.id } });
  const indicators=await (await staff.agentApi.get("/api/quality/indicators?spaceId="+area.id)).json();
  expect(indicators.averageDays).toBe(3);
  expect(indicators.responses).toEqual([{id:saved.id,title:input.title,number:saved.number,days:3}]);
  await page.getByRole("button",{name:"Şikâyet listesine dön"}).click();
  await page.getByLabel("Gösterge alanı").selectOption(area.id);
  const metrics=page.locator("section").filter({has:page.getByRole("heading",{name:"Kalite göstergeleri",exact:true})}).last();
  await metrics.getByText("Ortalama ilk müşteri yanıtı · 3 gün · 1 yanıtlı şikâyet").click();
  await metrics.getByRole("button",{name:label}).click();
  await expect(page.getByRole("heading",{name:new RegExp(input.title)})).toBeVisible();
  await status(await staff.ownerApi.post(record + "/case", { ownerId: staff.owner.id, dueAt: complaintToday() }), 409);
});

test("an escalated complaint stays overdue until its first reply and shows its independently closed DÖF in both directions", async ({ area, staff, page }) => {
  const input = intake(area, staff);
  await status(await staff.ownerApi.post(complaints, input), 201);
  await openArea(page, staff.agent, area);
  await page.getByRole("button", { name: new RegExp(input.title) }).click();
  await page.getByRole("button", { name: "Şikâyetten DÖF aç" }).click();
  await page.getByLabel("DÖF sorumlusu").selectOption(staff.owner.id);
  await page.getByLabel("DÖF hedef tarihi").fill(complaintToday());
  await page.getByRole("button", { name: "Bağlantılı DÖF aç" }).click();
  await expect(page.getByRole("heading", { name: new RegExp("^DÖF-.*" + input.title) })).toBeVisible();
  const record = complaints + "/" + input.id;
  const detail = await (await staff.ownerApi.get(record)).json();
  expect(detail).toMatchObject({ outcome: "ESCALATED", overdue: true, qualityCase: { reporter: { id: staff.agent.id } } });
  expect((await (await staff.ownerApi.get(complaints + "?spaceId=" + area.id + "&filter=late")).json()).items[0].id).toBe(input.id);
  const casePath = "/api/quality/cases/" + detail.qualityCase.id;
  const state = async () => (await staff.ownerApi.get(casePath)).json();
  expect((await state()).complaint).toMatchObject({ id: input.id, number: detail.number });
  const transition = async (client: ApiClient, fields: Record<string, unknown>) =>
    status(await client.post(casePath + "/transitions", { revision: (await state()).revision, ...fields }), 200);
  await transition(staff.ownerApi, { kind: "plan", rootCause: "Ek listesi eksik.", description: "Listeyi düzelt.", assigneeId: staff.agent.id, dueAt: complaintToday() });
  const actionId = (await state()).actions[0].id;
  await transition(staff.agentApi, { kind: "complete", actionId, result: "Liste düzeltildi.", evidence: "Teslim formu incelendi.", evidenceVersionId: null });
  await transition(staff.ownerApi, { kind: "submit" });
  await transition(staff.reviewApi, { kind: "close", note: "İkinci teslimatta doğrulandı." });
  await page.getByRole("button", { name: "Şikâyet-" + detail.number + " · " + input.title }).click();
  await expect(page.getByRole("button", { name: "DÖF-" + detail.qualityCase.number + " · Kapalı" })).toBeVisible();
  await expect(page.getByText("Yanıt gecikti", { exact: true })).toBeVisible();
  await status(await staff.agentApi.post(record + "/events", { id: randomUUID(), kind: "RESPONSE", respondedOn: complaintToday(), note: "Sonuç müşteriye bildirildi." }), 201);
  await status(await staff.agentApi.post(record + "/events", { id: randomUUID(), kind: "RESOLUTION", note: "İkinci sonuç" }), 409);
  expect((await (await staff.ownerApi.get(complaints + "?spaceId=" + area.id + "&filter=late")).json()).items).toEqual([]);
});

test("complaint retries, concurrent outcomes, dated evidence and area permissions preserve a single history", async ({ area, staff }) => {
  const input = intake(area, staff);
  const create = () => staff.ownerApi.post(complaints, input);
  expect((await Promise.all([create(), create()])).map(r => r.status()).sort()).toEqual([200, 201]);
  await status(await staff.ownerApi.post(complaints, { ...input, title: "Başka kayıt" }), 409);
  await status(await staff.reviewApi.post(complaints, { ...input, id: randomUUID() }), 403);
  await status(await staff.ownerApi.post(complaints, { ...input, id: randomUUID(), responseDueOn: "2019-12-31" }), 400);
  await status(await staff.ownerApi.post(complaints, { ...input, id: randomUUID(), teamIds: [staff.outside.user.id] }), 403);
  const detail = complaints + "/" + input.id;
  const eventPath = detail + "/events";
  const response = { id: randomUUID(), kind: "RESPONSE", note: "İlk yanıt", respondedOn: "2020-01-03" };
  await status(await staff.outside.get(detail), 404);
  await status(await staff.outside.get(complaints + "?spaceId=" + area.id), 404);
  await status(await staff.reviewApi.post(eventPath, response), 403);
  await status(await staff.ownerApi.post(eventPath, { ...response, respondedOn: "2019-12-31" }), 400);
  await status(await staff.ownerApi.post(eventPath, { ...response, evidenceVersionId: randomUUID() }), 404);
  expect((await (await staff.ownerApi.get(detail)).json()).events).toEqual([]);
  const reply = () => staff.agentApi.post(eventPath, response);
  expect((await Promise.all([reply(), reply()])).map(r => r.status()).sort()).toEqual([200, 201]);
  await status(await staff.agentApi.post(eventPath, { ...response, note: "Değişmiş yanıt" }), 409);
  const resolve = () => staff.ownerApi.post(eventPath, { id: randomUUID(), kind: "RESOLUTION", note: "Müşteri kabul etti." });
  const open = () => staff.agentApi.post(detail + "/case", { ownerId: staff.owner.id, dueAt: complaintToday() });
  const [resolution, escalation] = await Promise.all([resolve(), open()]);
  expect([resolution.status(), escalation.status()].sort()).toEqual([201, 409]);
  const state = await (await staff.reviewApi.get(detail)).json();
  expect(state.events.filter((e: { kind: string }) => e.kind === "RESPONSE")).toHaveLength(1);
  expect(state.events.filter((e: { kind: string }) => e.kind === "RESOLUTION")).toHaveLength(resolution.status() === 201 ? 1 : 0);
  expect(Boolean(state.qualityCase)).toBe(escalation.status() === 201);
  const second = { ...input, id: randomUUID(), responseDueOn: complaintToday() };
  await status(await staff.ownerApi.post(complaints, second), 201);
  const openSecond = () => staff.agentApi.post(complaints + "/" + second.id + "/case", { ownerId: staff.owner.id, dueAt: complaintToday() });
  const memberPath = "/api/spaces/" + area.id + "/members/" + staff.agent.id;
  await status(await staff.ownerApi.patch(memberPath, { role: "VIEWER" }), 200);
  expect(await (await staff.agentApi.get(complaints + "/" + second.id)).json()).toMatchObject({ canHandle: true, canOpenCase: false });
  await status(await openSecond(), 403);
  await status(await staff.ownerApi.patch(memberPath, { role: "CONTRIBUTOR" }), 200);
  const duplicates = await Promise.all([openSecond(), openSecond()]);
  expect(duplicates.map(r => r.status()).sort()).toEqual([200, 201]);
  expect((await duplicates[0].json()).id).toBe((await duplicates[1].json()).id);
  expect((await (await staff.ownerApi.get(complaints + "?spaceId=" + area.id + "&filter=late")).json()).items).toEqual([]);
  await status(await staff.outside.get("/api/quality/cases/" + (await duplicates[0].json()).id), 404);
});
