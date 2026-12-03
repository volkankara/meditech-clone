import assert from "node:assert/strict";
import test from "node:test";
import { fetchGmailAttachments, gmailConfigured, type GmailConfig } from "../../server/dms/gmail.js";
import { AppError } from "../../server/lib/errors.js";

const config: GmailConfig = { clientId: "synthetic-client", clientSecret: "synthetic-secret", refreshToken: "synthetic-refresh", labelId: "Label_test", mailbox: "test@example.test", intakeSpaceId: "00000000-0000-4000-8000-000000000000" };

function fakeFetch(calls: Array<{ url: string; method: string }>, overrides: Partial<Record<string, () => Response>> = {}): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET" });
    if (url === "https://oauth2.googleapis.com/token") return overrides.token?.() ?? Response.json({ access_token: "synthetic-access" });
    if (url.endsWith("/profile")) return overrides.profile?.() ?? Response.json({ emailAddress: "test@example.test" });
    if (url.includes("/messages?")) {
      const params = new URL(url).searchParams;
      assert.equal(params.get("labelIds"), "Label_test");
      assert.equal(params.get("pageToken"), "cursor-start");
      return Response.json({ messages: [{ id: "test-message" }], nextPageToken: "cursor-next" });
    }
    if (url.endsWith("?format=full")) {
      return Response.json({ payload: { headers: [{ name: "Subject", value: "Sentetik fatura" }, { name: "From", value: "vendor@example.test" }], parts: [
        { partId: "1", filename: "test.txt", body: { attachmentId: "attachment-test", size: 10 } },
        { partId: "2", filename: "blocked.exe", body: { size: 12 } },
        { partId: "3", filename: "inline.txt", body: { data: Buffer.from("inline test").toString("base64url"), size: 11 } },
      ] } });
    }
    if (url.endsWith("/attachments/attachment-test")) return Response.json({ data: Buffer.from("Fatura no 5 KDV").toString("base64url") });
    throw new Error(`Unexpected endpoint ${url}`);
  }) as typeof fetch;
}

test("yapılandırma eksikse Gmail alımı kapalıdır", () => {
  assert.equal(gmailConfigured(config), true);
  assert.equal(gmailConfigured({ ...config, labelId: undefined }), false);
});

test("etiketli sayfalı alım, iç içe ve satır içi ekler, tür reddi ve yalnız okuma çağrıları", async () => {
  const calls: Array<{ url: string; method: string }> = [];
  const page = await fetchGmailAttachments(config, "cursor-start", fakeFetch(calls));
  assert.equal(page.attachments.length, 2);
  assert.equal(new TextDecoder().decode(page.attachments[0].data), "Fatura no 5 KDV");
  assert.equal(page.attachments[0].subject, "Sentetik fatura");
  assert.equal(page.cursor, "cursor-next");
  assert.equal(page.skipped.length, 1);
  assert.ok(calls.every((call) => call.method === "GET" || call.url === "https://oauth2.googleapis.com/token"));
});

test("posta kutusu uyuşmazlığı ve OAuth hatası açık hata verir", async () => {
  await assert.rejects(fetchGmailAttachments(config, "cursor-start", fakeFetch([], { profile: () => Response.json({ emailAddress: "other@example.test" }) })), (error: unknown) => error instanceof AppError && error.code === "GMAIL_MAILBOX_MISMATCH");
  await assert.rejects(fetchGmailAttachments(config, "cursor-start", fakeFetch([], { token: () => Response.json({}, { status: 401 }) })), (error: unknown) => error instanceof AppError && error.code === "GMAIL_AUTH_FAILED");
});
