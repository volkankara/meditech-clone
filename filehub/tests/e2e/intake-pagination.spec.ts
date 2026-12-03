import { adminCredentials, apiClient, createReadyUser, expect, expectLoggedIn, loginViaUi, test, textFile, uniqueSuffix } from "./support";

test("intake: FIFO cursor navigation and server search beyond the first page", async ({ page, playwright }) => {
  const suffix = uniqueSuffix(); const baseURL = String(test.info().project.use.baseURL);
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  const owner = await createReadyUser(playwright, baseURL, admin, { username: `e2e.queue.${suffix}`, displayName: "Queue manager", role: "SYSTEM_ADMIN" });
  const client = await apiClient(playwright, baseURL, owner.username, owner.password);
  try {
    const setup = await client.post("/api/dms/departments", { names: [`Queue ${suffix}`], quotaBytes: String(1024 ** 3) });
    expect(setup.status(), await setup.text()).toBe(201);
    const { intake } = await setup.json() as { intake: { id: string } };
    for (let i = 0; i < 31; i++) {
      const response = await client.upload("/api/dms/documents", { spaceId: intake.id, metadata: JSON.stringify({ title: `Kabul ${suffix} ${i}${i === 30 ? " sayfasonutekbelge" : ""}`, number: `INBOX-${suffix}-${i}`, type: "Diğer" }) }, textFile(`${i}.txt`, `Queue ${i}`));
      expect(response.status(), await response.text()).toBe(201);
    }
    await loginViaUi(page, owner.username, owner.password); await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Kabul", exact: true }).click();
    const rows = page.locator(".dms-version-card"); const pagination = page.locator(".management-pagination");
    await expect(rows).toHaveCount(30);
    await expect(pagination).toContainText("31 belge · Sayfa 1 / 2");
    const first = await rows.locator(".dms-link").allTextContents();
    const cursorResponse = page.waitForResponse((response) => response.url().includes(`/api/dms/intake/${intake.id}?`) && new URL(response.url()).searchParams.has("after"));
    await pagination.getByRole("button", { name: "Sonraki" }).click();
    expect((await cursorResponse).status()).toBe(200);
    await expect(rows).toHaveCount(1); await expect(pagination).toContainText("Sayfa 2 / 2");
    await expect(rows).toContainText("sayfasonutekbelge");
    await pagination.getByRole("button", { name: "Önceki" }).click();
    await expect(rows).toHaveCount(30);
    expect(await rows.locator(".dms-link").allTextContents()).toEqual(first);
    await page.getByLabel("Ara", { exact: true }).fill("sayfasonutekbelge");
    await expect(rows).toHaveCount(1); await expect(pagination).toContainText("1 belge · Sayfa 1 / 1");
    await expect(rows).toContainText("sayfasonutekbelge");
    await page.getByLabel("Ara", { exact: true }).fill("");
    await expect(rows).toHaveCount(30); await expect(pagination).toContainText("31 belge · Sayfa 1 / 2");
  } finally { await client.dispose(); await admin.dispose(); }
});
