import { adminCredentials, apiClient, createReadyUser, createSpace, expect, expectLoggedIn, loginViaUi, test, textFile, uniqueSuffix } from "./support";
import { mkdir } from "node:fs/promises";

test("retention review: owner requests and two distinct users approve in the browser; evidence explicitly preserves files", async ({ page, playwright }) => {
  const baseURL = String(test.info().project.use.baseURL), suffix = uniqueSuffix();
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  const people = await Promise.all(["owner", "first", "second"].map((role) => createReadyUser(playwright, baseURL, admin, { username: `review.ui.${role}.${suffix}`, displayName: `Review UI ${role}` })));
  const clients = await Promise.all(people.map((person) => apiClient(playwright, baseURL, person.username, person.password)));
  const owner = clients[0], typeName = `Review UI type ${suffix}`;
  const typeResponse = await admin.post("/api/admin/dms/document-types", { name: typeName, fields: [] }); expect(typeResponse.status(), await typeResponse.text()).toBe(201);
  const type = await typeResponse.json() as { id: string };
  const policyResponse = await admin.post("/api/admin/dms/retention-policies", { name: `Review UI policy ${suffix}`, typeId: type.id, active: true, rule: { basis: "DOCUMENT_DATE", disposition: "REVIEW", retentionDays: 1, requiredApprovals: 2 } });
  expect(policyResponse.status(), await policyResponse.text()).toBe(201); const policy = await policyResponse.json() as { schema: { id: string } };
  const space = await createSpace(owner, { name: `Review UI space ${suffix}` });
  for (const person of people.slice(1)) { const member = await owner.post(`/api/spaces/${space.id}/members`, { userId: person.id, role: "REVIEWER" }); expect(member.ok(), await member.text()).toBe(true); }
  const title = `Review UI document ${suffix}`, file = textFile("review.txt", "Retained browser review file");
  const uploaded = await owner.upload("/api/dms/documents", { spaceId: space.id, metadata: JSON.stringify({ title, type: typeName, documentDate: "2020-01-01" }) }, file);
  expect(uploaded.status(), await uploaded.text()).toBe(201); const document = await uploaded.json() as { id: string; versionId: string };
  const settings = await (await owner.get("/api/dms/settings")).json() as { serverProcessing: boolean };
  if (!settings.serverProcessing) {
    const processed = await owner.post(`/api/dms/documents/${document.id}/processing`, { versionId: document.versionId, pages: [{ number: 1, text: file.buffer.toString("utf8"), confidence: 100 }], processor: "retention-review-e2e" }); expect(processed.ok(), await processed.text()).toBe(true);
  } else await expect.poll(async () => (await (await owner.get(`/api/dms/documents/${document.id}`)).json() as { currentVersion: { processing: string } }).currentVersion.processing, { timeout: 30_000 }).toBe("READY");
  const archive = await owner.post(`/api/dms/documents/${document.id}/archive`, { revision: 1 }); expect(archive.ok(), await archive.text()).toBe(true);
  const pin = await owner.post(`/api/dms/documents/${document.id}/retention`, { revision: 2, schemaId: policy.schema.id, reason: "Tarayıcı kurumsal politika bağlantısı" }); expect(pin.ok(), await pin.text()).toBe(true);
  const open = async (index: number) => {
    await loginViaUi(page, people[index].username, people[index].password); await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Merkezi", exact: true }).click(); await page.getByRole("button", { name: /^Kayıt arşivi/ }).click();
    await page.getByRole("button", { name: new RegExp(title) }).click();
    const detail = page.getByRole("dialog", { name: title }); await detail.getByRole("tab", { name: "Saklama", exact: true }).click(); return detail;
  };
  try {
    const detail = await open(0);
    await detail.getByLabel("İnceleme gerekçesi").fill("Belge yaşam döngüsü tarayıcı değerlendirmesi");
    await detail.getByRole("button", { name: "İnceleme talebi oluştur", exact: true }).click();
    await expect(detail.getByRole("heading", { name: "İnceleme onayları bekleniyor", exact: true })).toBeVisible();
    await expect(detail.getByRole("button", { name: "İncelemeyi değerlendir" })).toHaveCount(0);
    for (const index of [1, 2]) {
      await page.context().clearCookies(); const approverDetail = await open(index);
      await approverDetail.getByRole("button", { name: "İncelemeyi değerlendir", exact: true }).click();
      await approverDetail.getByLabel("İnceleme gerekçesi").fill(`Ayrı yetkili kişi ${index} gerekçeli kararı`);
      await approverDetail.getByRole("button", { name: "Kararı kaydet", exact: true }).click();
      if (index === 1) await expect(approverDetail.getByText("1/2 farklı onay", { exact: false })).toBeVisible();
      else {
        await expect(approverDetail.getByRole("heading", { name: "İnceleme onaylandı — fiziksel imha yapılmadı", exact: true })).toBeVisible();
        await approverDetail.getByText("İnceleme kanıtı — silme yapılmadı", { exact: true }).click();
        await expect(approverDetail.getByText("SHA-256 bütünlük özeti:", { exact: false })).toBeVisible();
        await expect(approverDetail.getByText("Bu özet elektronik imza veya fiziksel imha tutanağı değildir", { exact: false })).toBeVisible();
        await approverDetail.getByText("SHA-256 bütünlük özeti:", { exact: false }).scrollIntoViewIfNeeded();
        await mkdir(".local/qa", { recursive: true });
        await page.screenshot({ path: ".local/qa/retention-review-evidence.png", fullPage: false });
      }
    }
    const response = await owner.context.get(`/api/dms/documents/${document.id}/file`); expect(response.ok(), await response.text()).toBe(true); expect(await response.body()).toEqual(file.buffer);
  } finally { await Promise.all(clients.map((client) => client.dispose())); await admin.dispose(); }
});
