import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { prisma } from "../../server/lib/prisma.js";

// Gerçek PostgreSQL ve Nextcloud test çifti gerektirir. Departman kurulumu ön kontrolü: kalan kullanıcı kotası
// istenen kurulumun yalnız bir kısmına yetiyorsa hiçbir alan açılmadan tek bir 422 dönmeli; sığan kurulum ve
// idempotent tekrar başarılı olmalı. Kurulumu yalnız sistem yöneticisi yapabildiğinden test, kotası bilinen
// geçici bir yönetici hesabı açar ve sonunda devre dışı bırakır.

type Session = { cookie: string; csrfToken: string };
type InjectResponse = { statusCode: number; body: string; json<T>(): T };
type ErrorBody = { error: { code: string; message: string; details?: Record<string, unknown> } };
type SetupBody = { departments: Array<{ department: string; created: boolean }>; intake: { id: string; created: boolean }; rules: number };

const gib = 1024 ** 3;

function cookieFrom(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  assert.ok(header, "Oturum cookie'si dönmeli.");
  return header.split(";", 1)[0];
}

function headersFor(session: Session) {
  return { cookie: session.cookie, "x-csrf-token": session.csrfToken, origin: "http://localhost:3002", host: "localhost:3002" };
}

test("departman kurulumu: kota yalnız bir kısmına yetiyorsa hiçbir alan açılmaz", async (t) => {
  const adminPassword = process.env.SYSTEM_ADMIN_TEST_PASSWORD;
  assert.ok(adminPassword, "SYSTEM_ADMIN_TEST_PASSWORD gerekli.");
  const adminUsername = process.env.SYSTEM_ADMIN_TEST_USERNAME || "admin";
  const app = await buildApp(loadConfig({ ...process.env, NODE_ENV: "test" }));
  let userId: string | null = null;
  t.after(async () => {
    try {
      // Geçici yönetici, diğer testlerin yönetici sayımına ve denetim üyeliği aramalarına karışmasın.
      if (userId) await prisma.user.update({ where: { id: userId }, data: { role: "USER", status: "DISABLED" } });
    } finally {
      await app.close();
      await prisma.$disconnect();
    }
  });

  const login = async (username: string, password: string, address: string): Promise<Session> => {
    const response = await app.inject({ method: "POST", url: "/api/auth/login", remoteAddress: address, payload: { username, password, remember: false } });
    assert.equal(response.statusCode, 200, response.body);
    return { cookie: cookieFrom(response.headers["set-cookie"]), csrfToken: response.json<{ csrfToken: string }>().csrfToken };
  };
  const admin = await login(adminUsername, adminPassword, "10.70.0.1");

  const suffix = randomUUID().slice(0, 8);
  const username = `qa.departman.${suffix}`;
  const password = "DepartmanKurulumu!2026Guclu";
  const created = await app.inject({
    method: "POST",
    url: "/api/admin/users",
    headers: headersFor(admin),
    payload: { username, displayName: "QA Departman Kurulumu", email: `${username}@buray.test`, password, role: "SYSTEM_ADMIN", quotaBytes: String(12 * gib) },
  });
  assert.equal(created.statusCode, 201, created.body);
  userId = created.json<{ id: string }>().id;
  await prisma.user.update({ where: { id: userId }, data: { mustChangePassword: false } });
  const session = await login(username, password, "10.70.0.2");

  const hukuk = `QA Hukuk ${suffix}`;
  const finans = `QA Finans ${suffix}`;
  const kalite = `QA Kalite ${suffix}`;
  const setup = (names: string[], quotaGb: number): Promise<InjectResponse> =>
    app.inject({ method: "POST", url: "/api/dms/departments", headers: headersFor(session), payload: { names, quotaBytes: String(quotaGb * gib) } });
  const ownedSpaces = () => prisma.sharedSpace.count({ where: { ownerId: userId!, deletedAt: null } });
  const expectRejected = (response: InjectResponse, code: string) => {
    assert.equal(response.statusCode, 422, response.body);
    const { error } = response.json<ErrorBody>();
    assert.equal(error.code, code);
    assert.match(error.message, /Hiçbir alan oluşturulmadı/);
    return error;
  };

  // 3 departman + kabul alanı = 4 alan × 5 GiB = 20 GiB > 12 GiB kullanıcı kotası. Eskiden iki departman açılıp üçüncüde durulurdu.
  const quotaError = expectRejected(await setup([hukuk, finans, kalite], 5), "QUOTA_EXCEEDED");
  assert.match(quotaError.message, /4 alan × 5 GB = 20 GB kota gerekiyor; kullanıcı kotanızın kalan kısmı 12 GB/);
  assert.equal(quotaError.details?.quotaNeededBytes, String(20 * gib));
  assert.equal(await ownedSpaces(), 0, "Kota yetersizken hiçbir alan açılmamalı.");

  // Sığan kurulum: 3 alan × 3 GiB = 9 GiB.
  const first = await setup([hukuk, finans], 3);
  assert.equal(first.statusCode, 201, first.body);
  const firstBody = first.json<SetupBody>();
  assert.deepEqual(firstBody.departments.map((item) => [item.department, item.created]), [[hukuk, true], [finans, true]]);
  assert.equal(firstBody.intake.created, true);
  assert.equal(await ownedSpaces(), 3);

  // Yeni alan gerektirmeyen tekrar idempotent biçimde geçer.
  const repeat = await setup([hukuk, finans], 3);
  assert.equal(repeat.statusCode, 201, repeat.body);
  const repeatBody = repeat.json<SetupBody>();
  assert.ok(repeatBody.departments.every((item) => !item.created), "Mevcut departmanlar yeniden açılmamalı.");
  assert.equal(repeatBody.intake.created, false);
  assert.equal(repeatBody.intake.id, firstBody.intake.id);
  assert.equal(await ownedSpaces(), 3);

  // Yalnız eksik departman sayılır. Kalan kota 12 − 9 = 3 GiB: 5 GiB'lık tek alan sığmaz, 3 GiB'lık alan sığar.
  const partialQuota = expectRejected(await setup([hukuk, finans, kalite], 5), "QUOTA_EXCEEDED");
  assert.match(partialQuota.message, /1 alan × 5 GB = 5 GB kota gerekiyor; kullanıcı kotanızın kalan kısmı 3 GB/);
  assert.equal(await ownedSpaces(), 3);
  const completed = await setup([hukuk, finans, kalite], 3);
  assert.equal(completed.statusCode, 201, completed.body);
  assert.deepEqual(completed.json<SetupBody>().departments.map((item) => [item.department, item.created]), [[hukuk, false], [finans, false], [kalite, true]]);
  assert.equal(await ownedSpaces(), 4);
});
