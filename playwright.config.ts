import { defineConfig } from "@playwright/test";

const chromiumExecutablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

// Uçtan uca testler yerel yığına (scripts/local-stack.mjs) karşı koşar. `npm run test:local` yığını kendisi
// başlatır ve PLAYWRIGHT_BASE_URL verir; `npx playwright test` tek başına çalıştırılırsa yığın otomatik açılır.
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  outputDir: ".local/playwright",
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3002",
    locale: "tr-TR",
    timezoneId: "Europe/Istanbul",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : { command: "node scripts/local-stack.mjs --browser-processing", url: "http://localhost:3002/healthz", reuseExistingServer: true, timeout: 300_000 },
  // CI normalde Playwright'ın kilitli Chromium ikilisini kullanır. İndirme yapılamayan kontrollü yerel
  // ortamlarda aynı testler, açıkça verilen Chromium tabanlı sistem tarayıcısıyla da çalıştırılabilir.
  projects: [{ name: "chromium", use: { browserName: "chromium", ...(chromiumExecutablePath ? { launchOptions: { executablePath: chromiumExecutablePath } } : {}) } }],
});
