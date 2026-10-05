import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { adminCredentials, apiClient, createReadyUser, createSpace, expect, expectLoggedIn, loginViaUi, test, textFile, uniqueSuffix } from "./support";

// Focused DMS acceptance, not a WCAG certification or an audit of the whole FileHub portal.
const viewports = [{ width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1280, height: 800 }];

async function expectPageFits(page: Page) {
  try {
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: "Page must not require horizontal scrolling; tables may scroll inside their own wrapper" }).toBeLessThanOrEqual(1);
  } catch (error) {
    console.log("DMS overflow geometry", await page.evaluate(() => Array.from(document.querySelectorAll("main *")).map((element) => {
      const bounds = element.getBoundingClientRect();
      return { tag: element.tagName, class: element.className, x: Math.round(bounds.x), right: Math.round(bounds.right), width: Math.round(bounds.width) };
    }).filter((row) => row.width > 0 && row.right > document.documentElement.clientWidth + 1).slice(0, 30)));
    await screenshot(page, `overflow-${page.viewportSize()!.width}`);
    throw error;
  }
}

async function expectDialogFits(page: Page, dialog: Locator) {
  await expect(dialog).toBeVisible();
  const viewport = page.viewportSize()!, bounds = (await dialog.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(-1);
  expect(bounds.y).toBeGreaterThanOrEqual(-1);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height + 1);
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await expect(dialog).toHaveAttribute("aria-modal", "true");
}

async function expectTrapAndEscape(page: Page, dialog: Locator, last: Locator, opener: Locator) {
  const first = dialog.getByRole("button", { name: "Pencereyi kapat", exact: true });
  await last.focus(); await page.keyboard.press("Tab"); await expect(first).toBeFocused();
  await page.keyboard.press("Shift+Tab"); await expect(last).toBeFocused();
  await page.keyboard.press("Escape"); await expect(dialog).toHaveCount(0); await expect(opener).toBeFocused();
}

async function screenshot(page: Page, name: string) {
  const directory = path.resolve(".local/qa/dms-accessibility");
  await mkdir(directory, { recursive: true });
  // Fixed dialogs belong to the viewport; a full-page capture can misplace them in a tall document.
  await page.screenshot({ path: path.join(directory, `${name}.png`), fullPage: await page.getByRole("dialog").count() === 0 });
}

test("DMS ordinary owner: real dynamic-field upload, responsive detail panels, keyboard tabs and modal focus", async ({ page, playwright }) => {
  const baseURL = String(test.info().project.use.baseURL), suffix = uniqueSuffix();
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  const typeName = `Erişilebilirlik türü ${suffix}`;
  const type = await admin.post("/api/admin/dms/document-types", { name: typeName, fields: [{ key: "reference", label: "Departman referansı", kind: "TEXT", required: true }] });
  expect(type.status(), await type.text()).toBe(201);
  const owner = await createReadyUser(playwright, baseURL, admin, { username: `a11y.owner.${suffix}`, displayName: "DMS Acceptance Owner" });
  const client = await apiClient(playwright, baseURL, owner.username, owner.password);
  const space = await createSpace(client, { name: `DMS erişilebilirlik ${suffix}` });
  const title = `Departman belge süreçleri ve kontrollü kurumsal kayıt ${suffix}`;
  try {
    await loginViaUi(page, owner.username, owner.password); await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Merkezi", exact: true }).click();
    await expect(page.getByRole("button", { name: "Belge türlerini yönet" })).toHaveCount(0);
    const uploadButton = page.getByRole("button", { name: "Belge Yükle", exact: true });
    await uploadButton.click();
    const upload = page.getByRole("dialog", { name: "Belge yükle", exact: true });
    await upload.getByRole("combobox", { name: /^Ortak alan/ }).selectOption(space.id);
    await upload.locator("input[name=file]").setInputFiles(textFile("a11y.txt", `Kural eşleşmesi olmayan test içeriği ${suffix}`));
    await upload.locator("select[name=type]").selectOption(typeName);
    await upload.locator("input[name=title]").fill(title);
    const reference = upload.getByRole("textbox", { name: "Departman referansı * Hassas bilgi; denetim izinde değer gizlenir.", exact: true });
    await expect(reference).toBeVisible();
    await upload.getByRole("button", { name: "Yükle ve işle", exact: true }).click();
    await expect(reference).toBeFocused();
    expect(await reference.evaluate((element) => (element as HTMLInputElement).validity.valueMissing)).toBe(true);
    await reference.fill(`ERISIM-${suffix}`);
    await upload.getByRole("button", { name: "Yükle ve işle", exact: true }).click();
    const detail = page.getByRole("dialog", { name: title, exact: true });
    await expect(detail).toBeVisible();
    await detail.getByRole("button", { name: "Kapat", exact: true }).click();
    const documentButton = page.getByRole("button", { name: new RegExp(title) });
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await expectPageFits(page);
      await uploadButton.focus(); await page.keyboard.press("Enter");
      await expectDialogFits(page, upload);
      await expectTrapAndEscape(page, upload, upload.getByRole("button", { name: "Vazgeç", exact: true }), uploadButton);
      await documentButton.focus(); await page.keyboard.press("Enter");
      await expectDialogFits(page, detail);
      const tabs = detail.getByRole("tablist", { name: "Belge detayları", exact: true });
      const preview = tabs.getByRole("tab", { name: "Önizleme", exact: true });
      await preview.focus(); await page.keyboard.press("ArrowRight");
      const metadata = tabs.getByRole("tab", { name: "Belge bilgileri", exact: true });
      await expect(metadata).toBeFocused(); await expect(preview).toHaveAttribute("aria-selected", "true");
      await expect(metadata).toHaveAttribute("tabindex", "0"); await expect(preview).toHaveAttribute("tabindex", "-1");
      await page.keyboard.press("Enter"); await expect(metadata).toHaveAttribute("aria-selected", "true");
      const panel = detail.getByRole("tabpanel");
      await expect(panel).toHaveAttribute("aria-labelledby", (await metadata.getAttribute("id"))!);
      await expect(metadata).toHaveAttribute("aria-controls", (await panel.getAttribute("id"))!);
      await expect(detail.getByRole("textbox", { name: "Departman referansı * Hassas bilgi; denetim izinde değer gizlenir.", exact: true })).toHaveValue(`ERISIM-${suffix}`);
      await page.keyboard.press("ArrowLeft"); await expect(preview).toBeFocused();
      await expect(metadata).toHaveAttribute("aria-selected", "true"); await page.keyboard.press("Space");
      await expect(preview).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("End"); await expect(tabs.getByRole("tab").last()).toBeFocused();
      await page.keyboard.press("Home"); await expect(preview).toBeFocused();
      for (const name of ["İlişkiler", "Saklama", "Sürümler (1)", "Onay geçmişi", "Görüşler", "AI sözleşme incelemesi", "Etkinlik"]) {
        const tab = tabs.getByRole("tab", { name, exact: true });
        await tab.focus(); await page.keyboard.press("Enter"); await expect(tab).toHaveAttribute("aria-selected", "true");
        await expectDialogFits(page, detail);
      }
      await tabs.getByRole("tab", { name: "Belge bilgileri", exact: true }).click();
      await screenshot(page, `owner-detail-${viewport.width}`);
      await expectTrapAndEscape(page, detail, detail.getByRole("button", { name: "Kapat", exact: true }), documentButton);
      const reportButton = page.getByRole("button", { name: "Saklama aday raporu", exact: true });
      await reportButton.focus(); await page.keyboard.press("Enter");
      const report = page.getByRole("dialog", { name: "Saklama aday raporu", exact: true });
      await expect(report.getByText(title, { exact: true })).toBeVisible();
      await expectDialogFits(page, report);
      await page.keyboard.press("Escape"); await expect(report).toHaveCount(0); await expect(reportButton).toBeFocused();
    }
  } finally { await client.dispose(); await admin.dispose(); }
});

test("DMS department USER editor: responsive typed intake and keyboard routing preserve the same document and dynamic values", async ({ page, playwright }) => {
  const baseURL = String(test.info().project.use.baseURL), suffix = uniqueSuffix();
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  const typeName = `Kabul erişilebilirlik ${suffix}`, title = `Departmana gelen kontrollü belge ${suffix}`;
  const type = await admin.post("/api/admin/dms/document-types", { name: typeName, fields: [{ key: "reference", label: "Kabul kayıt referansı", kind: "TEXT", required: true }] });
  expect(type.status(), await type.text()).toBe(201);
  const manager = await createReadyUser(playwright, baseURL, admin, { username: `a11y.manager.${suffix}`, displayName: "DMS Acceptance Department Owner", role: "SYSTEM_ADMIN" });
  const managerClient = await apiClient(playwright, baseURL, manager.username, manager.password);
  const setup = await managerClient.post("/api/dms/departments", { names: [`Kabul departmanı ${suffix}`], quotaBytes: String(1024 ** 3) });
  expect(setup.status(), await setup.text()).toBe(201);
  const spaces = await setup.json() as { intake: { id: string }; departments: Array<{ id: string; name: string }> };
  const editor = await createReadyUser(playwright, baseURL, admin, { username: `a11y.editor.${suffix}`, displayName: "DMS Acceptance Department Editor" });
  for (const id of [spaces.intake.id, spaces.departments[0].id]) {
    const member = await managerClient.post(`/api/spaces/${id}/members`, { userId: editor.id, role: "EDITOR" });
    expect(member.status(), await member.text()).toBe(201);
  }
  const client = await apiClient(playwright, baseURL, editor.username, editor.password);
  try {
    await loginViaUi(page, editor.username, editor.password); await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Kabul", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Belge kabul ve departmanlar", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Kuralı kaydet", exact: true })).toHaveCount(0);
    const opener = page.getByRole("button", { name: "Tür ve belge bilgileriyle yükle", exact: true });
    const upload = page.getByRole("dialog", { name: "Belge yükle", exact: true });
    for (const viewport of viewports) {
      await page.setViewportSize(viewport); await expectPageFits(page);
      await opener.focus(); await page.keyboard.press("Enter"); await expectDialogFits(page, upload);
      await upload.locator("select[name=type]").selectOption(typeName);
      await expect(upload.getByRole("textbox", { name: "Kabul kayıt referansı * Hassas bilgi; denetim izinde değer gizlenir.", exact: true })).toBeVisible();
      await screenshot(page, `intake-upload-${viewport.width}`);
      await expectTrapAndEscape(page, upload, upload.getByRole("button", { name: "Vazgeç", exact: true }), opener);
    }
    await page.setViewportSize(viewports[0]); await opener.click();
    await upload.locator("input[name=file]").setInputFiles(textFile("intake-a11y.txt", `Hiçbir otomatik tür ipucuna uymayan kabul içeriği ${suffix}`));
    await upload.locator("select[name=type]").selectOption(typeName);
    await upload.locator("input[name=title]").fill(title);
    await upload.getByRole("textbox", { name: "Kabul kayıt referansı * Hassas bilgi; denetim izinde değer gizlenir.", exact: true }).fill(`KABUL-${suffix}`);
    await upload.getByRole("button", { name: "Yükle ve işle", exact: true }).click(); await expect(upload).toHaveCount(0);
    const pending = page.locator(".dms-version-card", { hasText: title });
    await expect(pending.getByRole("button", { name: "Türü doğrula ve yönlendir", exact: true })).toBeVisible();
    const before = await (await client.get(`/api/dms/intake/${spaces.intake.id}`)).json() as { documents: Array<{ id: string; title: string }> };
    const document = before.documents.find((row) => row.title === title)!; expect(document).toBeTruthy();
    for (const viewport of viewports) {
      await page.setViewportSize(viewport); await expectPageFits(page);
      await expect(pending.getByRole("combobox", { name: "Doğrulanan belge türü", exact: true })).toBeVisible();
      await screenshot(page, `intake-pending-${viewport.width}`);
    }
    await page.setViewportSize(viewports[0]);
    await pending.getByRole("combobox", { name: "Doğrulanan belge türü", exact: true }).selectOption(typeName);
    await pending.getByRole("combobox", { name: "Hedef alan", exact: true }).selectOption(spaces.departments[0].id);
    await pending.getByRole("button", { name: "Türü doğrula ve yönlendir", exact: true }).focus(); await page.keyboard.press("Enter");
    await expect(pending).toHaveCount(0);
    const routed = await (await client.get(`/api/dms/documents/${document.id}`)).json() as { document: { id: string; spaceId: string; dynamicMetadata: unknown }; intake: { status: string } };
    expect(routed.document.id).toBe(document.id); expect(routed.document.spaceId).toBe(spaces.departments[0].id);
    expect(routed.document.dynamicMetadata).toEqual({ reference: `KABUL-${suffix}` }); expect(routed.intake.status).toBe("ROUTED");
    await page.getByRole("button", { name: "Menüyü aç", exact: true }).focus(); await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Belge Merkezi", exact: true }).focus(); await page.keyboard.press("Enter");
    await page.getByRole("button", { name: new RegExp(title) }).click();
    const detail = page.getByRole("dialog", { name: title, exact: true });
    await detail.getByRole("tab", { name: "Belge bilgileri", exact: true }).click();
    await expect(detail.getByRole("textbox", { name: "Kabul kayıt referansı * Hassas bilgi; denetim izinde değer gizlenir.", exact: true })).toHaveValue(`KABUL-${suffix}`);
    await expectDialogFits(page, detail); await screenshot(page, "intake-routed-390");
  } finally { await client.dispose(); await managerClient.dispose(); await admin.dispose(); }
});
