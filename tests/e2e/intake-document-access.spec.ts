import path from "node:path";
import { mkdir } from "node:fs/promises";
import { adminCredentials, apiClient, createReadyUser, createSpace, expect, expectLoggedIn, loginViaUi, selectUploadDocumentType, test, textFile, uniqueSuffix } from "./support";

test.use({ deviceScaleFactor: 2 });

test("document-only intake access: discover an authorized record without opening the shared area", async ({ page, playwright }) => {
  const baseURL = String(test.info().project.use.baseURL);
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  const suffix = uniqueSuffix();
  const user = await createReadyUser(playwright, baseURL, admin, { username: `intake.reader.${suffix}`, displayName: "Elif Yılmaz" });
  const setup = await admin.post("/api/dms/departments", { names: [`İnsan Kaynakları ${suffix}`, `Demiryolu Teknik Ofis ${suffix}`], quotaBytes: String(1024 ** 3) });
  expect(setup.status(), await setup.text()).toBe(201);
  const { intake } = await setup.json() as { intake: { id: string } };
  const create = async (title: string, number: string, content: string) => {
    const response = await admin.upload("/api/dms/documents", { spaceId: intake.id, metadata: JSON.stringify({ title, number, type: "Diğer", confidentiality: "INTERNAL" }) }, textFile(`${number}.txt`, content));
    expect(response.status(), await response.text()).toBe(201);
    return await response.json() as { id: string };
  };
  const hr = await create("İK yeni çalışan oryantasyon kontrol listesi", `IK-ORY-${suffix}`, "İnsan Kaynakları oryantasyon kontrol listesi. İlk gün hesap açılışı, birim tanıtımı ve eğitim planının kontrolü.");
  const technical = await create("Demiryolu hat kesimi saha ölçüm raporu", `TO-OLC-${suffix}`, "Teknik Ofis saha ölçüm raporu. Hat kesimi A, kilometre 12+450, ölçüm tarihi ve kontrol eden teknik ofis sorumlusu.");
  const grant = await admin.post(`/api/dms/documents/${hr.id}/grants`, { userId: user.id, permissions: ["document.view"], clearance: 2, reason: "Oryantasyon kaydını inceleme" });
  expect(grant.status(), await grant.text()).toBe(201);
  const reader = await apiClient(playwright, baseURL, user.username, user.password);
  try {
    const spaces = await (await reader.get("/api/spaces")).json() as Array<{ id: string }>;
    expect(spaces.some((space) => space.id === intake.id)).toBe(false);
    expect((await reader.get(`/api/dms/documents/${technical.id}`)).status()).toBe(404);
    const before = await (await reader.get(`/api/dms/intake/${intake.id}`)).json() as { documents: Array<{ id: string }>; documentOnly: boolean; rules: unknown[] };
    expect(before.documentOnly).toBe(true); expect(before.rules).toEqual([]); expect(before.documents.map((doc) => doc.id)).toEqual([hr.id]);
    await loginViaUi(page, user.username, user.password); await expectLoggedIn(page);
    await page.getByRole("button", { name: "Belge Kabul", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Belge kabul ve departmanlar", exact: true })).toBeVisible();
    await expect(page.getByText("Bu alanda yalnızca belge yetkinizin kapsadığı kayıtları görüyorsunuz.", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Tür ve belge bilgileriyle yükle", exact: true })).toBeHidden();
    await expect(page.getByRole("heading", { name: "Yönlendirme kuralları", exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "Demiryolu hat kesimi saha ölçüm raporu", exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "İK yeni çalışan oryantasyon kontrol listesi", exact: true })).toBeVisible();
    const qa = process.env.FILEHUB_INTAKE_ACCESS_QA_DIR;
    if (qa) { await mkdir(qa, { recursive: true }); await page.screenshot({ path: path.join(qa, "kabul-yetkili-kayit.png"), fullPage: false }); }
    await page.getByRole("button", { name: "İK yeni çalışan oryantasyon kontrol listesi", exact: true }).click();
    const detail = page.getByRole("dialog", { name: "İK yeni çalışan oryantasyon kontrol listesi", exact: true });
    await expect(detail).toBeVisible();
    await expect(detail.getByRole("button", { name: "Onayla", exact: true })).toBeHidden();
    await detail.getByRole("button", { name: "Kapat", exact: true }).click();
    const denied = await admin.post("/api/admin/access/overrides", { userId: user.id, permission: "document.view", scope: "ORGANIZATION", effect: "DENY", reason: "Belge kabul görünürlük kontrolü" });
    expect(denied.status(), await denied.text()).toBe(201);
    await page.getByRole("button", { name: "Yenile", exact: true }).click();
    await expect(page.getByRole("button", { name: "İK yeni çalışan oryantasyon kontrol listesi", exact: true })).toBeHidden();
    const revoked = await (await reader.get("/api/dms/intake")).json() as Array<{ id: string }>;
    expect(revoked.some((space) => space.id === intake.id)).toBe(false);
    if (qa) {
      const override = await denied.json() as { id: string };
      expect((await admin.delete(`/api/admin/access/overrides/${override.id}`)).status()).toBe(204);
      const technicalGrant = await admin.post(`/api/dms/documents/${technical.id}/grants`, { userId: user.id, permissions: ["document.view"], clearance: 2, reason: "Teknik Ofis örneğini inceleme" });
      expect(technicalGrant.status()).toBe(201);
      const space = await createSpace(reader, { name: "Teknik Ofis çalışma alanı" });
      const type = await admin.post("/api/admin/dms/document-types", { name: "Demiryolu hat ölçüm raporu", fields: [
        { key: "section", label: "Hat kesimi", kind: "TEXT", required: true },
        { key: "km", label: "Kilometre bilgisi", kind: "TEXT", required: true },
        { key: "measurement_date", label: "Ölçüm tarihi", kind: "DATE", required: true },
      ] });
      expect(type.status(), await type.text()).toBe(201);
      await page.setViewportSize({ width: 1280, height: 1080 });
      await page.reload(); await expectLoggedIn(page);
      await page.getByRole("button", { name: "Belge Merkezi", exact: true }).click();
      await expect(page.locator(".dms-table tbody tr", { hasText: "Demiryolu hat kesimi saha ölçüm raporu" })).toBeVisible();
      await page.screenshot({ path: path.join(qa, "merkez-ik-teknik.png"), fullPage: false });
      await page.getByRole("button", { name: "Belge Yükle", exact: true }).click();
      const upload = page.getByRole("dialog", { name: "Belge yükle", exact: true });
      await upload.locator("select[name=spaceId]").selectOption(space.id);
      await upload.locator("input[name=file]").setInputFiles(textFile("hat-olcum-raporu.txt", "Hat kesimi A saha ölçüm kaydı. Km 12+450."));
      await selectUploadDocumentType(upload, "Demiryolu hat ölçüm raporu");
      await upload.locator("input[name=title]").fill("Hat kesimi A saha ölçüm raporu");
      await upload.getByLabel("Hat kesimi *").fill("Hat kesimi A");
      await upload.getByLabel("Kilometre bilgisi *").fill("12+450");
      await upload.getByLabel("Ölçüm tarihi *").fill("2026-10-06");
      await expect(upload.locator("input[name=project]")).toHaveCount(0);
      await upload.screenshot({ path: path.join(qa, "yukleme-teknik.png") });
      await upload.getByRole("button", { name: "Vazgeç", exact: true }).click();
    }
  } finally { await reader.dispose(); await admin.dispose(); }
});
