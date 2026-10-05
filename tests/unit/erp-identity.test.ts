import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import test from "node:test";
import { loadConfig } from "../../server/config.js";
import { AppError } from "../../server/lib/errors.js";
import { verifyErpPassword, verifyErpSsoToken } from "../../server/services/erp-identity.js";

const env: NodeJS.ProcessEnv = { NODE_ENV: "test", DATABASE_URL: "postgresql://local/test", NEXTCLOUD_URL: "http://localhost:8080", NEXTCLOUD_SERVICE_USER: "fixture", NEXTCLOUD_SERVICE_PASSWORD: "fixture", PUBLIC_APP_URL: "http://localhost:3002" };
const secret = "a1f73d81602b994385ab0bb1355d9f8e343d7897";
const config = loadConfig({ ...env, ERP_AUTH_ENABLED: "true", ERP_API_URL: "http://localhost:9000/api", ERP_SSO_SECRET: secret });
const now = 1_800_000_000;
const claims = { sub: randomUUID(), tenantId: randomUUID(), email: "fixture@buray.test", name: "ERP Fixture", jti: randomUUID(), iss: "buray-erp", aud: "buray-filehub", iat: now, exp: now + 90 };
function token(payload: unknown = claims, header: unknown = { alg: "HS256", typ: "JWT" }, key = secret) {
  const prefix = [header, payload].map((value) => Buffer.from(JSON.stringify(value)).toString("base64url")).join(".");
  return `${prefix}.${createHmac("sha256", key).update(prefix).digest("base64url")}`;
}
const errorCode = (code: string) => (error: unknown) => error instanceof AppError && error.code === code;

test("ERP is closed by default; opt-in requires a non-placeholder secret and production HTTPS", () => {
  assert.equal(loadConfig(env).ERP_AUTH_ENABLED, false);
  assert.throws(() => verifyErpSsoToken(loadConfig(env), token(), now), errorCode("ERP_AUTH_DISABLED"));
  for (const override of [{ ERP_SSO_SECRET: "" }, { ERP_SSO_SECRET: "development-only-filehub-sso-secret" }, { ERP_SSO_SECRET: "x".repeat(513) }, { ERP_API_URL: "https://user:pass@erp.test/api" }, { ERP_API_URL: "https://erp.test/api?key=x" }]) {
    assert.throws(() => loadConfig({ ...env, ERP_AUTH_ENABLED: "true", ERP_API_URL: "http://localhost:9000/api", ERP_SSO_SECRET: secret, ...override }));
  }
  assert.throws(() => loadConfig({ ...env, NODE_ENV: "production", ERP_AUTH_ENABLED: "true", ERP_API_URL: "http://erp.test/api", ERP_SSO_SECRET: secret }), /HTTPS/);
  assert.equal(loadConfig({ ...env, NODE_ENV: "production", ERP_AUTH_ENABLED: "true", ERP_API_URL: "https://erp.test/api", ERP_SSO_SECRET: secret }).ERP_AUTH_ENABLED, true);
  for (const value of ["0", "61"]) assert.throws(() => loadConfig({ ...env, STEP_UP_TTL_MINUTES: value }));
});

test("HS256 SSO validates signature, exact audience/issuer, bounded claims and 90-second time window", () => {
  assert.deepEqual(verifyErpSsoToken(config, token(), now), claims);
  assert.equal(verifyErpSsoToken(config, token({ ...claims, aud: ["another-service", "buray-filehub"] }), now).sub, claims.sub);
  for (const payload of [{ ...claims, sub: "not-uuid" }, { ...claims, tenantId: "not-uuid" }, { ...claims, iss: "attacker" }, { ...claims, aud: "erp" }, { ...claims, name: "x".repeat(121) }, { ...claims, jti: "short" }, { ...claims, aud: Array(9).fill("buray-filehub") }]) {
    assert.throws(() => verifyErpSsoToken(config, token(payload), now), errorCode("ERP_SSO_INVALID"));
  }
  for (const payload of [{ ...claims, exp: now }, { ...claims, iat: now + 6, exp: now + 90 }, { ...claims, exp: now + 91 }, { ...claims, exp: now - 1 }, { ...claims, exp: now + 10, iat: now + 10 }, { ...claims, nbf: now + 10 }]) {
    assert.throws(() => verifyErpSsoToken(config, token(payload), now), errorCode("ERP_SSO_EXPIRED"));
  }
  for (const value of [token(claims, { alg: "none" }), token(claims, { alg: "HS384" }), token(claims, { alg: "HS256", jku: "https://attacker.test" }), token(claims, undefined, "incorrect-secret"), `${token()}=`, "x".repeat(8193), "abc.def.ghi"]) {
    assert.throws(() => verifyErpSsoToken(config, value, now), errorCode("ERP_SSO_INVALID"));
  }
});

const identity = { erpUserId: claims.sub, erpTenantId: claims.tenantId, email: claims.email };
const providerUser = { id: claims.sub, tenantId: claims.tenantId, email: claims.email, firstName: "ERP", lastName: "Fixture" };
const fetchResponse = (response: Response): typeof fetch => async () => response;
test("ERP password verification distinguishes denial from outage and never follows credential redirects", async () => {
  for (const status of [401, 403]) assert.equal(await verifyErpPassword(config, identity, "FakePass!2026", "127.0.0.1", fetchResponse(new Response("denied", { status }))), null);
  for (const status of [429, 500, 503, 302]) await assert.rejects(verifyErpPassword(config, identity, "FakePass!2026", "127.0.0.1", fetchResponse(new Response("outage", { status }))), errorCode("ERP_AUTH_UNAVAILABLE"));
  await assert.rejects(verifyErpPassword(config, identity, "FakePass!2026", "127.0.0.1", async () => { throw new Error("network"); }), errorCode("ERP_AUTH_UNAVAILABLE"));
  let calls = 0;
  const fetcher: typeof fetch = async (url, options) => {
    calls++;
    assert.equal(options!.redirect, "error"); assert.ok(options!.signal);
    if (calls === 1) {
      assert.equal(String(url), "http://localhost:9000/api/iam/login");
      assert.deepEqual(JSON.parse(String(options!.body)), { email: claims.email, password: "FakePass!2026", tenantId: claims.tenantId });
      return Response.json({ requiresMfa: false, user: providerUser, accessToken: "temporary-token-not-returned" });
    }
    assert.equal(String(url), "http://localhost:9000/api/iam/logout");
    assert.equal((options!.headers as Record<string, string>).authorization, "Bearer temporary-token-not-returned");
    return new Response(null, { status: 204 });
  };
  assert.deepEqual(await verifyErpPassword(config, identity, "FakePass!2026", "127.0.0.1", fetcher), providerUser);
  assert.equal(calls, 2);
});

test("ERP rejects tenant/sub/email mismatches, MFA/password-change and malformed or oversized provider bodies", async () => {
  for (const user of [{ ...providerUser, id: randomUUID() }, { ...providerUser, tenantId: randomUUID() }, { ...providerUser, email: "other@buray.test" }]) {
    assert.equal(await verifyErpPassword(config, identity, "FakePass!2026", "127.0.0.1", fetchResponse(Response.json({ requiresMfa: false, user }))), null);
  }
  for (const [body, code] of [[{ requiresMfa: true }, "ERP_MFA_REQUIRED"], [{ requiresMfa: false, user: { ...providerUser, mustChangePassword: true } }, "ERP_PASSWORD_CHANGE_REQUIRED"], [{ malformed: true }, "ERP_AUTH_INVALID_RESPONSE"]] as const) {
    await assert.rejects(verifyErpPassword(config, identity, "FakePass!2026", "127.0.0.1", fetchResponse(Response.json(body))), errorCode(code));
  }
  for (const body of ["not-json", "x".repeat(32 * 1024 + 1)]) await assert.rejects(verifyErpPassword(config, identity, "FakePass!2026", "127.0.0.1", fetchResponse(new Response(body))), errorCode("ERP_AUTH_INVALID_RESPONSE"));
  let called = false;
  await assert.rejects(verifyErpPassword(loadConfig(env), identity, "FakePass!2026", "127.0.0.1", async () => { called = true; return Response.json({}); }), errorCode("ERP_AUTH_DISABLED"));
  assert.equal(called, false);
});
