import { adminCredentials, expect, expectLoggedIn, loginViaUi, test, uniqueSuffix } from "./support";

// Yönetim ekranlarının regresyonu: kullanıcı oluşturma/devre dışı bırakma, sistem durumu ve politika kaydı.
test.describe("yönetim ekranları", () => {
  test("kullanıcı oluşturma, devre dışı bırakma, sistem durumu ve ayarlar", async ({ page }) => {
    const suffix = uniqueSuffix();
    const username = `e2e.admin.${suffix}`;
    await loginViaUi(page, adminCredentials.username, adminCredentials.password);
    await expectLoggedIn(page);

    await page.getByRole("button", { name: "Kullanıcılar" }).click();
    await page.getByRole("button", { name: "Yeni Kullanıcı" }).click();
    const dialog = page.getByRole("dialog", { name: "Kullanıcı oluştur" });
    await dialog.locator("input[name=displayName]").fill("E2E Yönetim Kullanıcısı");
    await dialog.locator("input[name=username]").fill(username);
    await dialog.locator("input[name=email]").fill(`${username}@buray.test`);
    await dialog.locator("input[name=password]").fill("GeciciParola!2026Start");
    await dialog.getByRole("button", { name: "Kullanıcı Oluştur" }).click();
    await expect(page.locator(".toast")).toContainText("Kullanıcı oluşturuldu.");
    await page.getByLabel("Ara", { exact: true }).fill(username);
    const row = page.locator(".users-table tbody tr", { hasText: username });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "Devre dışı bırak" }).click();
    await expect(page.locator(".toast")).toContainText("Kullanıcı güncellendi.");
    await expect(row.locator(".status-badge.disabled")).toBeVisible();
    await page.getByLabel("Ara", { exact: true }).fill("");

    await page.getByRole("button", { name: "Sistem Durumu" }).click();
    await expect(page.getByText("Tüm sistemler çalışıyor")).toBeVisible();
    await expect(page.locator(".service-card", { hasText: "Nextcloud" })).toContainText("Çalışıyor");

    await page.getByRole("button", { name: "Ayarlar" }).click();
    await expect(page.getByRole("heading", { name: "Sistem Ayarları" })).toBeVisible();
    await page.getByRole("button", { name: "Sistem Ayarlarını Kaydet" }).click();
    await expect(page.locator(".toast")).toContainText("Sistem politikaları kaydedildi");
  });
});
