import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { prisma } from "../../server/lib/prisma.js";

test("optional DMS providers: production disabled profile, authorization, explicit opt-in and history", async (t) => {
  const secrets = { OPENAI_API_KEY: "synthetic-server-only", GOOGLE_CLIENT_ID: "synthetic-client", GOOGLE_CLIENT_SECRET: "synthetic-secret", GOOGLE_REFRESH_TOKEN: "synthetic-refresh", GMAIL_LABEL_ID: "Label_synthetic", GMAIL_MAILBOX: "synthetic@example.test" };
  const flags = { DMS_CONTRACT_REVIEW_ENABLED: "false", DMS_AI_CLASSIFICATION_ENABLED: "false", DMS_GMAIL_INTAKE_ENABLED: "false" };
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  let allowSynthetic = false;
  let rejectOAuth = false;
  t.mock.method(globalThis, "fetch", (async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return originalFetch(input, init);
    calls.push(url.href);
    assert.ok(allowSynthetic, "Disabled profile must never attempt external network access");
    if (url.href === "https://api.openai.com/v1/responses") {
      assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${secrets.OPENAI_API_KEY}`);
      const payload = JSON.parse(String(init?.body));
      assert.equal(payload.store, false);
      const result = payload.text.format.name === "contract_review"
        ? { summary: "SENTETİK — gerçek sağlayıcı incelemesi değildir.", warnings: [], missing_terms: [], findings: [] }
        : { type: "Diğer", department: "", confidence: 40, reason: "Sentetik test" };
      return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(result) }] }] });
    }
    if (url.href === "https://oauth2.googleapis.com/token") return rejectOAuth ? new Response(null, { status: 401 }) : Response.json({ access_token: "synthetic-access" });
    if (url.href === "https://gmail.googleapis.com/gmail/v1/users/me/profile") return Response.json({ emailAddress: secrets.GMAIL_MAILBOX });
    if (url.pathname === "/gmail/v1/users/me/messages" && url.hostname === "gmail.googleapis.com") return Response.json({ messages: [], nextPageToken: "synthetic-next" });
    throw new Error("Unexpected non-local request; no real provider connection is permitted");
  }) satisfies typeof fetch);
  const dev = await buildApp(loadConfig({ ...process.env, NODE_ENV: "test", DMS_SERVER_PROCESSING_ENABLED: "false", ...flags }));
  const apps = [dev];
  const oldSetting = await prisma.systemSetting.findUnique({ where: { key: "aiClassification" } });
  t.after(async () => {
    if (oldSetting) {
      const restore = { ...oldSetting, value: oldSetting.value === null ? Prisma.JsonNull : oldSetting.value };
      await prisma.systemSetting.upsert({ where: { key: oldSetting.key }, create: restore, update: restore });
    }
    else await prisma.systemSetting.deleteMany({ where: { key: "aiClassification" } });
    for (const app of apps) await app.close();
    await prisma.$disconnect();
  });
  await prisma.systemSetting.upsert({ where: { key: "aiClassification" }, create: { key: "aiClassification", value: true }, update: { value: true } });
  const login = async (username: string, password: string, address: string) => {
    const res = await dev.inject({ method: "POST", url: "/api/auth/login", remoteAddress: address, payload: { username, password, remember: false } });
    assert.equal(res.statusCode, 200, res.body);
    const cookie = res.headers["set-cookie"];
    assert.ok(cookie);
    return { cookie: (Array.isArray(cookie) ? cookie[0] : cookie).split(";")[0], "x-csrf-token": res.json().csrfToken, origin: process.env.PUBLIC_APP_URL!, host: new URL(process.env.PUBLIC_APP_URL!).host };
  };
  const admin = await login(process.env.SYSTEM_ADMIN_TEST_USERNAME || "admin", process.env.SYSTEM_ADMIN_TEST_PASSWORD!, "10.92.0.1");
  const username = `external.${randomUUID().slice(0, 8)}`;
  const password = "SyntheticProvider!2026";
  const createdUser = await dev.inject({ method: "POST", url: "/api/admin/users", headers: admin, payload: { username, displayName: "Synthetic Provider Owner", email: `${username}@example.test`, password, role: "USER" } });
  assert.equal(createdUser.statusCode, 201, createdUser.body);
  await prisma.user.update({ where: { id: createdUser.json().id }, data: { mustChangePassword: false } });
  const owner = await login(username, password, "10.92.0.2");
  const space = await dev.inject({ method: "POST", url: "/api/spaces", headers: owner, payload: { name: username, visibility: "PRIVATE", quotaBytes: String(1024 ** 3) } });
  assert.equal(space.statusCode, 201, space.body);
  const spaceId: string = space.json().id;
  await prisma.sharedSpace.update({ where: { id: spaceId }, data: { kind: "INTAKE" } });
  const boundary = `fixture${randomUUID()}`;
  const text = "Madde 1: Sentetik test metni. Ödeme otuz gün içinde yapılır.";
  const upload = await dev.inject({ method: "POST", url: "/api/dms/documents", headers: { ...owner, "content-type": `multipart/form-data; boundary=${boundary}` }, payload: Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="spaceId"\r\n\r\n${spaceId}\r\n--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify({ title: "Synthetic", type: "Diğer" })}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="synthetic.txt"\r\nContent-Type: text/plain\r\n\r\n${text}\r\n--${boundary}--\r\n`) });
  assert.equal(upload.statusCode, 201, upload.body);
  const document = upload.json<{ id: string; versionId: string }>();
  const processed = await dev.inject({ method: "POST", url: `/api/dms/documents/${document.id}/processing`, headers: owner, payload: { versionId: document.versionId, pages: [{ text, confidence: 98 }], processor: "synthetic" } });
  assert.equal(processed.statusCode, 200, processed.body);
  // Synthetic evidence only: this is NOT a real ClamAV acceptance test.
  await prisma.documentVersion.update({ where: { id: document.versionId }, data: { scanEngine: "clamav-clamd" } });
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "production", DMS_MALWARE_SCANNER_MODE: "disabled", ...secrets, ...flags, GMAIL_INTAKE_SPACE_ID: spaceId };
  const disabled = await buildApp(loadConfig(env));
  apps.push(disabled);
  const contractUrl = `/api/dms/documents/${document.id}/contract-reviews`;
  const gmailUrl = `/api/dms/intake/${spaceId}/gmail`;
  const routeUrl = `/api/dms/intake/${spaceId}/route`;
  const profile = { company: "Synthetic", role: "Satıcı", law: "Test", priorities: "Test" };
  const payload = { requestId: randomUUID(), versionId: document.versionId, profile };
  const expectError = (res: { statusCode: number; json: () => { error: { code: string } }; body: string }, status: number, code: string) => {
    assert.equal(res.statusCode, status, res.body);
    assert.equal(res.json().error.code, code);
  };
  for (const apiKey of [undefined, "synthetic-user-override"]) {
    expectError(await disabled.inject({ method: "POST", url: contractUrl, headers: owner, payload: { ...payload, ...(apiKey ? { apiKey } : {}) } }), 503, "CONTRACT_REVIEW_DISABLED");
  }
  expectError(await disabled.inject({ method: "POST", url: gmailUrl, headers: owner }), 503, "GMAIL_INTAKE_DISABLED");
  assert.equal(await prisma.gmailCursor.count({ where: { spaceId } }), 0);
  assert.equal(await prisma.contractReview.count({ where: { documentId: document.id } }), 0);
  const routed = await disabled.inject({ method: "POST", url: routeUrl, headers: owner, payload: { documentId: document.id } });
  assert.equal(routed.statusCode, 200, routed.body);
  assert.equal(routed.json().classifier, "rules", "Stored true policy cannot override deployment disable");
  const settings = await disabled.inject({ method: "GET", url: "/api/dms/settings", headers: owner });
  const capabilities = settings.json();
  assert.equal(capabilities.contractReviewEnabled, false);
  assert.equal(capabilities.contractUserKeyAllowed, false);
  assert.equal(capabilities.gmailIntakeEnabled, false);
  assert.deepEqual(capabilities.aiClassification.enabled, false);
  for (const secret of Object.values(secrets)) assert.ok(!settings.body.includes(secret));
  const unauth = await disabled.inject({ method: "POST", url: contractUrl, payload });
  assert.equal(unauth.statusCode, 401);
  const noCsrf = await disabled.inject({ method: "POST", url: gmailUrl, headers: { cookie: owner.cookie } });
  assert.equal(noCsrf.statusCode, 403);
  // System admin is not implicitly authorized to read a private user's document.
  assert.equal((await disabled.inject({ method: "GET", url: contractUrl, headers: admin })).statusCode, 404);
  assert.deepEqual(calls, [], "No disabled endpoint, worker-shared classification service or injected user key triggered a provider call");

  const enabled = await buildApp(loadConfig({ ...env, DMS_CONTRACT_REVIEW_ENABLED: "true", DMS_AI_CLASSIFICATION_ENABLED: "true", DMS_GMAIL_INTAKE_ENABLED: "true" }));
  apps.push(enabled);
  expectError(await enabled.inject({ method: "POST", url: contractUrl, headers: owner, payload: { ...payload, apiKey: "synthetic-user-override" } }), 403, "CONTRACT_USER_KEY_DISABLED");
  assert.equal(calls.length, 0);
  allowSynthetic = true;
  const review = await enabled.inject({ method: "POST", url: contractUrl, headers: owner, payload });
  assert.equal(review.statusCode, 200, review.body);
  assert.equal(review.json().status, "COMPLETED");
  assert.equal(calls.length, 1);
  const replay = await enabled.inject({ method: "POST", url: contractUrl, headers: owner, payload });
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(calls.length, 1, "Idempotent review replay does not incur another provider request");
  expectError(await enabled.inject({ method: "POST", url: contractUrl, headers: owner, payload: { ...payload, profile: { ...profile, priorities: "Changed" } } }), 409, "CONTRACT_REQUEST_MISMATCH");
  assert.equal(calls.length, 1, "A changed profile cannot reuse a completed request ID");
  const history = await disabled.inject({ method: "GET", url: contractUrl, headers: owner });
  assert.equal(history.statusCode, 200, history.body);
  assert.equal(history.json().enabled, false);
  assert.equal(history.json().reviews[0].id, payload.requestId, "Disabling new requests does not hide existing history");
  await prisma.systemSetting.update({ where: { key: "aiClassification" }, data: { value: false } });
  assert.equal((await enabled.inject({ method: "POST", url: routeUrl, headers: owner, payload: { documentId: document.id } })).json().classifier, "rules");
  assert.equal(calls.length, 1);
  await prisma.systemSetting.update({ where: { key: "aiClassification" }, data: { value: true } });
  const classified = await enabled.inject({ method: "POST", url: routeUrl, headers: owner, payload: { documentId: document.id } });
  assert.equal(classified.statusCode, 200, classified.body);
  assert.equal(classified.json().classifier, "ai");
  assert.equal(calls.length, 2);
  const imported = await enabled.inject({ method: "POST", url: gmailUrl, headers: owner });
  assert.equal(imported.statusCode, 200, imported.body);
  assert.equal(calls.length, 5);
  const cursor = await prisma.gmailCursor.findUniqueOrThrow({ where: { spaceId } });
  assert.equal(cursor.cursor, "synthetic-next");
  rejectOAuth = true;
  expectError(await enabled.inject({ method: "POST", url: gmailUrl, headers: owner }), 502, "GMAIL_AUTH_FAILED");
  assert.deepEqual(await prisma.gmailCursor.findUniqueOrThrow({ where: { spaceId } }), cursor, "Failed refresh must not advance or mutate cursor");
  calls.length = 0;
  allowSynthetic = false;
  expectError(await disabled.inject({ method: "POST", url: gmailUrl, headers: owner }), 503, "GMAIL_INTAKE_DISABLED");
  expectError(await disabled.inject({ method: "POST", url: contractUrl, headers: owner, payload: { ...payload, requestId: randomUUID() } }), 503, "CONTRACT_REVIEW_DISABLED");
  assert.deepEqual(calls, []);
});
