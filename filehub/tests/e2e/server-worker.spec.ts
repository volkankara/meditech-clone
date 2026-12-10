import { adminCredentials, apiClient, createReadyUser, createSpace, expect, expectLoggedIn, loginViaUi, test, textFile, uniqueSuffix } from "./support";

test("server extraction completes after uploader closes browser and content appears in UI", async ({ page, playwright }) => {
  const baseURL = String(test.info().project.use.baseURL);
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  const settings = await (await admin.get("/api/dms/settings")).json() as { serverProcessing: boolean };
  test.skip(!settings.serverProcessing, "Dedicated server-processing gate is run with --server-processing");
  const suffix = uniqueSuffix();
  const owner = await createReadyUser(playwright, baseURL, admin, { username: `worker.e2e.${suffix}`, displayName: "Worker Uploader" });
  const client = await apiClient(playwright, baseURL, owner.username, owner.password);
  const space = await createSpace(client, { name: `Worker E2E ${suffix}` });
  await loginViaUi(page, owner.username, owner.password);
  await expectLoggedIn(page);
  await page.getByRole("button", { name: "Belge Merkezi", exact: true }).click();
  await page.getByRole("button", { name: "Belge Yükle" }).click();
  const dialog = page.getByRole("dialog", { name: "Belge yükle" });
  await dialog.locator("select[name=spaceId]").selectOption(space.id);
  await dialog.locator("input[name=file]").setInputFiles(textFile("worker.txt", `WorkerOffline-${suffix} İstanbul içerik araması`));
  await dialog.locator("input[name=title]").fill(`Sunucu Belgesi ${suffix}`);
  await dialog.locator("input[name=number]").fill(`WORKER-${suffix}`);
  await dialog.getByRole("button", { name: "Yükle ve işle" }).click();
  await expect(page.locator(".toast")).toContainText("metin çıkarımı sunucuda tamamlanacak");
  const untrusted = await client.post("/api/dms/suggestions", { filename: "worker.txt", pages: [{ text: "Unscanned input" }] });
  expect(untrusted.status()).toBe(409);
  // Close the uploader immediately: no processing endpoint is called by the browser.
  const context = page.context();
  await page.close();
  await expect.poll(async () => {
    const response = await client.get(`/api/dms/documents?space=${space.id}`);
    const body = await response.json() as { documents: Array<{ currentVersion: { processing: string } | null }> };
    return body.documents[0]?.currentVersion?.processing;
  }, { timeout: 30_000 }).toBe("READY");
  const reopened = await context.newPage();
  await reopened.goto("/");
  await expectLoggedIn(reopened);
  await reopened.getByRole("button", { name: "Belge Merkezi", exact: true }).click();
  await reopened.getByLabel("Ortak alan").selectOption(space.id);
  await expect(reopened.locator(".dms-table tbody tr", { hasText: `Sunucu Belgesi ${suffix}` })).toContainText("Aranabilir");
  const searchable = await client.get(`/api/dms/documents?q=WorkerOffline-${suffix}`);
  const found = await searchable.json() as { total: number; documents: Array<{ id: string; currentVersion: { id: string } }> };
  expect(found.total).toBe(1);
  const tamper = await client.post(`/api/dms/documents/${found.documents[0].id}/processing`, { versionId: found.documents[0].currentVersion.id, pages: [{ text: "Fabricated browser extraction" }] });
  expect(tamper.status()).toBe(409);
  await client.dispose();
  await admin.dispose();
});

test("intake extraction and automatic routing survive uploader page closure", async ({ page, playwright }) => {
  const baseURL = String(test.info().project.use.baseURL);
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  const settings = await (await admin.get("/api/dms/settings")).json() as { serverProcessing: boolean };
  test.skip(!settings.serverProcessing, "Dedicated server-processing gate is run with --server-processing");
  const suffix = uniqueSuffix();
  const owner = await createReadyUser(playwright, baseURL, admin, { username: `routing.e2e.${suffix}`, displayName: "Routing Uploader", role: "SYSTEM_ADMIN", quotaGb: 120 });
  const client = await apiClient(playwright, baseURL, owner.username, owner.password);
  const setup = await client.post("/api/dms/departments", { names: [`Finans Offline ${suffix}`], quotaBytes: String(1024 ** 3) });
  expect(setup.status(), await setup.text()).toBe(201);
  const spaces = await setup.json() as { intake: { id: string }; departments: Array<{ id: string }> };
  const rule = await client.post(`/api/dms/intake/${spaces.intake.id}/rules`, { type: "Fatura", targetSpaceId: spaces.departments[0].id, automatic: true });
  expect(rule.ok()).toBe(true);
  await loginViaUi(page, owner.username, owner.password);
  await expectLoggedIn(page);
  await page.getByRole("button", { name: "Belge Kabul", exact: true }).click();
  const filename = `offline-fatura-${suffix}.txt`;
  await page.getByLabel("Belge kabul dosyası").setInputFiles(textFile(filename, "Fatura no: FI-999 KDV vergi numarası 123456 Ödenecek tutar 10 TL"));
  await expect(page.locator(".toast")).toContainText("metin çıkarımı sunucuda tamamlanacak");
  await page.close();
  await expect.poll(async () => {
    const response = await client.get(`/api/dms/documents?space=${spaces.departments[0].id}`);
    const body = await response.json() as { documents: Array<{ title: string; type: string; currentVersion: { processing: string } }> };
    return body.documents.find((document) => document.title === filename.replace(/\.txt$/, ""))?.type;
  }, { timeout: 30_000 }).toBe("Fatura");
  const intake = await (await client.get(`/api/dms/intake/${spaces.intake.id}`)).json() as { documents: unknown[] };
  expect(intake.documents.length).toBe(0);
  await client.dispose();
  await admin.dispose();
});
