import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { sha256 } from "../../server/lib/crypto.js";
import { prisma } from "../../server/lib/prisma.js";

function cookieFrom(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  assert.ok(header);
  return header.split(";", 1)[0];
}

test("sistem yöneticisi süreli tek-kullanımlık parola sıfırlama ve güvenli silme akışı", async (t) => {
  const adminPassword = process.env.SYSTEM_ADMIN_TEST_PASSWORD;
  assert.ok(adminPassword);
  const adminUsername = process.env.SYSTEM_ADMIN_TEST_USERNAME || "admin";
  const app = await buildApp(loadConfig({ ...process.env, NODE_ENV: "test" }));
  let fixtureId = "";
  t.after(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const adminLogin = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    remoteAddress: "10.60.0.1",
    payload: { username: adminUsername, password: adminPassword, remember: false },
  });
  assert.equal(adminLogin.statusCode, 200, adminLogin.body);
  const adminBody = adminLogin.json<{ csrfToken: string }>();
  const adminHeaders = {
    cookie: cookieFrom(adminLogin.headers["set-cookie"]),
    "x-csrf-token": adminBody.csrfToken,
    origin: "http://localhost:3002",
    host: "localhost:3002",
  };

  const suffix = randomUUID().slice(0, 8);
  const username = `qa.lifecycle.${suffix}`;
  const create = await app.inject({
    method: "POST",
    url: "/api/admin/users",
    headers: adminHeaders,
    payload: { username, displayName: "QA Lifecycle", email: `${username}@buray.test`, password: "QaLifecycle!2026Start", role: "USER" },
  });
  assert.equal(create.statusCode, 201, create.body);
  fixtureId = create.json<{ id: string }>().id;
  const duplicateUsername = await app.inject({
    method: "POST",
    url: "/api/admin/users",
    headers: adminHeaders,
    payload: { username: username.toUpperCase(), displayName: "Duplicate Username", email: `other.${suffix}@buray.test`, password: "QaDuplicate!2026Start", role: "USER" },
  });
  assert.equal(duplicateUsername.statusCode, 409, "Kullanıcı adı büyük/küçük harf varyasyonuyla yinelenememeli.");
  const duplicateEmail = await app.inject({
    method: "POST",
    url: "/api/admin/users",
    headers: adminHeaders,
    payload: { username: `qa.other.${suffix}`, displayName: "Duplicate Email", email: `${username}@buray.test`.toUpperCase(), password: "QaDuplicate!2026Start", role: "USER" },
  });
  assert.equal(duplicateEmail.statusCode, 409, "E-posta büyük/küçük harf varyasyonuyla yinelenememeli.");

  const adminDetail = await app.inject({ method: "GET", url: `/api/admin/users/${fixtureId}`, headers: { cookie: adminHeaders.cookie } });
  assert.equal(adminDetail.statusCode, 200, adminDetail.body);
  assert.equal(adminDetail.json<{ username: string; ownedSpaces: unknown[]; sessions: unknown[] }>().username, username);
  const quotaBytes = String(25 * 1024 ** 3);
  const quotaUpdate = await app.inject({ method: "PATCH", url: `/api/admin/users/${fixtureId}`, headers: adminHeaders, payload: { quotaBytes } });
  assert.equal(quotaUpdate.statusCode, 200, quotaUpdate.body);
  assert.equal(quotaUpdate.json<{ quotaBytes: string }>().quotaBytes, quotaBytes);

  const initialLogin = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    remoteAddress: "10.60.0.2",
    payload: { username: username.toUpperCase(), password: "QaLifecycle!2026Start", remember: false },
  });
  assert.equal(initialLogin.statusCode, 200);
  const initialCookie = cookieFrom(initialLogin.headers["set-cookie"]);

  const userCannotReadSystemSettings = await app.inject({ method: "GET", url: "/api/admin/settings", headers: { cookie: initialCookie } });
  assert.equal(userCannotReadSystemSettings.statusCode, 403);
  const userCannotReadAdminDetail = await app.inject({ method: "GET", url: `/api/admin/users/${fixtureId}`, headers: { cookie: initialCookie } });
  assert.equal(userCannotReadAdminDetail.statusCode, 403);
  const userCannotReadAdminAudit = await app.inject({ method: "GET", url: "/api/admin/activity?limit=20", headers: { cookie: initialCookie } });
  assert.equal(userCannotReadAdminAudit.statusCode, 403, "Normal kullanıcı merkezi yönetim denetim izini okuyamamalı.");

  const adminAudit = await app.inject({ method: "GET", url: "/api/admin/activity?limit=50", headers: { cookie: adminHeaders.cookie } });
  assert.equal(adminAudit.statusCode, 200, adminAudit.body);
  const adminAuditItems = adminAudit.json<{ items: Array<{ id: string; action: string }>; nextCursor: string | null }>().items;
  assert.ok(adminAuditItems.some((item) => item.action === "USER_CREATED"));
  const auditExport = await app.inject({ method: "GET", url: "/api/admin/activity/export?limit=100", headers: { cookie: adminHeaders.cookie } });
  assert.equal(auditExport.statusCode, 200, auditExport.body);
  assert.match(auditExport.headers["content-type"] ?? "", /text\/csv/);
  assert.match(auditExport.body, /USER_CREATED/);
  await assert.rejects(
    prisma.activityLog.update({ where: { id: adminAuditItems[0].id }, data: { outcome: "FAILED" } }),
    /append-only/i,
    "Denetim kaydı uygulama veritabanı bağlantısıyla güncellenememeli.",
  );

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const wrongLogin = await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: "10.60.0.20", payload: { username, password: "WrongPassword!2026", remember: false } });
    assert.equal(wrongLogin.statusCode, 401);
    assert.equal(wrongLogin.json<{ error: { code: string } }>().error.code, "INVALID_CREDENTIALS");
  }
  const lockedUser = await prisma.user.findUniqueOrThrow({ where: { id: fixtureId } });
  assert.equal(lockedUser.failedLoginCount, 5);
  assert.ok(lockedUser.lockedUntil && lockedUser.lockedUntil > new Date());
  const correctWhileLocked = await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: "10.60.0.20", payload: { username, password: "QaLifecycle!2026Start", remember: false } });
  assert.equal(correctWhileLocked.statusCode, 401);
  assert.equal(correctWhileLocked.json<{ error: { message: string } }>().error.message, "Kullanıcı adı veya parola hatalı.", "Kilit mesajı hesap varlığını ifşa etmemeli.");
  await prisma.user.update({ where: { id: fixtureId }, data: { failedLoginCount: 0, lockedUntil: null } });
  const emailLogin = await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: "10.60.0.21", payload: { username: `${username.toUpperCase()}@BURAY.TEST`, password: "QaLifecycle!2026Start", remember: false } });
  assert.equal(emailLogin.statusCode, 200, "E-posta adresi harf boyutundan bağımsız giriş yapabilmeli.");

  const disableUser = await app.inject({ method: "PATCH", url: `/api/admin/users/${fixtureId}`, headers: adminHeaders, payload: { status: "DISABLED" } });
  assert.equal(disableUser.statusCode, 200, disableUser.body);
  const disabledSession = await app.inject({ method: "GET", url: "/api/spaces", headers: { cookie: initialCookie } });
  assert.equal(disabledSession.statusCode, 401, "Pasif kullanıcı mevcut oturumuyla işlem yapamamalı.");
  const disabledLogin = await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: "10.60.0.22", payload: { username, password: "QaLifecycle!2026Start", remember: false } });
  assert.equal(disabledLogin.statusCode, 401);
  const enableUser = await app.inject({ method: "PATCH", url: `/api/admin/users/${fixtureId}`, headers: adminHeaders, payload: { status: "ACTIVE" } });
  assert.equal(enableUser.statusCode, 200, enableUser.body);

  const settingsResponse = await app.inject({ method: "GET", url: "/api/admin/settings", headers: { cookie: adminHeaders.cookie } });
  assert.equal(settingsResponse.statusCode, 200, settingsResponse.body);
  const settings = settingsResponse.json<Record<string, string | number | boolean>>();
  const invalidSettings = await app.inject({
    method: "PATCH",
    url: "/api/admin/settings",
    headers: adminHeaders,
    payload: { ...settings, storageWarningPercent: 95, storageCriticalPercent: 90 },
  });
  assert.equal(invalidSettings.statusCode, 400);
  assert.ok(invalidSettings.json<{ error: { fields: { storageCriticalPercent: string[] } } }>().error.fields.storageCriticalPercent.length > 0);

  const saveSettings = await app.inject({ method: "PATCH", url: "/api/admin/settings", headers: adminHeaders, payload: settings });
  assert.equal(saveSettings.statusCode, 200, saveSettings.body);

  const reset = await app.inject({ method: "POST", url: `/api/admin/users/${fixtureId}/password-reset`, headers: adminHeaders });
  assert.equal(reset.statusCode, 200, reset.body);
  const resetBody = reset.json<{ resetToken: string; expiresAt: string }>();
  assert.ok(resetBody.resetToken.length >= 32);
  assert.ok(new Date(resetBody.expiresAt).getTime() > Date.now());
  const storedReset = await prisma.passwordResetToken.findUniqueOrThrow({ where: { tokenHash: sha256(resetBody.resetToken) } });
  assert.notEqual(storedReset.tokenHash, resetBody.resetToken, "Ham sıfırlama kodu veritabanına yazılmamalı.");

  const revokedSession = await app.inject({ method: "GET", url: "/api/spaces", headers: { cookie: initialCookie } });
  assert.equal(revokedSession.statusCode, 401, "Sıfırlama eski oturumu anında iptal etmeli.");

  const oldPasswordLogin = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    remoteAddress: "10.60.0.3",
    payload: { username, password: "QaLifecycle!2026Start", remember: false },
  });
  assert.equal(oldPasswordLogin.statusCode, 401, "Sıfırlama beklerken eski parola ile yeni oturum açılamamalı.");

  const weakChange = await app.inject({
    method: "POST",
    url: "/api/auth/password-reset/complete",
    payload: { token: resetBody.resetToken, newPassword: "weakpassword" },
  });
  assert.equal(weakChange.statusCode, 400);
  assert.ok(weakChange.json<{ error: { fields: { newPassword: string[] } } }>().error.fields.newPassword.length > 0);

  const permanentPassword = "QaPermanent!2026Safe";
  const change = await app.inject({
    method: "POST",
    url: "/api/auth/password-reset/complete",
    remoteAddress: "10.60.0.4",
    payload: { token: resetBody.resetToken, newPassword: permanentPassword },
  });
  assert.equal(change.statusCode, 200, change.body);

  const reusedToken = await app.inject({
    method: "POST",
    url: "/api/auth/password-reset/complete",
    remoteAddress: "10.60.0.5",
    payload: { token: resetBody.resetToken, newPassword: "QaAnother!2026Safe" },
  });
  assert.equal(reusedToken.statusCode, 422, "Aynı sıfırlama kodu ikinci kez kullanılamamalı.");

  const permanentLogin = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    remoteAddress: "10.60.0.6",
    payload: { username, password: permanentPassword, remember: false },
  });
  assert.equal(permanentLogin.statusCode, 200, permanentLogin.body);
  const permanentLoginBody = permanentLogin.json<{ csrfToken: string }>();
  const permanentCookie = cookieFrom(permanentLogin.headers["set-cookie"]);
  const permanentHeaders = { cookie: permanentCookie, "x-csrf-token": permanentLoginBody.csrfToken, origin: "http://localhost:3002", host: "localhost:3002" };
  const allowedAfterChange = await app.inject({ method: "GET", url: "/api/spaces", headers: { cookie: permanentCookie } });
  assert.equal(allowedAfterChange.statusCode, 200);

  const rememberedLogin = await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: "10.60.0.23", payload: { username, password: permanentPassword, remember: true } });
  assert.equal(rememberedLogin.statusCode, 200, rememberedLogin.body);
  const rememberedCookie = cookieFrom(rememberedLogin.headers["set-cookie"]);
  const rememberedToken = rememberedCookie.split("=", 2)[1];
  const rememberedSession = await prisma.session.findUniqueOrThrow({ where: { tokenHash: sha256(rememberedToken) } });
  assert.ok(rememberedSession.expiresAt.getTime() - Date.now() >= 6.9 * 24 * 60 * 60_000, "Beni hatırla oturumu en az yedi gün geçerli olmalı.");
  const revokeOthers = await app.inject({ method: "POST", url: "/api/settings/sessions/revoke-others", headers: permanentHeaders });
  assert.equal(revokeOthers.statusCode, 200, revokeOthers.body);
  assert.ok(revokeOthers.json<{ revokedSessions: number }>().revokedSessions >= 1);
  const revokedRememberedSession = await app.inject({ method: "GET", url: "/api/spaces", headers: { cookie: rememberedCookie } });
  assert.equal(revokedRememberedSession.statusCode, 401);
  const currentSessionStillWorks = await app.inject({ method: "GET", url: "/api/spaces", headers: { cookie: permanentCookie } });
  assert.equal(currentSessionStillWorks.statusCode, 200);

  const changedPassword = "QaChanged!2026Safe";
  const changeOwnPassword = await app.inject({ method: "POST", url: "/api/auth/password", headers: permanentHeaders, payload: { currentPassword: permanentPassword, newPassword: changedPassword } });
  assert.equal(changeOwnPassword.statusCode, 200, changeOwnPassword.body);
  const reusedCurrentPassword = await app.inject({ method: "POST", url: "/api/auth/password", headers: permanentHeaders, payload: { currentPassword: changedPassword, newPassword: changedPassword } });
  assert.equal(reusedCurrentPassword.statusCode, 422);
  const oldPasswordAfterChange = await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: "10.60.0.24", payload: { username, password: permanentPassword, remember: false } });
  assert.equal(oldPasswordAfterChange.statusCode, 401);
  const newPasswordAfterChange = await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: "10.60.0.25", payload: { username, password: changedPassword, remember: false } });
  assert.equal(newPasswordAfterChange.statusCode, 200);

  const expiringReset = await app.inject({ method: "POST", url: `/api/admin/users/${fixtureId}/password-reset`, headers: adminHeaders });
  assert.equal(expiringReset.statusCode, 200, expiringReset.body);
  const expiringToken = expiringReset.json<{ resetToken: string }>().resetToken;
  await prisma.passwordResetToken.update({ where: { tokenHash: sha256(expiringToken) }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const expiredUse = await app.inject({
    method: "POST",
    url: "/api/auth/password-reset/complete",
    remoteAddress: "10.60.0.7",
    payload: { token: expiringToken, newPassword: "QaExpired!2026Safe" },
  });
  assert.equal(expiredUse.statusCode, 422, "Süresi dolan sıfırlama kodu reddedilmeli.");

  const safeDelete = await app.inject({ method: "DELETE", url: `/api/admin/users/${fixtureId}`, headers: adminHeaders });
  assert.equal(safeDelete.statusCode, 204, safeDelete.body);
  const deleted = await prisma.user.findUniqueOrThrow({ where: { id: fixtureId } });
  assert.equal(deleted.status, "DISABLED");
  assert.equal(deleted.email, null);
  assert.match(deleted.displayName, /\(Silindi\)$/);

  const deletedLogin = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    remoteAddress: "10.60.0.8",
    payload: { username, password: changedPassword, remember: false },
  });
  assert.equal(deletedLogin.statusCode, 401);
});
