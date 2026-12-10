import { randomUUID } from "node:crypto";
import type { APIResponse } from "@playwright/test";
import {
  adminCredentials,
  apiClient,
  createReadyUser,
  createSpace,
  expect,
  loginViaUi,
  test as base,
  textFile,
  uniqueSuffix,
  type ApiClient,
} from "./support";

async function ok(res: APIResponse) {
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json();
}
const test = base.extend<Record<never, never>, { staff: { admin: ApiClient; review: ApiClient; outside: ApiClient } }>({
  staff: [
    async ({ playwright }, provideStaff, info) => {
      const url = String(info.project.use.baseURL),
        admin = await apiClient(playwright, url, adminCredentials.username, adminCredentials.password),
        clients = [admin];
      try {
        async function account(prefix: string) {
          const u = await createReadyUser(playwright, url, admin, {
            username: prefix + "." + uniqueSuffix(),
            displayName: prefix,
          });
          const client = await apiClient(playwright, url, u.username, u.password);
          clients.push(client);
          return client;
        }
        await provideStaff({ admin, review: await account("kalibrasyon"), outside: await account("harici") });
      } finally {
        await Promise.all(clients.map((c) => c.dispose()));
      }
    },
    { scope: "worker" },
  ],
});
test.use({ actionTimeout: 15000 });
test("a torque wrench retains two certificate revisions and an out-of-range measurement opens one linked case", async ({
  staff,
  page,
}) => {
  const { admin, review, outside } = staff;
  const { serverProcessing } = await ok(await admin.get("/api/dms/settings"));
  const certificateText = "Kalibrasyon sertifikası";
  const space = await createSpace(admin, { name: "Ölçüm " + uniqueSuffix() });
  await ok(await admin.post("/api/spaces/" + space.id + "/members", { userId: review.user.id, role: "REVIEWER" }));
  const certificate = await ok(
    await admin.upload(
      "/api/dms/documents",
      { spaceId: space.id, metadata: JSON.stringify({ title: "Tork sertifikası", type: "Diğer" }) },
      textFile("sertifika.txt", certificateText),
    ),
  );
  const doc = "/api/dms/documents/" + certificate.id,
    docState = async () => (await (await admin.get(doc)).json()).document;
  async function publish() {
    if (!serverProcessing) {
      const { currentVersion } = await ok(await admin.get(doc));
      if (currentVersion.processing !== "READY") {
        await ok(await admin.post(doc + "/processing", {
          versionId: currentVersion.id, pages: [{ text: certificateText }], processor: "e2e",
        }));
      }
    }
    await expect.poll(async () => (await (await admin.get(doc)).json()).currentVersion.processing).toBe("READY");
    await ok(await admin.post(doc + "/submit", { revision: (await docState()).revision }));
    await ok(await review.post(doc + "/decision", { revision: (await docState()).revision, action: "approve" }));
    return (await docState()).releasedVersionId as string;
  }
  const v1 = await publish();
  await loginViaUi(page, adminCredentials.username, adminCredentials.password, "/#kalite-merkezi");
  await page.getByLabel("Cihaz alanı").selectOption(space.id);
  await page.getByRole("button", { name: "Cihaz ekle" }).click();
  for (const [label, value] of [
    ["Cihaz adı", "Tork anahtarı"],
    ["Seri numarası", "TK-42"],
    ["Cihaz konumu", "Montaj"],
    ["Ölçü birimi", "Nm"],
    ["Alt ölçüm limiti", "9.5"],
    ["Üst ölçüm limiti", "10.5"],
    ["Kalibrasyon aralığı (gün)", "30"],
    ["İlk kalibrasyon tarihi", "2020-01-01"],
  ])
    await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByLabel("Cihaz sorumlusu").selectOption(admin.user.id);
  await page.getByRole("button", { name: "Cihazı kaydet" }).click();
  await expect(page.getByRole("heading", { name: "Tork anahtarı · TK-42" })).toBeVisible();
  async function record(date: string, value: string, version: string, decision: string) {
    await page.getByRole("button", { name: "Kalibrasyon gir" }).click();
    await page.getByLabel("Ölçüm tarihi").fill(date);
    await page.getByLabel("Ölçüm sonucu (Nm)").fill(value);
    await page.getByLabel("Kullanım kararı").selectOption(decision);
    await page.getByLabel("Yayımlanmış sertifika sürümü").selectOption(version);
    await page.getByLabel("Kalibrasyon notu").fill("Standartla karşılaştırıldı.");
    await page.getByRole("button", { name: "Ölçümü kaydet" }).click();
    await expect(page.getByRole("button", { name: "Kalibrasyon gir" })).toBeVisible();
  }
  await record("2020-01-01", "10", v1, "USE");
  await ok(
    await admin.post(doc + "/revise", {
      revision: (await docState()).revision,
      reason: "İkinci kalibrasyon sertifikası",
    }),
  );
  const v2 = await publish();
  expect(v2).not.toBe(v1);
  await page.getByRole("button", { name: "Cihaz listesine dön" }).click();
  await page.getByLabel("Süresi geçen cihazlar").check();
  await page.getByRole("button", { name: "Tork anahtarı · TK-42" }).click();
  await record("2020-02-01", "11", v2, "HOLD");
  await expect(page.getByRole("button", { name: "Tork sertifikası · Sürüm 1" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Tork sertifikası · Sürüm 2" })).toBeVisible();
  const devices = await ok(await admin.get("/api/quality/devices?spaceId=" + space.id + "&expired=1"));
  expect(devices[0]).toMatchObject({ serial: "TK-42", usage: "HOLD", dueOn: "2020-03-02T00:00:00.000Z" });
  const route = "/api/quality/devices/" + devices[0].id,
    rows = (await ok(await admin.get(route))).calibrations;
  expect(rows.map((r: { evidenceDocument: { id: string } }) => r.evidenceDocument.id)).toEqual([v2, v1]);
  expect((await outside.get(route)).status()).toBe(404);
  expect(
    (
      await admin.post(route + "/calibrations", {
        id: randomUUID(),
        measuredOn: "2020-02-03",
        value: 11,
        useDecision: "USE",
        note: "Uygun değil.",
        certificateId: v2,
      })
    ).status(),
  ).toBe(400);
  await page.getByRole("button", { name: "Ölçümden DÖF aç" }).click();
  await page.getByLabel("DÖF hedef tarihi").fill("2026-12-15");
  await page.getByRole("button", { name: "Bağlantılı DÖF oluştur" }).click();
  await expect(page.getByRole("heading", { name: /DÖF-.*Limit dışı/ })).toBeVisible();
  await page.getByRole("button", { name: "Tork anahtarı · TK-42" }).click();
  await expect(page.getByRole("button", { name: /DÖF-.*kaydını aç/ })).toBeVisible();
  const link = "/api/quality/calibrations/" + rows[0].id + "/case",
    input = { ownerId: admin.user.id, dueAt: "2026-12-15" };
  const again = await Promise.all([admin.post(link, input), admin.post(link, input)]);
  expect(again.map((r) => r.status())).toEqual([200, 200]);
  expect((await again[0].json()).id).toBe((await again[1].json()).id);
});
test("dated supplier decisions retain their weighted scores, evidence and historical approved list", async ({
  staff,
  page,
}) => {
  const { admin, outside } = staff,
    space = await createSpace(admin, { name: "Satın alma " + uniqueSuffix() });
  const evidence = await ok(
    await admin.post("/api/quality/cases", {
      id: randomUUID(),
      spaceId: space.id,
      versionId: null,
      title: "Etiket uyuşmazlığı",
      description: "Ürün kabulünde belgelendi.",
      source: "Tedarikçi",
      ownerId: admin.user.id,
      dueAt: "2020-02-01",
    }),
  );
  await loginViaUi(page, adminCredentials.username, adminCredentials.password, "/#kalite-merkezi");
  await page.getByLabel("Tedarikçi alanı").selectOption(space.id);
  await page.getByRole("button", { name: "Ölçüt sürümü ekle" }).click();
  await page.getByLabel("Yürürlük tarihi").fill("2020-01-01");
  await page.getByRole("button", { name: "Ölçüt sürümünü yayımla" }).click();
  await page.getByRole("button", { name: "Tedarikçi ekle" }).click();
  await page.getByLabel("Tedarikçi adı").fill("Örnek Cıvata");
  await page.getByLabel("Tedarikçi kodu").fill("TC-55");
  await page.getByRole("button", { name: "Tedarikçiyi kaydet" }).click();
  await expect(page.getByRole("heading", { name: "TC-55 · Örnek Cıvata" })).toBeVisible();
  async function assess(start: string, end: string, scores: number[], weights: number[]) {
    await page.getByRole("button", { name: "Dönem puanı gir" }).click();
    await page.getByLabel("Dönem sonu").fill(end);
    await page.getByLabel("Dönem başlangıcı").fill(start);
    await page.getByLabel("Karar tarihi").fill(end);
    await page.getByLabel("Ürün kalitesi · %" + weights[0]).fill(String(scores[0]));
    await page.getByLabel("Zamanında teslim · %" + weights[1]).fill(String(scores[1]));
    await page.getByLabel("Dayanak DÖF kayıtları").selectOption(evidence.id);
    await page.getByLabel("Değerlendirme gerekçesi").fill("Teslim çizelgesi ve DÖF incelendi.");
    await page.getByRole("button", { name: "Dönem değerlendirmesini kaydet" }).click();
    await expect(page.getByRole("button", { name: "Dönem puanı gir" })).toBeVisible();
  }
  await assess("2020-01-01", "2020-01-31", [100, 75], [60, 40]);
  await expect(page.getByText(/90 puan · Onaylı/)).toBeVisible();
  await ok(
    await admin.post("/api/quality/supplier-rubrics", {
      id: randomUUID(),
      spaceId: space.id,
      validFrom: "2020-02-01",
      criteria: [
        { label: "Ürün kalitesi", weight: 20 },
        { label: "Zamanında teslim", weight: 80 },
      ],
      approveAt: 85,
      conditionAt: 60,
    }),
  );
  await page.getByRole("button", { name: "Tedarikçi listesine dön" }).click();
  await page.getByRole("button", { name: "TC-55 · Örnek Cıvata" }).click();
  await assess("2020-02-01", "2020-02-29", [100, 50], [20, 80]);
  await expect(page.getByText(/60 puan · Koşullu/)).toBeVisible();
  await expect(page.getByText(/90 puan · Onaylı/)).toBeVisible();
  const list = (asOf: string) => admin.get("/api/quality/suppliers?spaceId=" + space.id + "&asOf=" + asOf).then(ok);
  const jan = await list("2020-01-31"),
    feb = await list("2020-02-29");
  expect(jan.approved).toHaveLength(1);
  expect(feb.approved).toHaveLength(0);
  const path = "/api/quality/suppliers/" + jan.suppliers[0].id;
  expect((await outside.get(path)).status()).toBe(404);
  await page.getByRole("button", { name: "Tedarikçi listesine dön" }).click();
  await page.getByLabel("Onaylı liste tarihi").fill("2020-01-31");
  await page.getByRole("button", { name: "Örnek Cıvata · TC-55", exact: true }).click();
  await page
    .getByRole("button", { name: /DÖF-.*Etiket uyuşmazlığı/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: /DÖF-.*Etiket uyuşmazlığı/ })).toBeVisible();
});
