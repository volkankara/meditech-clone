import { adminCredentials, apiClient, createReadyUser, createSpace, expect, expectLoggedIn, loginViaUi, test, uniqueSuffix } from "./support";

test("document search: real cursor navigation, filter reset and typed metadata controls", async ({ page, playwright }) => {
  const suffix = uniqueSuffix();
  const baseURL = String(test.info().project.use.baseURL);
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  const owner = await createReadyUser(playwright, baseURL, admin, { username: `e2e.search.${suffix}`, displayName: `Arama Sahibi ${suffix}` });
  const type = `Arama türü ${suffix}`;
  const created = await admin.post("/api/admin/dms/document-types", { name: type, fields: [{ key: "confirmed", label: "Doğrulandı filtresi", kind: "BOOLEAN" }, { key: "count", label: "Adet filtresi", kind: "NUMBER" }] });
  expect(created.status(), await created.text()).toBe(201);
  const catalogue = await created.json() as { schema: { id: string } };
  const client = await apiClient(playwright, baseURL, owner.username, owner.password);
  const space = await createSpace(client, { name: `Arama alanı ${suffix}` });
  try {
    for (let i = 0; i < 61; i++) {
      const response = await client.upload("/api/dms/documents", { spaceId: space.id, metadata: JSON.stringify({ title: `Sayfalama ${suffix} ${String(i).padStart(2, "0")}${i === 0 ? " özeltekbulgu" : ""}`, number: `SEARCH-${suffix}-${i}`, type, typeSchemaId: catalogue.schema.id, dynamicMetadata: { confirmed: i === 0, count: i }, project: "Ölçek projesi", company: "BURAY", documentDate: "2026-10-01", expiry: "2026-12-31", confidentiality: "INTERNAL", tags: "test", notes: "" }) }, { name: `page-${i}.txt`, mimeType: "text/plain", buffer: Buffer.from(`Search fixture ${suffix} ${i}`) });
      expect(response.status(), await response.text()).toBe(201);
    }
    await loginViaUi(page, owner.username, owner.password);
    await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Merkezi", exact: true }).click();
    const rows = page.locator(".dms-table tbody tr");
    const pagination = page.locator(".management-pagination");
    await expect(rows).toHaveCount(30);
    await expect(pagination).toContainText("61 belge · Sayfa 1 / 3");
    const firstTitles = await rows.locator(".dms-doc-link strong").allTextContents();
    expect(firstTitles).toHaveLength(30);
    const request = page.waitForResponse((response) => response.url().includes("/api/dms/documents?") && new URL(response.url()).searchParams.has("after"));
    await pagination.getByRole("button", { name: "Sonraki" }).click();
    expect((await request).status()).toBe(200);
    await expect(pagination).toContainText("Sayfa 2 / 3");
    await expect(rows).toHaveCount(30);
    const secondTitles = await rows.locator(".dms-doc-link strong").allTextContents();
    expect(secondTitles).toHaveLength(30);
    expect(secondTitles.every((title) => !firstTitles.includes(title))).toBeTruthy();
    await pagination.getByRole("button", { name: "Sonraki" }).click();
    await expect(pagination).toContainText("Sayfa 3 / 3");
    await expect(rows).toHaveCount(1);
    await expect(pagination.getByRole("button", { name: "Sonraki" })).toBeDisabled();
    await pagination.getByRole("button", { name: "Önceki" }).click();
    await expect(pagination).toContainText("Sayfa 2 / 3");
    expect(await rows.locator(".dms-doc-link strong").allTextContents()).toEqual(secondTitles);
    // Numeric fragments may also occur in a random suffix or document number.
    await page.getByLabel("Ara", { exact: true }).fill("özeltekbulgu");
    await expect(rows).toHaveCount(1);
    await expect(pagination).toContainText("Sayfa 1 / 1");
    await page.getByLabel("Ara", { exact: true }).fill("");
    await expect(rows).toHaveCount(30);
    await page.getByLabel(/^Belge türü/).selectOption(type);
    await page.getByText("Gelişmiş arama filtreleri", { exact: true }).click();
    const options = page.locator(".dms-search-options");
    await options.getByLabel("Belge sahibi", { exact: true }).fill("Arama Sahibi");
    await options.getByLabel("Proje filtresi", { exact: true }).fill("ölçek");
    await options.getByLabel(/^Doğrulandı filtresi/).selectOption("false");
    await options.getByLabel(/^Adet filtresi/).fill("0");
    await options.getByRole("button", { name: "Filtreleri uygula" }).click();
    await expect(page.getByText("Aramanıza uygun belge bulunamadı", { exact: true })).toBeVisible();
    await options.getByLabel(/^Doğrulandı filtresi/).selectOption("true");
    await options.getByRole("button", { name: "Filtreleri uygula" }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(`Sayfalama ${suffix} 00`);
    await options.getByRole("button", { name: "Gelişmiş filtreleri temizle" }).click();
    await expect(rows).toHaveCount(30);
    await expect(pagination).toContainText("61 belge · Sayfa 1 / 3");
  } finally {
    await client.dispose();
    await admin.dispose();
  }
});
