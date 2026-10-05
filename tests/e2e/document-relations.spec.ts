import { adminCredentials, apiClient, createReadyUser, createSpace, expect, expectLoggedIn, loginViaUi, test, textFile, uniqueSuffix } from "./support";

test("document relation UI creates a hierarchy, opens its inverse and removes only the link", async ({ page, playwright }) => {
  const baseURL = String(test.info().project.use.baseURL);
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  const suffix = uniqueSuffix(); const space = await createSpace(admin, { name: `Relation UI ${suffix}` });
  const upload = async (title: string, type: string) => {
    const response = await admin.upload("/api/dms/documents", { spaceId: space.id, metadata: JSON.stringify({ title, type, number: `${type === "Prosedür" ? "PR" : "TL"}-${suffix}` }) }, textFile("relation.txt", "Relation document fixture"));
    expect(response.status(), await response.text()).toBe(201);
    return response.json() as Promise<{ id: string; versionId: string }>;
  };
  const parentTitle = `Prosedür ${suffix}`; const childTitle = `Talimat ${suffix}`;
  const parent = await upload(parentTitle, "Prosedür"); const child = await upload(childTitle, "Diğer");
  await loginViaUi(page, adminCredentials.username, adminCredentials.password); await expectLoggedIn(page);
  await page.getByRole("button", { name: "Belge Merkezi", exact: true }).click();
  await page.getByRole("button", { name: new RegExp(parentTitle) }).click();
  const parentDialog = page.getByRole("dialog", { name: parentTitle });
  await parentDialog.getByRole("tab", { name: "İlişkiler", exact: true }).click();
  await parentDialog.getByLabel("İlişkilendirilecek belgeyi ara").fill(childTitle);
  await parentDialog.getByRole("button", { name: "Belge ara", exact: true }).click();
  await parentDialog.getByRole("combobox", { name: "Hedef belge", exact: true }).selectOption(child.id);
  await parentDialog.getByRole("combobox", { name: "İlişki türü", exact: true }).selectOption("CONTAINS");
  await parentDialog.getByRole("button", { name: "İlişki ekle", exact: true }).click();
  await expect(parentDialog.getByRole("status")).toContainText("Belge ilişkisi eklendi");
  await expect(parentDialog.locator(".dms-version-card strong", { hasText: "İçerir" })).toBeVisible();
  await parentDialog.getByRole("button", { name: `TL-${suffix} · ${childTitle}`, exact: true }).click();
  const childDialog = page.getByRole("dialog", { name: childTitle });
  await expect(childDialog).toBeVisible();
  await childDialog.getByRole("tab", { name: "İlişkiler", exact: true }).click();
  await expect(childDialog.getByText("Üst belgesi", { exact: true })).toBeVisible();
  await childDialog.getByRole("button", { name: `PR-${suffix} ilişkisini kaldır`, exact: true }).click();
  await expect(childDialog.getByRole("status")).toContainText("İlişki kaldırıldı");
  await expect(childDialog.getByText("Görünür belge ilişkisi yok", { exact: true })).toBeVisible();
  const original = await (await admin.get(`/api/dms/documents/${parent.id}`)).json() as { document: { currentVersionId: string; revision: number }; versions: unknown[] };
  expect(original.document.currentVersionId).toBe(parent.versionId); expect(original.document.revision).toBe(1); expect(original.versions).toHaveLength(1);
  await admin.dispose();
});

test("viewer sees only authorized relation targets, with no management controls or hidden audit metadata", async ({ page, playwright }) => {
  const baseURL = String(test.info().project.use.baseURL);
  const admin = await apiClient(playwright, baseURL, adminCredentials.username, adminCredentials.password);
  const suffix = uniqueSuffix(); const space = await createSpace(admin, { name: `Relation private ${suffix}` });
  const reader = await createReadyUser(playwright, baseURL, admin, { username: `relation.reader.${suffix}`, displayName: "Relation reader" });
  const membership = await admin.post(`/api/spaces/${space.id}/members`, { userId: reader.id, role: "VIEWER" });
  expect(membership.ok(), await membership.text()).toBe(true);
  const upload = async (name: string, confidentiality = "INTERNAL") => {
    const response = await admin.upload("/api/dms/documents", { spaceId: space.id, metadata: JSON.stringify({ title: `${name} ${suffix}`, type: "Diğer", number: `${name}-${suffix}`, confidentiality }) }, textFile("relation.txt", "Relation access fixture"));
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()) as { id: string };
  };
  const root = await upload("VisibleRoot"); const visible = await upload("VisibleTarget"); const secret = await upload("SecretTarget", "TOP_SECRET");
  for (const target of [visible, secret]) {
    const response = await admin.post(`/api/dms/documents/${root.id}/relations`, { targetDocumentId: target.id, kind: "RELATED", sourceRevision: 1, targetRevision: 1 });
    expect(response.status(), await response.text()).toBe(201);
  }
  await loginViaUi(page, reader.username, reader.password); await expectLoggedIn(page);
  await page.getByRole("button", { name: "Belge Merkezi", exact: true }).click();
  await page.getByRole("button", { name: new RegExp(`VisibleRoot ${suffix}`) }).click();
  const dialog = page.getByRole("dialog", { name: `VisibleRoot ${suffix}` });
  await dialog.getByRole("tab", { name: "İlişkiler", exact: true }).click();
  await expect(dialog.getByRole("button", { name: `VisibleTarget-${suffix} · VisibleTarget ${suffix}`, exact: true })).toBeVisible();
  await expect(dialog.getByLabel("İlişkilendirilecek belgeyi ara")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /ilişkisini kaldır/ })).toHaveCount(0);
  await expect(dialog).not.toContainText("SecretTarget");
  const client = await apiClient(playwright, baseURL, reader.username, reader.password);
  const activity = await client.get(`/api/dms/documents/${root.id}/activity`);
  expect(activity.ok()).toBe(true); expect(await activity.text()).not.toContain(secret.id); expect(await activity.text()).not.toContain("SecretTarget");
  await client.dispose(); await admin.dispose();
});
