import { adminCredentials, expect, loginViaUi, test, uniqueSuffix } from "./support";

test("critical admin action waits for explicit step-up; Escape never replays the mutation", async ({ page }) => {
  await loginViaUi(page, adminCredentials.username, adminCredentials.password);
  await page.getByRole("button", { name: "Kullanıcılar", exact: true }).click();
  let attempts = 0;
  await page.route("**/api/admin/users", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts += 1;
    await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "STEP_UP_REQUIRED", message: "Yeniden doğrulama gerekli.", details: { ttlMinutes: 15 } } }) });
  });
  await page.getByRole("button", { name: "Yeni Kullanıcı", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Kullanıcı oluştur", exact: true });
  await form.locator("input[name=displayName]").fill("İptal Test Kullanıcısı");
  await form.locator("input[name=username]").fill(`e2e.cancel.${uniqueSuffix()}`);
  await form.locator("input[name=password]").fill("GeciciParola!2026Start");
  await form.getByRole("button", { name: "Kullanıcı Oluştur", exact: true }).click();
  const verification = page.getByRole("dialog", { name: "Yönetici Doğrulaması", exact: true });
  await expect(verification).toBeVisible();
  await expect(verification).toContainText("en fazla 15 dakika");
  await page.keyboard.press("Escape");
  await expect(verification).not.toBeVisible();
  await expect(page.getByRole("alert")).toContainText("doğrulaması iptal edildi");
  expect(attempts).toBe(1);
});

test("admin step-up verifies the actual current account and resumes the pending create exactly once", async ({ page }) => {
  await loginViaUi(page, adminCredentials.username, adminCredentials.password);
  await page.getByRole("button", { name: "Kullanıcılar", exact: true }).click();
  let attempts = 0;
  // Inject only the initial pre-action challenge. Password verification and retried mutation are real API calls.
  await page.route("**/api/admin/users", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts += 1;
    if (attempts > 1) return route.continue();
    await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "STEP_UP_REQUIRED", message: "Yeniden doğrulama gerekli.", details: { ttlMinutes: 15 } } }) });
  });
  const username = `e2e.verify.${uniqueSuffix()}`;
  await page.getByRole("button", { name: "Yeni Kullanıcı", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Kullanıcı oluştur", exact: true });
  await form.locator("input[name=displayName]").fill("Doğrulama Test Kullanıcısı");
  await form.locator("input[name=username]").fill(username);
  await form.locator("input[name=password]").fill("GeciciParola!2026Start");
  await form.getByRole("button", { name: "Kullanıcı Oluştur", exact: true }).click();
  const verification = page.getByRole("dialog", { name: "Yönetici Doğrulaması", exact: true });
  await expect(verification).toBeVisible();
  await verification.getByLabel("Mevcut parolanız", { exact: true }).fill(adminCredentials.password);
  await verification.getByRole("button", { name: "Doğrula ve Devam Et", exact: true }).click();
  await expect(verification).not.toBeVisible();
  await expect(form).not.toBeVisible();
  const users = await (await page.request.get("/api/admin/users")).json();
  expect(users.filter((user: { username: string }) => user.username === username)).toHaveLength(1);
  expect(attempts).toBe(2);
});
