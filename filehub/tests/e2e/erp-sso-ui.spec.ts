import { expect, test } from "./support";

test("ERP login UI removes a rejected ticket before POST and never retries it on reload", async ({ page }) => {
  // Frontend error/privacy contract only; real signed-ticket acceptance is tested in integration.
  const ticket = `${"h".repeat(30)}.${"p".repeat(80)}.${"s".repeat(43)}`;
  const submitted: string[] = [], urls: string[] = [];
  page.on("request", (request) => urls.push(request.url()));
  await page.route("**/api/auth/erp-sso", async (route) => {
    expect(new URL(page.url()).hash).toBe("");
    submitted.push(route.request().postDataJSON().token);
    await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "ERP_SSO_EXPIRED", message: "ERP giriş biletinin süresi dolmuş. ERP kısayolunu yeniden kullanın." } }) });
  });
  await page.goto(`/#erp-sso=${encodeURIComponent(ticket)}`);
  await expect(page.getByRole("alert")).toContainText("ERP giriş biletinin süresi dolmuş");
  await expect(page.getByRole("button", { name: "Giriş Yap", exact: true })).toBeVisible();
  expect(submitted).toEqual([ticket]);
  expect(new URL(page.url()).hash).toBe("");
  expect(urls.some((url) => url.includes(ticket))).toBe(false);
  expect(await page.evaluate((value) => Object.values(localStorage).some((entry) => entry.includes(value)), ticket)).toBe(false);
  expect(await page.evaluate((value) => Object.values(sessionStorage).some((entry) => entry.includes(value)), ticket)).toBe(false);
  await page.reload();
  await expect(page.getByRole("button", { name: "Giriş Yap", exact: true })).toBeVisible();
  expect(submitted).toEqual([ticket]);
});

test("malformed ERP fragment is removed without calling the ticket endpoint", async ({ page }) => {
  let posts = 0;
  page.on("request", (request) => { if (request.url().endsWith("/api/auth/erp-sso")) posts += 1; });
  await page.goto("/#erp-sso=%ZZ");
  await expect(page.getByRole("alert")).toContainText("ERP giriş bağlantısı geçersiz");
  await expect(page.getByRole("button", { name: "Giriş Yap", exact: true })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  expect(posts).toBe(0);
});
