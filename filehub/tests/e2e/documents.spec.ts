import path from "node:path";
import { readFile } from "node:fs/promises";
import { adminCredentials, apiClient, createReadyUser, createSpace, expect, expectLoggedIn, loginViaUi, selectUploadDocumentType, test, textFile, uniqueSuffix } from "./support";

const fixtures = path.resolve("tests/fixtures");

// Belge Merkezi kritik akışları: yükleme + tarayıcıda metin çıkarımı, arama, doğrulama hataları, üstveri
// sürümleme, onay iş akışı ve rol ayrımı, arşiv/geri yükleme, envanter, PDF önizleme ve OCR.
test.describe.serial("Belge Merkezi", () => {
  const suffix = uniqueSuffix();
  const spaceName = `E2E Belge Alanı ${suffix}`;
  const title = `Pilot kalite sertifikası ${suffix}`;
  let owner: { id: string; username: string; password: string };
  let reviewer: { id: string; username: string; password: string };
  let spaceId = "";

  test.beforeAll(async ({ playwright }) => {
    const baseURL = String(test.info().project.use.baseURL);
    const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
    owner = await createReadyUser(playwright, baseURL, admin, { username: `e2e.docowner.${suffix}`, displayName: "E2E Belge Sahibi" });
    reviewer = await createReadyUser(playwright, baseURL, admin, { username: `e2e.reviewer.${suffix}`, displayName: "E2E Onaylayan" });
    await admin.dispose();
    const ownerApi = await apiClient(playwright, baseURL, owner.username, owner.password);
    spaceId = (await createSpace(ownerApi, { name: spaceName })).id;
    const member = await ownerApi.post(`/api/spaces/${spaceId}/members`, { userId: reviewer.id, role: "REVIEWER" });
    expect(member.status(), await member.text()).toBe(201);
    await ownerApi.dispose();
  });

  test("belge yükleme, tarayıcıda metin çıkarımı, arama ve doğrulama hataları", async ({ page }) => {
    await loginViaUi(page, owner.username, owner.password);
    await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Merkezi" }).click();
    await expect(page.getByRole("heading", { name: "Belgeleriniz, tek bir yerde." })).toBeVisible();
    await expect(page.getByText("İlk belgenizle başlayın")).toBeVisible();

    await page.getByRole("button", { name: "Belge Yükle" }).click();
    const uploadDialog = page.getByRole("dialog", { name: "Belge yükle" });
    await expect(uploadDialog.getByRole("button", { name: "Yükle ve işle" })).toBeDisabled();
    await uploadDialog.locator("select[name=spaceId]").selectOption({ label: spaceName });
    await uploadDialog.locator("input[name=file]").setInputFiles(textFile("pilot.txt", "Kalite sertifikası. Ray bağlantı elemanları. İSTANBUL ğüşöç.\nBelge no: TEST-500"));
    await expect(uploadDialog.locator("input[name=title]")).toHaveValue("pilot");
    // Dosya seçilince ilk sayfalar tarayıcıda okunur; boş alanlar belge içeriğinden önerilir, elle girilenler korunur.
    await expect(uploadDialog.locator(".dms-analysis")).toContainText("Belge içeriğinden önerildi");
    await expect(uploadDialog.locator("input[name=type]")).toHaveValue("Kalite sertifikası");
    await expect(uploadDialog.locator("input[name=externalNumber]")).toHaveValue("TEST-500");
    await uploadDialog.locator("input[name=title]").fill(title);
    await selectUploadDocumentType(uploadDialog, "Kalite sertifikası");
    await expect(uploadDialog.locator("input[name=project]")).toHaveCount(0);
    await uploadDialog.getByRole("button", { name: "Yükle ve işle" }).click();
    await expect(page.locator(".toast")).toContainText("Belge kaydedildi ve içerik aramasına eklendi.", { timeout: 60_000 });

    const detail = page.getByRole("dialog", { name: title });
    await expect(detail).toBeVisible();
    await expect(detail.locator(".dms-pill")).toContainText("Taslak");
    await expect(detail.locator(".dms-text-preview")).toContainText("TEST-500");
    await detail.getByRole("tab", { name: /Sürümler/ }).click();
    await expect(detail.locator(".dms-version-card")).toHaveCount(1);
    await expect(detail.locator(".dms-version-card").first()).toContainText("Aranabilir");
    await detail.getByRole("tab", { name: "AI sözleşme incelemesi" }).click();
    await expect(detail.getByText("AI sözleşme incelemesi bu ortamda kapalıdır.", { exact: false })).toBeVisible();
    await expect(detail.getByRole("button", { name: "Sözleşmeyi incele", exact: true })).toBeHidden();
    await expect(detail.getByLabel("OpenAI API anahtarı")).toBeHidden();
    await expect(detail.getByText("Henüz inceleme yok.", { exact: false })).toBeVisible();
    await detail.getByRole("button", { name: "Kapat", exact: true }).click();
    await expect(detail).toBeHidden();

    await expect(page.locator(".dms-table tbody tr", { hasText: title })).toBeVisible();
    await page.getByLabel("Ara", { exact: true }).fill("ISTANBUL");
    await expect(page.locator(".dms-table tbody tr", { hasText: title })).toContainText("Sayfa 1:");
    await page.getByLabel("Ara", { exact: true }).fill("olmayanbirkelimeXYZ");
    await expect(page.getByText("Aramanıza uygun belge bulunamadı")).toBeVisible();
    await page.getByLabel("Ara", { exact: true }).fill("");

    await page.getByRole("button", { name: "Belge Yükle" }).click();
    const invalidDialog = page.getByRole("dialog", { name: "Belge yükle" });
    await invalidDialog.locator("input[name=file]").setInputFiles(textFile("sahte.pdf", "not a pdf", "application/pdf"));
    await invalidDialog.locator("input[name=title]").fill("Sahte PDF");
    await invalidDialog.getByRole("button", { name: "Yükle ve işle" }).click();
    await expect(invalidDialog.getByRole("alert")).toContainText("Dosyanın içeriği uzantısıyla uyuşmuyor.");
    await invalidDialog.getByRole("button", { name: "Vazgeç" }).click();

    await page.getByRole("button", { name: "Belge Yükle" }).click();
    const duplicateDialog = page.getByRole("dialog", { name: "Belge yükle" });
    await duplicateDialog.locator("input[name=file]").setInputFiles(textFile("ikinci.txt", "Başka içerik"));
    await duplicateDialog.locator("input[name=title]").fill("Aynı numara");
    await duplicateDialog.locator("input[name=number]").fill(`BRY-${suffix.toUpperCase()}`);
    await duplicateDialog.getByRole("button", { name: "Yükle ve işle" }).click();
    await expect(page.locator(".toast")).toContainText("Belge kaydedildi ve içerik aramasına eklendi.", { timeout: 60_000 });
    await page.getByRole("dialog", { name: "Aynı numara" }).getByRole("button", { name: "Kapat", exact: true }).click();
    await page.getByRole("button", { name: "Belge Yükle" }).click();
    const conflictDialog = page.getByRole("dialog", { name: "Belge yükle" });
    await conflictDialog.locator("input[name=file]").setInputFiles(textFile("ucuncu.txt", "Üçüncü içerik"));
    await conflictDialog.locator("input[name=title]").fill("Numara çakışması");
    await conflictDialog.locator("input[name=number]").fill(`BRY-${suffix.toUpperCase()}`);
    await conflictDialog.getByRole("button", { name: "Yükle ve işle" }).click();
    await expect(conflictDialog.getByRole("alert")).toContainText("Belge numarası");
    await conflictDialog.getByRole("button", { name: "Vazgeç" }).click();
  });

  test("üstveri düzenleme yeni sürüm oluşturur ve belge onaya gönderilir", async ({ page }) => {
    await loginViaUi(page, owner.username, owner.password);
    await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Merkezi" }).click();
    await page.locator(".dms-doc-link", { hasText: title }).click();
    const detail = page.getByRole("dialog", { name: title });
    await detail.getByRole("tab", { name: "Belge bilgileri" }).click();
    await expect(detail.getByRole("group", { name: "Belge yaşam döngüsü tarihleri" })).toContainText("Henüz yayımlanmadı");
    await detail.locator("input[name=company]").fill("Örnek Tedarikçi A.Ş.");
    await detail.getByRole("button", { name: "Metinden öner" }).click();
    await expect(detail.locator("input[name=externalNumber]")).toHaveValue("TEST-500");
    await detail.getByRole("button", { name: "Bilgileri kaydet" }).click();
    await expect(page.locator(".toast")).toContainText("Belge bilgileri yeni bir taslak sürümüne kaydedildi.");
    await expect(detail.getByRole("tab", { name: "Sürümler (2)" })).toBeVisible();
    await detail.getByRole("button", { name: "Onaya gönder" }).click();
    await expect(page.locator(".toast")).toContainText("Belge durumu güncellendi.");
    await expect(detail.locator(".dms-pill")).toContainText("Onay bekliyor");
    await expect(detail.getByRole("button", { name: "Onaya gönder" })).toBeHidden();
    // Alan sahibi ONAY yetkisi taşır; pilot kuralı gereği kendi belgesini de onaylayabilir (iki kişi zorunlu değil).
    await expect(detail.getByRole("button", { name: "Onayla" })).toBeVisible();
    await detail.getByRole("button", { name: "Kapat", exact: true }).click();
    await page.getByRole("button", { name: /Onay kuyruğu/ }).click();
    await expect(page.locator(".dms-table tbody tr", { hasText: title })).toBeVisible();
  });

  test("onaylayan rolü belgeyi onaylar ancak düzenleyemez", async ({ page }) => {
    await loginViaUi(page, reviewer.username, reviewer.password);
    await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Merkezi" }).click();
    await expect(page.getByRole("button", { name: "Belge Yükle" })).toBeDisabled();
    await page.getByRole("button", { name: /Onay kuyruğu/ }).click();
    await page.locator(".dms-doc-link", { hasText: title }).click();
    const detail = page.getByRole("dialog", { name: title });
    await expect(detail.getByRole("button", { name: "Onayla" })).toBeVisible();
    await expect(detail.getByRole("button", { name: "Yeni sürüm" })).toBeHidden();
    await expect(detail.getByRole("button", { name: "Arşivle" })).toBeHidden();
    await detail.getByRole("tab", { name: "Belge bilgileri" }).click();
    await expect(detail.getByRole("button", { name: "Bilgileri kaydet" })).toBeDisabled();
    await detail.getByRole("button", { name: "Onayla" }).click();
    await expect(page.locator(".toast")).toContainText("Belge durumu güncellendi.");
    await expect(detail.locator(".dms-pill")).toContainText("Onaylı");
    await detail.getByRole("tab", { name: "Belge bilgileri" }).click();
    const lifecycle = detail.getByRole("group", { name: "Belge yaşam döngüsü tarihleri" });
    await expect(lifecycle).toContainText("Son yayın tarihi:");
    await expect(lifecycle).not.toContainText("Henüz yayımlanmadı");
    await expect(lifecycle.locator("time")).toHaveCount(1);
    await detail.getByRole("tab", { name: "Onay geçmişi" }).click();
    await expect(detail.locator(".dms-decision-row")).toHaveCount(2);
    await expect(detail.locator(".dms-decision-row").first()).toContainText("Onaylandı");
  });

  test("arşivleme, geri yükleme, yeni dosya sürümü ve envanter dışa aktarma", async ({ page }) => {
    await loginViaUi(page, owner.username, owner.password);
    await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Merkezi" }).click();
    await page.locator(".dms-doc-link", { hasText: title }).click();
    const detail = page.getByRole("dialog", { name: title });
    await expect(detail.locator(".dms-pill")).toContainText("Onaylı");

    await detail.getByRole("button", { name: "Yeni sürüm" }).click();
    await detail.locator("input[type=file]").setInputFiles(textFile("pilot-v3.txt", "Yeni içerik sürümü TEST-501"));
    await detail.getByRole("button", { name: "Sürümü yükle ve işle" }).click();
    await expect(page.locator(".toast")).toContainText("Belge kaydedildi ve içerik aramasına eklendi.", { timeout: 60_000 });
    await expect(detail.locator(".dms-pill")).toContainText("Taslak");
    await expect(detail.getByText("Önceki onaylı sürüm, Sürümler bölümünde korunuyor.")).toBeVisible();
    await expect(detail.getByRole("tab", { name: "Sürümler (3)" })).toBeVisible();

    await detail.getByRole("button", { name: "Arşivle" }).click();
    await expect(page.locator(".toast")).toContainText("Belge durumu güncellendi.");
    await expect(detail.locator(".dms-pill")).toContainText("Arşivde");
    await detail.getByRole("button", { name: "Kapat", exact: true }).click();
    await expect(page.locator(".dms-table tbody tr", { hasText: title })).toHaveCount(0);
    await page.getByRole("button", { name: /Kayıt arşivi/ }).click();
    await page.locator(".dms-doc-link", { hasText: title }).click();
    await page.getByRole("dialog", { name: title }).getByRole("button", { name: "Arşivden çıkar" }).click();
    await expect(page.locator(".toast")).toContainText("Belge durumu güncellendi.");
    await page.getByRole("dialog", { name: title }).getByRole("button", { name: "Kapat", exact: true }).click();
    await page.getByRole("button", { name: /Tüm belgeler/ }).click();
    await expect(page.locator(".dms-table tbody tr", { hasText: title })).toBeVisible();

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Envanteri indir", exact: true }).click()]);
    expect(await download.failure()).toBeNull();
    expect(download.suggestedFilename()).toMatch(/^buray-belge-envanteri-\d{4}-\d{2}-\d{2}\.json$/);
    const downloadedPath = await download.path(); expect(downloadedPath).toBeTruthy();
    const body = JSON.parse(await readFile(downloadedPath!, "utf8")) as { format: string; documents: Array<{ title: string }>; versions: Array<Record<string, unknown>> };
    expect(body.format).toBe("buray-file-hub-document-manifest-v1");
    expect(body.documents.some((item) => item.title === title)).toBeTruthy();
    expect(body.versions.every((version) => !("storagePath" in version))).toBeTruthy();
    await download.delete();
  });

  test("dijital PDF metni çıkarılır ve önizleme çizilir", async ({ page }) => {
    await loginViaUi(page, owner.username, owner.password);
    await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Merkezi" }).click();
    await page.getByRole("button", { name: "Belge Yükle" }).click();
    const dialog = page.getByRole("dialog", { name: "Belge yükle" });
    await dialog.locator("select[name=spaceId]").selectOption({ label: spaceName });
    await dialog.locator("input[name=file]").setInputFiles(path.join(fixtures, "pilot-digital.pdf"));
    await dialog.locator("input[name=title]").fill(`Dijital PDF ${suffix}`);
    await selectUploadDocumentType(dialog, "Prosedür");
    // İnceleme bitince içerikten önerilen numara (TEST-500) aynı alanda kullanıldığından değiştirilir.
    await expect(dialog.locator(".dms-analysis")).toContainText(/önerildi|çıkarılamadı|okunamadı/);
    await dialog.locator("input[name=number]").fill(`PDF-${suffix}`);
    await dialog.getByRole("button", { name: "Yükle ve işle" }).click();
    await expect(page.locator(".toast")).toContainText("Belge kaydedildi ve içerik aramasına eklendi.", { timeout: 90_000 });
    const detail = page.getByRole("dialog", { name: `Dijital PDF ${suffix}` });
    await expect(detail.locator(".dms-pdf-canvas")).toBeVisible();
    await expect(detail.locator(".dms-preview-toolbar")).toContainText("Sayfa 1 / 3", { timeout: 30_000 });
    await detail.locator(".dms-preview-toolbar").getByRole("button", { name: "Sonraki sayfa" }).click();
    await expect(detail.locator(".dms-preview-toolbar")).toContainText("Sayfa 2 / 3");
    await detail.locator("details.dms-extracted summary").click();
    await expect(detail.locator("details.dms-extracted")).toContainText("TEST-500");
  });

  test("taranmış görsel tarayıcıda Türkçe OCR ile aranabilir hale gelir", async ({ page }) => {
    test.setTimeout(240_000);
    await loginViaUi(page, owner.username, owner.password);
    await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Merkezi" }).click();
    await page.getByRole("button", { name: "Belge Yükle" }).click();
    const dialog = page.getByRole("dialog", { name: "Belge yükle" });
    await dialog.locator("select[name=spaceId]").selectOption({ label: spaceName });
    await dialog.locator("input[name=file]").setInputFiles(path.join(fixtures, "sertifika.png"));
    await dialog.locator("input[name=title]").fill(`Taranmış sertifika ${suffix}`);
    // Görsel yükleme öncesi tarayıcıda OCR ile incelenir; tamamlanan çıkarım yükleme sonrası yeniden kullanılır.
    await expect(dialog.locator(".dms-analysis")).toContainText(/önerildi|çıkarılamadı|okunamadı/, { timeout: 120_000 });
    await dialog.locator("input[name=number]").fill(`PNG-${suffix}`);
    await dialog.getByRole("button", { name: "Yükle ve işle" }).click();
    await expect(page.locator(".toast")).toContainText("Belge kaydedildi ve içerik aramasına eklendi.", { timeout: 200_000 });
    const detail = page.getByRole("dialog", { name: `Taranmış sertifika ${suffix}` });
    await expect(detail.locator(".dms-image-preview")).toBeVisible();
    await detail.locator("details.dms-extracted summary").click();
    await expect(detail.locator("details.dms-extracted")).toContainText("TEST-500");
    await expect(detail.locator("details.dms-extracted")).toContainText("OCR güven puanı");
  });
});
