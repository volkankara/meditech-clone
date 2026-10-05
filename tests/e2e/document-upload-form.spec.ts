import { mkdir } from "node:fs/promises";
import path from "node:path";
import { adminCredentials, apiClient, createReadyUser, createSpace, expect, expectLoggedIn, loginViaUi, selectUploadDocumentType, test, textFile, uniqueSuffix } from "./support";

test("upload searches 240 managed types with Turkish normalization, bounded results and keyboard selection", async ({ page, playwright }) => {
  test.setTimeout(180_000);
  const baseURL = String(test.info().project.use.baseURL), suffix = uniqueSuffix();
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  const names = Array.from({ length: 240 }, (_, index) => `Ölçüm değerlendirme ${String(index).padStart(3, "0")} ${suffix}`);
  try {
    // Persist actual managed definitions, rather than mocking a large dropdown response.
    for (let offset = 0; offset < names.length; offset += 8) {
      await Promise.all(names.slice(offset, offset + 8).map(async (name) => {
        const response = await admin.post("/api/admin/dms/document-types", { name, fields: [{ key: "reference", label: "Ölçüm referansı", kind: "TEXT", required: true }] });
        expect(response.status(), await response.text()).toBe(201);
      }));
    }
    const owner = await createReadyUser(playwright, baseURL, admin, { username: `upload.catalogue.${suffix}`, displayName: "Catalogue Upload Owner" });
    const client = await apiClient(playwright, baseURL, owner.username, owner.password);
    try {
      const space = await createSpace(client, { name: `Large catalogue ${suffix}` });
      await loginViaUi(page, owner.username, owner.password); await expectLoggedIn(page);
      await page.getByRole("button", { name: "Belge Merkezi", exact: true }).click();
      await page.getByRole("button", { name: "Belge Yükle", exact: true }).click();
      const upload = page.getByRole("dialog", { name: "Belge yükle", exact: true });
      const picker = upload.getByRole("combobox", { name: "Belge türü *", exact: true });
      const options = upload.getByRole("listbox", { name: "Belge türü seçenekleri", exact: true }).getByRole("option");
      await expect(upload.locator("input[name=project]")).toHaveCount(0);
      await picker.fill(`OLCUM DEGERLENDIRME`);
      await expect(options).toHaveCount(40);
      await expect(upload.locator(".dms-type-result")).toContainText("240 eşleşme");
      await expect(upload.locator(".dms-type-result")).toContainText("İlk 40");
      const screenshots = path.resolve(".local/qa/upload-type-picker");
      await mkdir(screenshots, { recursive: true });
      for (const width of [390, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await picker.fill("OLCUM DEGERLENDIRME");
        await expect(upload.getByRole("listbox")).toBeVisible();
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
        const bounds = (await upload.locator(".dms-type-menu").boundingBox())!;
        expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
        await page.screenshot({ path: path.join(screenshots, `${width}.png`) });
      }
      await picker.press("End");
      await expect(picker).toHaveAttribute("aria-activedescendant", /-option-39$/);
      await picker.press("Home");
      await expect(picker).toHaveAttribute("aria-activedescendant", /-option-0$/);
      await picker.press("ArrowDown");
      await expect(picker).toHaveAttribute("aria-activedescendant", /-option-1$/);
      await picker.press("ArrowUp");
      await picker.press("Escape");
      await expect(upload).toBeVisible();
      await expect(picker).toHaveAttribute("aria-expanded", "false");
      await picker.click();
      await expect(picker).toHaveAttribute("aria-expanded", "true");
      await picker.fill(`olmayan-tur-${suffix}`);
      await expect(options).toHaveCount(0);
      await picker.press("ArrowDown"); await picker.press("Enter");
      await expect(upload.locator(".dms-type-result")).toContainText("Eşleşen tür yok");
      await picker.press("Escape"); await expect(picker).toHaveValue("Diğer");
      await picker.fill(`OLCUM DEGERLENDIRME 239 ${suffix.toUpperCase()}`);
      await expect(options).toHaveCount(1);
      await picker.press("Enter"); await expect(picker).toHaveValue(names[239]);
      await upload.getByLabel("Ölçüm referansı *", { exact: false }).fill("OLCUM-239");
      // Re-selecting the same type must not clear its already completed business fields.
      await selectUploadDocumentType(upload, names[239]);
      await expect(upload.getByLabel("Ölçüm referansı *", { exact: false })).toHaveValue("OLCUM-239");
      await upload.locator("select[name=spaceId]").selectOption(space.id);
      await upload.locator("input[name=file]").setInputFiles(textFile("catalogue.txt", "Proje: Gizli öneri projesi\nÖlçüm sonuçları ve kabul kayıtları."));
      await expect(upload.locator(".dms-analysis")).toContainText(/önerildi|çıkarılamadı|okunamadı/);
      const title = `Ölçekli katalog belgesi ${suffix}`;
      await upload.locator("input[name=title]").fill(title);
      await upload.getByRole("button", { name: "Yükle ve işle", exact: true }).click();
      await expect(upload).toHaveCount(0);
      const listing = await (await client.get(`/api/dms/documents?space=${space.id}`)).json() as { documents: Array<{ id: string; title: string }> };
      const record = listing.documents.find((row) => row.title === title)!;
      expect(record).toBeTruthy();
      const saved = await (await client.get(`/api/dms/documents/${record.id}`)).json() as { document: { type: string; project: string; dynamicMetadata: unknown } };
      expect(saved.document.type).toBe(names[239]); expect(saved.document.project).toBe("");
      expect(saved.document.dynamicMetadata).toEqual({ reference: "OLCUM-239" });
      await page.getByRole("dialog", { name: title, exact: true }).getByRole("button", { name: "Kapat", exact: true }).click();
      await page.getByRole("button", { name: "Belge Yükle", exact: true }).click();
      await picker.focus(); await picker.press("Escape"); await expect(upload).toBeVisible();
      await picker.press("Escape"); await expect(upload).toHaveCount(0);
    } finally { await client.dispose(); }
  } finally { await admin.dispose(); }
});

test("deactivated supplier type disappears from upload while historical metadata and project remain intact", async ({ page, playwright }) => {
  const baseURL = String(test.info().project.use.baseURL), suffix = uniqueSuffix();
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  try {
    const response = await admin.post("/api/admin/dms/document-types", { name: `Tedarikçi Değerlendirmesi ${suffix}`, fields: [{ key: "reference", label: "Tedarikçi referansı", kind: "TEXT" }] });
    expect(response.status(), await response.text()).toBe(201);
    const type = await response.json() as { id: string; name: string; schema: { id: string; fields: unknown[] } };
    const space = await createSpace(admin, { name: `Historical upload ${suffix}` });
    const metadata = { title: `Korunan geçmiş belge ${suffix}`, type: type.name, typeSchemaId: type.schema.id, project: "Geçmiş proje", dynamicMetadata: { reference: "TED-501" } };
    const created = await admin.upload("/api/dms/documents", { spaceId: space.id, metadata: JSON.stringify(metadata) }, textFile("historical.txt", "Önceki kayıt korunacak."));
    expect(created.status(), await created.text()).toBe(201);
    const document = await created.json() as { id: string; versionId: string };
    const deactivate = await admin.post(`/api/admin/dms/document-types/${type.id}`, { revision: 1, active: false, fields: type.schema.fields });
    expect(deactivate.ok(), await deactivate.text()).toBeTruthy();
    const catalogue = await (await admin.get("/api/dms/settings")).json() as { documentTypes: string[] };
    expect(catalogue.documentTypes).not.toContain(type.name);
    const after = await (await admin.get(`/api/dms/documents/${document.id}`)).json() as { document: { type: string; project: string; typeSchemaId: string; dynamicMetadata: unknown; currentVersionId: string } };
    expect(after.document.type).toBe(type.name); expect(after.document.project).toBe(metadata.project);
    expect(after.document.typeSchemaId).toBe(type.schema.id); expect(after.document.dynamicMetadata).toEqual(metadata.dynamicMetadata);
    expect(after.document.currentVersionId).toBe(document.versionId);
    const rejected = await admin.upload("/api/dms/documents", { spaceId: space.id, metadata: JSON.stringify({ ...metadata, title: "Yeni kayıt engellenmeli" }) }, textFile("blocked.txt", "Yeni kayıt engellenmeli."));
    expect(rejected.status()).toBe(409);
    await loginViaUi(page, adminCredentials.username, adminCredentials.password); await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Merkezi", exact: true }).click();
    await page.getByRole("button", { name: "Belge Yükle", exact: true }).click();
    const upload = page.getByRole("dialog", { name: "Belge yükle", exact: true });
    await upload.getByRole("combobox", { name: "Belge türü *", exact: true }).fill(type.name);
    await expect(upload.getByRole("listbox", { name: "Belge türü seçenekleri", exact: true }).getByRole("option")).toHaveCount(0);
    await upload.getByRole("button", { name: "Vazgeç", exact: true }).click();
    await page.getByRole("button", { name: new RegExp(metadata.title) }).click();
    const detail = page.getByRole("dialog", { name: metadata.title, exact: true });
    await detail.getByRole("tab", { name: "Belge bilgileri", exact: true }).click();
    await expect(detail.locator("select[name=type]")).toHaveValue(type.name);
    await expect(detail.locator("input[name=project]")).toHaveValue(metadata.project);
    await expect(detail.getByLabel("Tedarikçi referansı", { exact: false })).toHaveValue("TED-501");
    await detail.locator("input[name=company]").fill("Geçmiş kayıt düzenlenebilir");
    await detail.getByRole("button", { name: "Bilgileri kaydet", exact: true }).click();
    await expect(page.locator(".toast")).toContainText("Belge bilgileri yeni bir taslak sürümüne kaydedildi.");
    await expect(detail.locator("input[name=project]")).toHaveValue(metadata.project);
  } finally { await admin.dispose(); }
});
