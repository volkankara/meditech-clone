import { randomUUID } from "node:crypto";
import { expect, test as base, type APIRequestContext, type Locator, type Page, type PlaywrightWorkerArgs } from "@playwright/test";

type Playwright = PlaywrightWorkerArgs["playwright"];

// Uçtan uca testler için ortak yardımcılar: API üzerinden hızlı kurulum (kullanıcı, alan, üyelik),
// arayüz üzerinden giriş ve konsol hatası denetimi.

export const adminCredentials = {
  username: process.env.E2E_ADMIN_USERNAME ?? "admin",
  password: process.env.E2E_ADMIN_PASSWORD ?? "LocalAdmin!2026Start",
};
export const userPassword = "E2eKullanici!2026Start";

export type ApiClient = {
  context: APIRequestContext;
  user: { id: string; username: string; displayName: string; role: string };
  get(path: string): Promise<import("@playwright/test").APIResponse>;
  post(path: string, data?: unknown): Promise<import("@playwright/test").APIResponse>;
  patch(path: string, data?: unknown): Promise<import("@playwright/test").APIResponse>;
  delete(path: string, data?: unknown): Promise<import("@playwright/test").APIResponse>;
  upload(path: string, fields: Record<string, string>, file: { name: string; mimeType: string; buffer: Buffer }): Promise<import("@playwright/test").APIResponse>;
  dispose(): Promise<void>;
};

/** Belirtilen kullanıcı için ayrı çerez kavanozu ve CSRF tokenı taşıyan API istemcisi. */
export async function apiClient(playwright: Playwright, baseURL: string, username: string, password: string): Promise<ApiClient> {
  const context = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL } });
  const login = await context.post("/api/auth/login", { data: { username, password, remember: false } });
  expect(login.ok(), `Giriş başarısız (${username}): ${await login.text()}`).toBeTruthy();
  const body = await login.json() as { csrfToken: string; user: ApiClient["user"] };
  const headers = { "x-csrf-token": body.csrfToken };
  return {
    context,
    user: body.user,
    get: (path) => context.get(path),
    post: (path, data) => context.post(path, { data, headers }),
    patch: (path, data) => context.patch(path, { data, headers }),
    delete: (path, data) => context.delete(path, { data, headers }),
    upload: (path, fields, file) => context.post(path, { headers, multipart: { ...fields, file } }),
    dispose: () => context.dispose(),
  };
}

export function uniqueSuffix(): string {
  return randomUUID().slice(0, 8);
}

/** Yönetici ile kullanıcı oluşturur ve zorunlu ilk parola değişimini API üzerinden tamamlar. */
export async function createReadyUser(playwright: Playwright, baseURL: string, admin: ApiClient, options: { username: string; displayName: string; role?: "USER" | "SYSTEM_ADMIN"; quotaGb?: number }) {
  const temporaryPassword = "GeciciParola!2026Start";
  const created = await admin.post("/api/admin/users", {
    username: options.username,
    displayName: options.displayName,
    email: `${options.username}@buray.test`,
    password: temporaryPassword,
    role: options.role ?? "USER",
    quotaBytes: String((options.quotaGb ?? 20) * 1024 ** 3),
  });
  expect(created.status(), await created.text()).toBe(201);
  const user = await created.json() as { id: string };
  const first = await apiClient(playwright, baseURL, options.username, temporaryPassword);
  const changed = await first.post("/api/auth/password", { currentPassword: temporaryPassword, newPassword: userPassword });
  expect(changed.ok(), await changed.text()).toBeTruthy();
  await first.dispose();
  return { id: user.id, username: options.username, password: userPassword };
}

export async function createSpace(client: ApiClient, input: { name: string; description?: string; visibility?: "PRIVATE" | "COMPANY_PUBLIC"; quotaGb?: number }) {
  const response = await client.post("/api/spaces", {
    name: input.name,
    description: input.description ?? "E2E test alanı",
    visibility: input.visibility ?? "PRIVATE",
    quotaBytes: String((input.quotaGb ?? 2) * 1024 ** 3),
  });
  expect(response.status(), await response.text()).toBe(201);
  return await response.json() as { id: string; name: string };
}

export async function loginViaUi(page: Page, username: string, password: string, entry = "/") {
  await page.goto(entry);
  await page.getByPlaceholder("ornek@buray.com").fill(username);
  await page.getByPlaceholder("••••••••••••").fill(password);
  await page.getByRole("button", { name: "Giriş Yap" }).click();
}

export async function expectLoggedIn(page: Page) {
  await expect(page.getByRole("heading", { name: /Günaydın/ })).toBeVisible();
}

export function textFile(name: string, content: string, mimeType = "text/plain") {
  return { name, mimeType, buffer: Buffer.from(content, "utf8") };
}

/** Select an existing managed type using the searchable upload control. */
export async function selectUploadDocumentType(dialog: Locator, name: string) {
  await dialog.getByRole("combobox", { name: "Belge türü *", exact: true }).fill(name);
  await dialog.getByRole("listbox", { name: "Belge türü seçenekleri", exact: true }).getByRole("option", { name, exact: true }).click();
}

const expectedConsoleNoise = [
  /the server responded with a status of 4\d\d/, // Kasıtlı hata senaryoları ve oturum öncesi 401
  /React DevTools/,
  /\[vite\]/,
];

/**
 * Her testte sayfa hataları ve konsol hataları toplanır; beklenen 4xx ağ kayıtları dışında hata bulunursa
 * test başarısız sayılır. Böylece arayüz "sessiz" hatalarla geçmez.
 */
export const test = base.extend<{ consoleGuard: void }>({
  consoleGuard: [async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() !== "error") return;
      const text = message.text();
      if (expectedConsoleNoise.some((pattern) => pattern.test(text))) return;
      problems.push(text);
    });
    await use();
    expect(problems, "Sayfada konsol hatası veya işlenmemiş istisna olmamalı").toEqual([]);
  }, { auto: true }],
});

export { expect };
