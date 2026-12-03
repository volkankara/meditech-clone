import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { hashPassword, randomToken } from "../../server/lib/crypto.js";
import { prisma } from "../../server/lib/prisma.js";

test("both exempt account fixtures can log in, consume ERP SSO once and reauthenticate while the database rejects their ActivityLog inserts", async (t) => {
  // This test runs only on the reset local acceptance DB. Never rewrite an existing identity.
  const names = ["fyodor.dostoyevski", "bugra.korucu"], secret = randomToken(48), password = `Fixture!${randomToken()}`;
  assert.equal(await prisma.user.count({ where: { username: { in: names } } }), 0, "Use a fresh local fixture DB; existing named accounts must not be modified");
  const actors = await Promise.all(names.map((username) => hashPassword(password).then((passwordHash) => prisma.user.create({ data: {
    username, displayName: "Exempt auth fixture", role: "SYSTEM_ADMIN", quotaBytes: 1234567n,
    email: `${randomUUID()}@fixture.test`, passwordHash, erpUserId: randomUUID(), erpTenantId: randomUUID(),
  } }))));
  const provider = createServer(async (request, response) => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString()) as { email: string; tenantId: string; password: string };
    const actor = actors.find((item) => item.email === body.email && item.erpTenantId === body.tenantId);
    if (!actor || body.password !== password) { response.writeHead(401).end(); return; }
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ requiresMfa: false, user: { id: actor.erpUserId, tenantId: actor.erpTenantId, email: actor.email } }));
  });
  provider.listen(0, "127.0.0.1"); await once(provider, "listening");
  t.after(async () => { provider.closeAllConnections(); await new Promise<void>((resolve) => provider.close(() => resolve())); });
  const address = provider.address(); assert.ok(address && typeof address === "object");
  const config = loadConfig({ ...process.env, NODE_ENV: "test", ERP_AUTH_ENABLED: "true", ERP_API_URL: `http://127.0.0.1:${address.port}/api`, ERP_SSO_SECRET: secret, RATE_LIMIT_LOGIN_MAX: "1000" });
  const app = await buildApp(config); t.after(() => app.close());
  const trigger = `exempt_auth_${randomUUID().replaceAll("-", "")}`;
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${trigger}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."userId" IN ('${actors[0].id}'::uuid, '${actors[1].id}'::uuid) THEN RAISE EXCEPTION 'Synthetic existing account audit exclusion'; END IF; RETURN NEW; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${trigger}" BEFORE INSERT ON "ActivityLog" FOR EACH ROW EXECUTE FUNCTION "${trigger}"()`);
  t.after(async () => { await prisma.$executeRawUnsafe(`DROP TRIGGER "${trigger}" ON "ActivityLog"`); await prisma.$executeRawUnsafe(`DROP FUNCTION "${trigger}"()`); });
  for (const actor of actors) {
    await assert.rejects(prisma.activityLog.create({ data: { userId: actor.id, action: "FORBIDDEN_FIXTURE", objectType: "user" } }), "The fixture actually rejects direct SQL actor logs");
    const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: actor.username, password } });
    assert.equal(login.statusCode, 200, login.body);
    const headers = { cookie: String(login.headers["set-cookie"]).split(";")[0], "x-csrf-token": login.json<{ csrfToken: string }>().csrfToken, origin: "http://localhost:3002", host: "localhost:3002" };
    assert.equal((await app.inject({ method: "POST", url: "/api/auth/step-up", headers, payload: { password } })).statusCode, 200);
    const now = Math.floor(Date.now() / 1000), jti = randomUUID();
    const claims = { sub: actor.erpUserId, tenantId: actor.erpTenantId, email: actor.email, name: "Exempt auth fixture", jti, iss: "buray-erp", aud: "buray-filehub", iat: now, exp: now + 90 };
    const prefix = [{ alg: "HS256", typ: "JWT" }, claims].map((value) => Buffer.from(JSON.stringify(value)).toString("base64url")).join(".");
    const token = `${prefix}.${createHmac("sha256", secret).update(prefix).digest("base64url")}`;
    const sso = await app.inject({ method: "POST", url: "/api/auth/erp-sso", payload: { token } });
    assert.equal(sso.statusCode, 200, sso.body);
    assert.equal((await app.inject({ method: "POST", url: "/api/auth/erp-sso", payload: { token } })).statusCode, 401);
    assert.equal(await prisma.erpSsoGrant.count({ where: { userId: actor.id, jti } }), 1);
    const current = await prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
    for (const field of ["role", "status", "quotaBytes", "passwordHash", "erpUserId", "erpTenantId", "deletedAt", "username"] as const) assert.equal(current[field], actor[field]);
    assert.equal(await prisma.activityLog.count({ where: { userId: actor.id } }), 0);
  }
  await prisma.session.updateMany({ where: { userId: { in: actors.map((actor) => actor.id) } }, data: { revokedAt: new Date() } });
});
