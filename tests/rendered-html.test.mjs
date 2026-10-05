import assert from "node:assert/strict";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const request = new Request("http://localhost/", { headers: { accept: "text/html" } });
  if (typeof worker === "function") return worker(request);
  return worker.fetch(
    request,
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("Buray File Hub giriş yüzeyini server-render eder", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /<title>Buray File Hub<\/title>/i);
  assert.match(html, /Güvenli çalışma alanı hazırlanıyor|Buray File Hub/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape|react-loading-skeleton/i);
});

test("production SSR binds every script to a fresh response nonce without inline/eval CSP exemptions", async () => {
  const first = await render(), second = await render();
  const policy = first.headers.get("content-security-policy") ?? "";
  const scripts = policy.split(";").find((directive) => directive.trim().startsWith("script-src ")) ?? "";
  const nonce = /'nonce-([^']+)'/.exec(scripts)?.[1];
  assert.ok(nonce, "Production HTML must carry a script nonce policy");
  assert.doesNotMatch(scripts, /unsafe-inline|unsafe-eval/);
  assert.notEqual(first.headers.get("content-security-policy"), second.headers.get("content-security-policy"));
  assert.equal(first.headers.get("cache-control"), "private, no-store");
  const html = await first.text(), tags = [...html.matchAll(/<script\b[^>]*>/gi)].map((match) => match[0]);
  assert.ok(tags.length > 0);
  for (const tag of tags) assert.ok(tag.includes(`nonce="${nonce}"`), `SSR script lacks the response nonce: ${tag}`);
});
