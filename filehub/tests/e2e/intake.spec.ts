import { adminCredentials, apiClient, createReadyUser, expect, expectLoggedIn, loginViaUi, test, textFile, uniqueSuffix } from "./support";

// Belge kabul: departman kurulumu, kural tabanlı otomatik yönlendirme, elle yönlendirme ve Gmail durumu.
test.describe.serial("Belge Kabul", () => {
  const suffix = uniqueSuffix();
  let manager: { id: string; username: string; password: string };

  test.beforeAll(async ({ playwright }) => {
    const baseURL = String(test.info().project.use.baseURL);
    const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
    manager = await createReadyUser(playwright, baseURL, admin, { username: `e2e.intake.${suffix}`, displayName: "E2E Departman Sistem Yöneticisi", role: "SYSTEM_ADMIN", quotaGb: 120 });
    await admin.dispose();
  });

  test("departman kurulumu, otomatik ve elle yönlendirme", async ({ page }) => {
    await loginViaUi(page, manager.username, manager.password);
    await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Kabul", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Belge kabul ve departmanlar" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Departman kurulumu" })).toBeVisible();
    await page.locator("input[name=names]").fill(`Hukuk ${suffix}, Finans ${suffix}, Kalite ${suffix}`);
    await page.locator("input[name=quotaGb]").fill("2");
    await page.getByRole("button", { name: "Departmanları ve kabul alanını oluştur" }).click();
    await expect(page.locator(".toast")).toContainText("departman alanı, belge kabul alanı", { timeout: 60_000 });
    await expect(page.getByRole("heading", { name: "Yönlendirme kuralları" })).toBeVisible();
    // Varsayılan eşleştirmeler yalnız adı birebir eşleşen departmanlar için yazılır; bu kurulumda özel adlar var.
    await expect(page.getByText("Henüz kural tanımlanmadı.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Gmail eklerini al ve işle" })).toBeDisabled();
    await expect(page.getByText("Gmail belge kabul bu ortamda kapalıdır.", { exact: false })).toBeVisible();

    await page.getByLabel("Belge türü").selectOption("Fatura");
    await page.getByLabel("Hedef departman ortak alanı").selectOption({ label: `Finans ${suffix}` });
    await page.getByRole("button", { name: "Kuralı kaydet" }).click();
    await expect(page.locator(".toast")).toContainText("Yönlendirme kuralı kaydedildi.");
    await expect(page.locator(".dms-rules")).toContainText("Fatura");
    await expect(page.locator(".dms-rules")).toContainText("Otomatik");

    await page.getByLabel("Belge kabul dosyası").setInputFiles(textFile("fatura.txt", "Fatura no: FI-999 KDV vergi numarası 123456 Ödenecek tutar 10 TL"));
    await expect(page.locator(".toast")).toContainText("Belge türü belirlendi ve departman alanına yönlendirildi.", { timeout: 60_000 });
    await expect(page.getByText("Bekleyen belge yok")).toBeVisible();

    await page.getByLabel("Belge kabul dosyası").setInputFiles(textFile("not.txt", "Bu belge için henüz yeterli sınıflandırma ipucu bulunmuyor."));
    await expect(page.locator(".toast")).toContainText("belge kabul alanında yönlendirme kontrolü bekliyor", { timeout: 60_000 });
    const pending = page.locator(".dms-version-card", { hasText: "not" });
    await expect(pending).toBeVisible();
    await expect(pending).toContainText("Kontrol gerekli");
    await pending.getByLabel("Doğrulanan belge türü").selectOption("Yazışma");
    await pending.getByLabel("Hedef alan").selectOption({ label: `Hukuk ${suffix}` });
    await pending.getByRole("button", { name: "Türü doğrula ve yönlendir" }).click();
    await expect(page.locator(".toast")).toContainText("Belge seçilen alana yönlendirildi.");
    await expect(page.getByText("Bekleyen belge yok")).toBeVisible();

    await page.getByRole("button", { name: "Belge Merkezi", exact: true }).click();
    await page.getByLabel("Ortak alan").selectOption({ label: `Finans ${suffix}` });
    await expect(page.locator(".dms-table tbody tr", { hasText: "fatura" })).toContainText("Fatura");
    await page.getByLabel("Ortak alan").selectOption({ label: `Hukuk ${suffix}` });
    await expect(page.locator(".dms-table tbody tr", { hasText: "not" })).toContainText("Yazışma");
    await page.locator(".dms-doc-link", { hasText: "not" }).click();
    const detail = page.getByRole("dialog");
    await detail.getByRole("tab", { name: "Belge bilgileri" }).click();
    const lifecycle = detail.getByRole("group", { name: "Belge yaşam döngüsü tarihleri" });
    await expect(lifecycle).toContainText("Belge kabul tarihi:");
    await expect(lifecycle).not.toContainText("Kabul alanından gelmedi");
    await expect(lifecycle).toContainText("Henüz yayımlanmadı");
    await expect(lifecycle.locator("time")).toHaveCount(1);
  });
});
