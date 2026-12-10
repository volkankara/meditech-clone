import { adminCredentials, apiClient, createReadyUser, expect, expectLoggedIn, loginViaUi, test, uniqueSuffix } from "./support";

// Mevcut File Hub akışlarının regresyonu: ortak alan oluşturma, klasör, chunk yükleme, indirme,
// yeniden adlandırma, silme ve yetkisiz erişim.
test.describe.serial("ortak alan ve dosya işlemleri", () => {
  const suffix = uniqueSuffix();
  const spaceName = `E2E Dosya Alanı ${suffix}`;
  let owner: { id: string; username: string; password: string };
  let outsider: { id: string; username: string; password: string };

  test.beforeAll(async ({ playwright }) => {
    const baseURL = String(test.info().project.use.baseURL);
    const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
    owner = await createReadyUser(playwright, baseURL, admin, { username: `e2e.owner.${suffix}`, displayName: "E2E Alan Sahibi" });
    outsider = await createReadyUser(playwright, baseURL, admin, { username: `e2e.outsider.${suffix}`, displayName: "E2E Dışarıdan" });
    await admin.dispose();
  });

  test("alan oluşturma, klasör, yükleme, indirme, yeniden adlandırma, silme ve erişim sınırı", async ({ page, playwright, baseURL }) => {
    await loginViaUi(page, owner.username, owner.password);
    await expectLoggedIn(page);

    await page.getByRole("button", { name: "Ortak Alan Oluştur" }).first().click();
    const createDialog = page.getByRole("dialog", { name: "Ortak alan oluştur" });
    await createDialog.locator("input[name=name]").fill(spaceName);
    await createDialog.locator("textarea[name=description]").fill("E2E dosya işlemleri");
    await createDialog.locator("input[name=quotaGb]").fill("2");
    await createDialog.getByRole("button", { name: "Alanı Oluştur" }).click();
    await expect(page.locator(".toast")).toContainText("Ortak alan oluşturuldu.");
    await expect(createDialog).toBeHidden();

    await page.locator(".space-card", { hasText: spaceName }).click();
    await expect(page.getByRole("heading", { name: spaceName })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Dosyalar" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Belgeler" })).toBeVisible();

    await page.getByRole("button", { name: "Yeni Klasör" }).click();
    const folderDialog = page.getByRole("dialog", { name: "Klasör oluştur" });
    await folderDialog.locator("input[name=name]").fill("Çizimler");
    await folderDialog.getByRole("button", { name: "Oluştur" }).click();
    await expect(page.locator(".toast")).toContainText("Klasör oluşturuldu.");
    await expect(page.locator(".file-table")).toContainText("Çizimler");

    const content = `Saha notu ${suffix}: ray bağlantı kontrolü tamamlandı.`;
    await page.locator('input[type="file"][multiple]').setInputFiles({ name: "saha-notu.txt", mimeType: "text/plain", buffer: Buffer.from(content, "utf8") });
    await expect(page.locator(".upload-panel")).toContainText("Tamamlandı");
    await expect(page.locator(".file-table")).toContainText("saha-notu.txt");
    // Yükleme paneli sağ altta sabittir ve satır eylemlerini örtebilir; kullanıcı gibi paneli daraltıyoruz.
    await page.locator(".upload-panel-head").click();
    await expect(page.locator(".upload-panel")).toHaveClass(/collapsed/);

    const ownerApi = await apiClient(playwright, baseURL!, owner.username, owner.password);
    const spaces = await (await ownerApi.get("/api/spaces")).json() as Array<{ id: string; name: string; permissions: string[] }>;
    const space = spaces.find((item) => item.name === spaceName);
    expect(space, "Oluşturulan alan listede olmalı").toBeTruthy();
    expect(space!.permissions).toContain("UPLOAD");
    const download = await page.request.get(`/api/spaces/${space!.id}/files/download?path=${encodeURIComponent("saha-notu.txt")}`);
    expect(download.status()).toBe(200);
    expect(await download.text()).toBe(content);

    await page.locator(".file-table tbody tr", { hasText: "saha-notu.txt" }).getByTitle("Yeniden adlandır").click();
    const renameDialog = page.getByRole("dialog", { name: "Dosyayı yeniden adlandır" });
    await renameDialog.locator("input[name=name]").fill("saha-notu-v2.txt");
    await renameDialog.getByRole("button", { name: "Kaydet" }).click();
    await expect(page.locator(".toast")).toContainText("Öğe yeniden adlandırıldı.");
    await expect(page.locator(".file-table")).toContainText("saha-notu-v2.txt");

    await page.locator(".file-table tbody tr", { hasText: "saha-notu-v2.txt" }).getByTitle("Çöp kutusuna taşı").click();
    await page.getByRole("dialog", { name: "Dosyayı çöp kutusuna taşı" }).getByRole("button", { name: "Çöp Kutusuna Taşı" }).click();
    await expect(page.locator(".toast")).toContainText("Öğe çöp kutusuna taşındı.");
    await expect(page.locator(".file-table")).not.toContainText("saha-notu-v2.txt");

    const outsiderApi = await apiClient(playwright, baseURL!, outsider.username, outsider.password);
    const hidden = await outsiderApi.get(`/api/spaces/${space!.id}`);
    expect(hidden.status(), "Üye olmayan kullanıcı özel alanı görememeli").toBe(404);
    const hiddenFiles = await outsiderApi.get(`/api/spaces/${space!.id}/files?path=`);
    expect(hiddenFiles.status()).toBe(404);
    await outsiderApi.dispose();
    await ownerApi.dispose();
  });
});
