import assert from "node:assert/strict";
import test from "node:test";
import { portalSecurityHeaders } from "../../app/security-policy.js";

test("production portal script policy generates fresh unpredictable nonces and forbids inline/eval execution", () => {
  const first = portalSecurityHeaders(), second = portalSecurityHeaders();
  assert.match(first.nonce, /^[A-Za-z0-9+/]{32}$/);
  assert.notEqual(first.nonce, second.nonce);
  const policy = first.headers["Content-Security-Policy"];
  const scripts = policy.split("; ").find((directive) => directive.startsWith("script-src "))!;
  assert.ok(scripts.includes(`'nonce-${first.nonce}'`));
  assert.ok(scripts.includes("'strict-dynamic'"));
  assert.doesNotMatch(scripts, /unsafe-inline|unsafe-eval|https:|\*/);
  assert.ok(policy.includes("object-src 'none'"));
  assert.ok(policy.includes("frame-ancestors 'none'"));
  assert.equal(first.headers["Cache-Control"], "private, no-store");
  assert.equal(first.headers["Referrer-Policy"], "no-referrer");
  assert.equal(first.headers["X-Content-Type-Options"], "nosniff");
});
