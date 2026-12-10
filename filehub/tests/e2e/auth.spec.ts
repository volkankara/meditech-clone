import { adminCredentials, apiClient, expect, expectLoggedIn, loginViaUi, test, uniqueSuffix } from "./support";

test.describe("kimlik doğrulama ve gezinme", () => {
  test("hatalı parola reddedilir ve hesap varlığı ifşa edilmez", async ({ page }) => {
    await loginViaUi(page, adminCredentials.username, "YanlisParola!2026");
    await expect(page.getByRole("alert")).toHaveText("Kullanıcı adı veya parola hatalı.");
    await expect(page.getByRole("button", { name: "Giriş Yap" })).toBeVisible();
  });

  test("yerel test yöneticisi kutusu bilgileri gösterir ve tek tıkla oturum açar", async ({ page }) => {
    await page.goto("/");
    const hint = page.getByRole("note", { name: "Yerel test yöneticisi" });
    await expect(hint).toBeVisible();
    await expect(hint).toContainText(adminCredentials.username);
    await expect(hint).toContainText(adminCredentials.password);
    await hint.getByRole("button", { name: "Test yöneticisiyle oturum aç" }).click();
    await expectLoggedIn(page);
  });

  test("yönetici giriş yapar, Belge Merkezi ve Ayarlar ekranlarını görür, çıkış yapar", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await loginViaUi(page, adminCredentials.username, adminCredentials.password);
    await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Merkezi" }).click();
    await expect(page.getByRole("heading", { name: "Belgeleriniz, tek bir yerde." })).toBeVisible();
    await expect(page.getByRole("button", { name: /Tüm belgeler/ })).toBeVisible();
    await page.getByRole("button", { name: "Belge Kabul" }).click();
    await expect(page.getByRole("heading", { name: "Belge kabul ve departmanlar" })).toBeVisible();
    await page.getByRole("button", { name: "Ayarlar" }).click();
    await expect(page.getByRole("heading", { name: "Belge Merkezi", level: 2 })).toBeVisible();
    await expect(page.getByText("Belge dosyası sınırı")).toBeVisible();
    const logout = page.getByRole("button", { name: "Oturumu kapat", exact: true });
    await expect(logout).toBeInViewport({ ratio: 1 });
    await logout.click();
    await expect(page.getByRole("button", { name: "Giriş Yap" })).toBeVisible();
    const afterLogout = await page.request.get("/api/me");
    expect(afterLogout.status()).toBe(401);
  });

  test("yeni kullanıcı ilk girişte geçici parolasını değiştirmeden portalı kullanamaz", async ({ page, playwright, baseURL }) => {
    const admin = await apiClient(playwright, baseURL!, adminCredentials.username, adminCredentials.password);
    const username = `e2e.auth.${uniqueSuffix()}`;
    const temporaryPassword = "GeciciParola!2026Start";
    const created = await admin.post("/api/admin/users", { username, displayName: "E2E Giriş Kullanıcısı", email: `${username}@buray.test`, password: temporaryPassword, role: "USER" });
    expect(created.status(), await created.text()).toBe(201);
    await admin.dispose();

    await loginViaUi(page, username, temporaryPassword);
    await expect(page.getByRole("heading", { name: "Geçici parolanızı değiştirin" })).toBeVisible();
    const blocked = await page.request.get("/api/spaces");
    expect(blocked.status(), "Parola değişimi tamamlanmadan portal API'si kapalı olmalı").toBe(403);

    const permanentPassword = "KaliciParola!2026Start";
    await page.locator("input[name=currentPassword]").fill(temporaryPassword);
    await page.locator("input[name=newPassword]").fill(permanentPassword);
    await page.locator("input[name=confirmPassword]").fill(permanentPassword);
    await page.getByRole("button", { name: "Parolayı Değiştir ve Devam Et" }).click();
    await expectLoggedIn(page);
    const allowed = await page.request.get("/api/spaces");
    expect(allowed.status()).toBe(200);
  });
});
