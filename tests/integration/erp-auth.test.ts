import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { sha256 } from "../../server/lib/crypto.js";
import { prisma } from "../../server/lib/prisma.js";
import { requireRecentAuthentication } from "../../server/services/auth.js";

const secret = "9ff0a93b464e4accab4f08c64384d3c320fb6f80481afaaa";
function ticket(sub: string, tenantId: string, email: string, overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub, tenantId, email, name: "ERP verified profile", jti: randomUUID(), iss: "buray-erp", aud: "buray-filehub", iat: now, exp: now + 90, ...overrides };
  const prefix = [ { alg: "HS256", typ: "JWT" }, claims ].map((item) => Buffer.from(JSON.stringify(item)).toString("base64url")).join(".");
  return { token: `${prefix}.${createHmac("sha256", secret).update(prefix).digest("base64url")}`, claims };
}
function cookieHeaders(response: { headers: Record<string, unknown>; json: <T>() => T }) {
  return { cookie: String(response.headers["set-cookie"]).split(";")[0], "x-csrf-token": response.json<{ csrfToken: string }>().csrfToken, host: "localhost:3002", origin: "http://localhost:3002" };
}

test("ERP SSO binds existing tenant+sub only, consumes once atomically, preserves roles/quota/audit and blocks local reset", async (t) => {
  const config = loadConfig({ ...process.env, NODE_ENV: "test", ERP_AUTH_ENABLED: "true", ERP_API_URL: "http://127.0.0.1:9/api", ERP_SSO_SECRET: secret, RATE_LIMIT_LOGIN_MAX: "1000" });
  const app = await buildApp(config);
  t.after(async () => { await app.close(); });
  const suffix = randomUUID().slice(0, 8), tenant = randomUUID(), erpId = randomUUID();
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME! } });
  const local = await prisma.user.create({ data: { username: `erp.local.${suffix}`, displayName: "Local email collision", email: `local-${suffix}@buray.test`, passwordHash: admin.passwordHash } });
  const linked = await prisma.user.create({ data: { username: `erp.linked.${suffix}`, displayName: "Before SSO", email: `linked-${suffix}@buray.test`, passwordHash: admin.passwordHash, erpUserId: erpId, erpTenantId: tenant, quotaBytes: 123456789n } });
  const deleted = await prisma.user.create({ data: { username: `erp.deleted.${suffix}`, displayName: "Deleted ERP", passwordHash: admin.passwordHash, erpUserId: randomUUID(), erpTenantId: tenant, deletedAt: new Date() } });
  const ids = [local.id, linked.id, deleted.id];
  t.after(async () => { await prisma.user.updateMany({ where: { id: { in: ids } }, data: { status: "DISABLED" } }); });
  const sso = (value: string) => app.inject({ method: "POST", url: "/api/auth/erp-sso", payload: { token: value } });
  const before = await prisma.user.findUniqueOrThrow({ where: { id: linked.id } });
  assert.equal((await sso(ticket(erpId, randomUUID(), linked.email!).token)).statusCode, 403, "Matching sub with wrong tenant never links");
  assert.equal((await sso(ticket(randomUUID(), tenant, local.email!).token)).statusCode, 403, "Matching email never links a local account");
  assert.equal((await sso(ticket(deleted.erpUserId!, tenant, "deleted@buray.test").token)).statusCode, 403);
  assert.equal(await prisma.erpSsoGrant.count({ where: { userId: { in: ids } } }), 0);
  assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: linked.id } }), before);
  await prisma.user.update({ where: { id: linked.id }, data: { status: "DISABLED" } });
  assert.equal((await sso(ticket(erpId, tenant, linked.email!).token)).statusCode, 403);
  await prisma.user.update({ where: { id: linked.id }, data: { status: "ACTIVE" } });
  const first = ticket(erpId, tenant, linked.email!), success = await sso(first.token);
  assert.equal(success.statusCode, 200, success.body); assert.equal(success.json<{ user: { erpManaged: boolean } }>().user.erpManaged, true);
  assert.equal(success.json<{ user: { email: string } }>().user.email, linked.email);
  assert.equal(success.json<{ user: { quotaBytes: string } }>().user.quotaBytes, "123456789");
  assert.ok(!success.body.includes(erpId) && !success.body.includes(tenant), "SSO response exposes no ERP identity keys");
  const headers = cookieHeaders(success);
  const stored = await prisma.user.findUniqueOrThrow({ where: { id: linked.id } });
  assert.equal(stored.role, "USER"); assert.equal(stored.quotaBytes, 123456789n); assert.equal(stored.passwordHash, admin.passwordHash);
  const me = await app.inject({ method: "GET", url: "/api/me", headers });
  assert.equal(me.statusCode, 200); assert.equal(me.json<{ erpManaged: boolean }>().erpManaged, true);
  assert.ok(!me.body.includes(erpId)); assert.ok(!me.body.includes(tenant));
  const count = await prisma.session.count({ where: { userId: linked.id } });
  const replayChanged = ticket(erpId, tenant, linked.email!, { jti: first.claims.jti, name: "Replay must not mutate" });
  const replay = await sso(replayChanged.token); assert.equal(replay.statusCode, 401, replay.body);
  assert.equal(replay.headers["set-cookie"], undefined);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: linked.id } })).displayName, stored.displayName);
  assert.equal(await prisma.session.count({ where: { userId: linked.id } }), count);
  assert.equal(await prisma.activityLog.count({ where: { userId: linked.id, action: "USER_LOGIN" } }), 1);
  const concurrent = ticket(erpId, tenant, linked.email!);
  const attempts = await Promise.all([sso(concurrent.token), sso(concurrent.token)]);
  assert.deepEqual(attempts.map((row) => row.statusCode).sort(), [200, 401], attempts.map((row) => row.body).join("\n"));
  const trigger = `erp_audit_failure_${suffix}`;
  const rollback = ticket(erpId, tenant, linked.email!, { name: "Rollback profile" });
  const sessionCount = await prisma.session.count({ where: { userId: linked.id } });
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${trigger}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."action" = 'USER_LOGIN' AND NEW."userId" = '${linked.id}' THEN RAISE EXCEPTION 'Synthetic ERP login audit failure'; END IF; RETURN NEW; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${trigger}" BEFORE INSERT ON "ActivityLog" FOR EACH ROW EXECUTE FUNCTION "${trigger}"()`);
  try {
    const failed = await sso(rollback.token); assert.equal(failed.statusCode, 500); assert.equal(failed.headers["set-cookie"], undefined);
    assert.equal(await prisma.erpSsoGrant.count({ where: { jti: rollback.claims.jti } }), 0);
    assert.equal(await prisma.session.count({ where: { userId: linked.id } }), sessionCount);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: linked.id } })).displayName, stored.displayName);
  } finally {
    await prisma.$executeRawUnsafe(`DROP TRIGGER "${trigger}" ON "ActivityLog"`);
    await prisma.$executeRawUnsafe(`DROP FUNCTION "${trigger}"()`);
  }
  assert.equal((await sso(rollback.token)).statusCode, 200, "Failed transaction did not consume ticket");
  const change = await app.inject({ method: "POST", url: "/api/auth/password", headers, payload: { currentPassword: process.env.SYSTEM_ADMIN_TEST_PASSWORD!, newPassword: "NewFixturePass!2026" } });
  assert.equal(change.statusCode, 422); assert.equal(change.json<{ error: { code: string } }>().error.code, "ERP_PASSWORD_MANAGED");
  const resetToken = randomUUID() + randomUUID();
  await prisma.user.update({ where: { id: linked.id }, data: { passwordResetPending: true } });
  await prisma.passwordResetToken.create({ data: { userId: linked.id, tokenHash: sha256(resetToken), expiresAt: new Date(Date.now() + 60000), createdById: admin.id } });
  assert.equal((await app.inject({ method: "POST", url: "/api/auth/password-reset/complete", payload: { token: resetToken, newPassword: "NewFixturePass!2026" } })).statusCode, 422);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: linked.id } })).passwordHash, before.passwordHash);
  assert.equal((await app.inject({ method: "GET", url: "/api/admin/users", headers })).statusCode, 403, "ERP SSO never grants administrative role");
});

test("ERP passwords fail closed on outages/disabled adapter; fresh/step-up sessions preserve CSRF and current principal", async (t) => {
  let mode: "success" | "denied" | "unavailable" | "mismatch" = "success", calls = 0;
  const suffix = randomUUID().slice(0, 8), tenant = randomUUID(), erpId = randomUUID(), email = `password-${suffix}@buray.test`;
  const provider = createServer(async (req, res) => {
    calls++;
    if (req.url === "/api/iam/logout") { res.writeHead(204).end(); return; }
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(body.tenantId, tenant); assert.equal(body.email, email);
    if (mode === "unavailable") { res.writeHead(503).end("outage"); return; }
    if (mode === "denied" || body.password !== process.env.SYSTEM_ADMIN_TEST_PASSWORD) { res.writeHead(401).end("denied"); return; }
    res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ requiresMfa: false, user: { id: mode === "mismatch" ? randomUUID() : erpId, tenantId: tenant, email } }));
  });
  provider.listen(0, "127.0.0.1"); await once(provider, "listening");
  t.after(async () => { provider.closeAllConnections(); await new Promise<void>((resolve) => provider.close(() => resolve())); });
  const address = provider.address(); assert.ok(address && typeof address === "object");
  const config = loadConfig({ ...process.env, NODE_ENV: "test", ERP_AUTH_ENABLED: "true", ERP_API_URL: `http://127.0.0.1:${address.port}/api`, ERP_SSO_SECRET: secret, RATE_LIMIT_LOGIN_MAX: "1000" });
  const app = await buildApp(config);
  app.get("/api/fixture/recent-auth", { preHandler: [(request) => requireRecentAuthentication(request, config)] }, () => ({ verified: true }));
  t.after(async () => { await app.close(); });
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME! } });
  const user = await prisma.user.create({ data: { username: `erp.password.${suffix}`, displayName: "ERP password", email, passwordHash: admin.passwordHash, erpUserId: erpId, erpTenantId: tenant } });
  const local = await prisma.user.create({ data: { username: `erp.fallback.${suffix}`, displayName: "Local intact", passwordHash: admin.passwordHash } });
  t.after(async () => { await prisma.user.updateMany({ where: { id: { in: [user.id, local.id] } }, data: { status: "DISABLED" } }); });
  const login = (username = user.username, password = process.env.SYSTEM_ADMIN_TEST_PASSWORD!) => app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password } });
  mode = "unavailable"; const outage = await login(); assert.equal(outage.statusCode, 503, outage.body);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).failedLoginCount, 0);
  assert.equal(await prisma.session.count({ where: { userId: user.id } }), 0);
  mode = "denied"; assert.equal((await login()).statusCode, 401, "Local matching hash cannot bypass ERP denial");
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).failedLoginCount, 1);
  mode = "mismatch"; assert.equal((await login()).statusCode, 401);
  mode = "success"; const success = await login(); assert.equal(success.statusCode, 200, success.body);
  assert.equal(success.json<{ user: { erpManaged: boolean } }>().user.erpManaged, true);
  assert.equal(success.json<{ user: { email: string } }>().user.email, email);
  assert.equal(success.json<{ user: { quotaBytes: string } }>().user.quotaBytes, user.quotaBytes.toString());
  assert.ok(!success.body.includes(erpId) && !success.body.includes(tenant), "Password response exposes no ERP identity keys");
  const headers = cookieHeaders(success);
  assert.equal((await app.inject({ method: "GET", url: "/api/fixture/recent-auth", headers })).statusCode, 200);
  const session = await prisma.session.findFirstOrThrow({ where: { userId: user.id, revokedAt: null } });
  await prisma.session.update({ where: { id: session.id }, data: { reauthenticatedAt: new Date(Date.now() - 16 * 60000) } });
  assert.equal((await app.inject({ method: "GET", url: "/api/fixture/recent-auth", headers })).statusCode, 403);
  assert.equal((await app.inject({ method: "POST", url: "/api/auth/step-up", headers: { ...headers, "x-csrf-token": "invalid" }, payload: { password: process.env.SYSTEM_ADMIN_TEST_PASSWORD } })).statusCode, 403);
  const step = await app.inject({ method: "POST", url: "/api/auth/step-up", headers, payload: { password: process.env.SYSTEM_ADMIN_TEST_PASSWORD } });
  assert.equal(step.statusCode, 200, step.body);
  assert.equal((await app.inject({ method: "GET", url: "/api/fixture/recent-auth", headers })).statusCode, 200);
  assert.equal(await prisma.activityLog.count({ where: { userId: user.id, action: "USER_REAUTHENTICATED" } }), 1);
  await prisma.user.update({ where: { id: user.id }, data: { passwordChangedAt: new Date(Date.now() + 1000) } });
  assert.equal((await app.inject({ method: "GET", url: "/api/fixture/recent-auth", headers })).statusCode, 403);
  const callsBefore = calls;
  const localSuccess = await login(local.username); assert.equal(localSuccess.statusCode, 200); assert.equal(calls, callsBefore);
  assert.equal(localSuccess.json<{ user: { erpManaged: boolean } }>().user.erpManaged, false);
  assert.equal(localSuccess.json<{ user: { email: string | null } }>().user.email, local.email);
  assert.equal(localSuccess.json<{ user: { quotaBytes: string } }>().user.quotaBytes, local.quotaBytes.toString());
  const disabled = await buildApp({ ...config, ERP_AUTH_ENABLED: false });
  try {
    const response = await disabled.inject({ method: "POST", url: "/api/auth/login", payload: { username: user.username, password: process.env.SYSTEM_ADMIN_TEST_PASSWORD } });
    assert.equal(response.statusCode, 503, response.body); assert.equal(calls, callsBefore);
    assert.equal((await disabled.inject({ method: "POST", url: "/api/auth/erp-sso", payload: { token: ticket(erpId, tenant, email).token } })).statusCode, 503);
  } finally { await disabled.close(); }
});
