import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { adminCredentials, apiClient, createReadyUser, createSpace, expect, expectLoggedIn, loginViaUi, test, textFile, uniqueSuffix } from "./support";

test("archive UI downloads a real ZIP containing a scanned DMS file without exposing its private manifest", async ({ page, playwright }) => {
  const baseURL = String(test.info().project.use.baseURL), suffix = uniqueSuffix();
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  const owner = await createReadyUser(playwright, baseURL, admin, { username: `archive.e2e.${suffix}`, displayName: "Archive E2E Owner" });
  const client = await apiClient(playwright, baseURL, owner.username, owner.password);
  try {
    const space = await createSpace(client, { name: `Archive E2E ${suffix}` });
    const file = textFile("archive.txt", `Arşivlenen gerçek belge ${suffix}`);
    const uploaded = await client.upload("/api/dms/documents", { spaceId: space.id, metadata: JSON.stringify({ title: `Arşiv belgesi ${suffix}`, type: "Diğer" }) }, file);
    expect(uploaded.status(), await uploaded.text()).toBe(201);
    await loginViaUi(page, owner.username, owner.password); await expectLoggedIn(page);
    const requested = await client.post(`/api/spaces/${space.id}/archives`);
    expect(requested.status(), await requested.text()).toBe(202);
    const job = await requested.json() as { id: string };
    await expect.poll(async () => {
      const response = await client.get("/api/archives?limit=100");
      const items = await response.json() as Array<{ id: string; status: string }>;
      return items.find((item) => item.id === job.id)?.status;
    }, { timeout: 30_000 }).toBe("READY");
    await page.getByRole("button", { name: "Arşivler", exact: true }).click();
    const row = page.locator(".archive-table tbody tr", { hasText: space.name });
    await expect(row.getByRole("button", { name: "İndir", exact: true })).toBeVisible();
    await expect(page.getByText("ZIP, tam sunucu yedeğinin veya belge saklama politikasının yerine geçmez.", { exact: false })).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent("download"), row.getByRole("button", { name: "İndir", exact: true }).click()]);
    expect(await download.failure()).toBeNull();
    expect(download.suggestedFilename()).toBe(`${space.name}.zip`);
    const path = await download.path(); expect(path).toBeTruthy();
    const zip = unzipSync(await readFile(path!));
    const stored = Object.entries(zip).filter(([name]) => name.endsWith("_archive.txt"));
    expect(stored).toHaveLength(1); expect(Buffer.from(stored[0][1])).toEqual(file.buffer);
    const listed = await client.get("/api/archives?limit=100");
    expect(await listed.text()).not.toContain("dmsManifest");
    const screenshotPath = test.info().outputPath("archive-ui.png");
    await page.screenshot({ path: screenshotPath });
    await test.info().attach("archive-ui", { path: screenshotPath, contentType: "image/png" });
  } finally { await client.dispose(); await admin.dispose(); }
});
