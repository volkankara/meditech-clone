import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { prisma } from "../../server/lib/prisma.js";

// Gerçek PostgreSQL ve Nextcloud gerektirir. Departman kurulumu ön kontrolü: alan limiti veya kullanıcı kotası
// istenen kurulumun yalnız bir kısmına yetiyorsa hiçbir alan açılmadan tek bir 422 dönmeli; sığan kurulum ve
// idempotent tekrar başarılı olmalı. Paylaşılan alan limiti ayarı test sonunda eski değerine döndürülür.

type Session = { cookie: string; csrfToken: string };
type SystemSettings = Record<string, string | number | boolean>;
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

test("departman kurulumu: limit veya kota yalnız bir kısmına yetiyorsa hiçbir alan açılmaz", async (t) => {
  const adminPassword = process.env.SYSTEM_ADMIN_TEST_PASSWORD;
  assert.ok(adminPassword, "SYSTEM_ADMIN_TEST_PASSWORD gerekli.");
  const app = await buildApp(loadConfig({ ...process.env, NODE_ENV: "test" }));
  let adminSession: Session | null = null;
  let previousSettings: SystemSettings | null = null;
  t.after(async () => {
    try {
      if (adminSession && previousSettings) {
        await app.inject({ method: "PATCH", url: "/api/admin/settings", headers: headersFor(adminSession), payload: previousSettings });
      }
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
  const admin = await login("admin", adminPassword, "10.70.0.1");
  adminSession = admin;
  const settingsResponse = await app.inject({ method: "GET", url: "/api/admin/settings", headers: { cookie: admin.cookie } });
  assert.equal(settingsResponse.statusCode, 200, settingsResponse.body);
  const settings = settingsResponse.json<SystemSettings>();
  previousSettings = settings;
  const setSpaceLimit = async (maxSharedSpacesPerUser: number) => {
    const response = await app.inject({ method: "PATCH", url: "/api/admin/settings", headers: headersFor(admin), payload: { ...settings, maxSharedSpacesPerUser } });
    assert.equal(response.statusCode, 200, response.body);
  };

  const suffix = randomUUID().slice(0, 8);
  const username = `qa.departman.${suffix}`;
  const temporaryPassword = "GeciciParola!2026Start";
  const created = await app.inject({
    method: "POST",
    url: "/api/admin/users",
    headers: headersFor(admin),
    payload: { username, displayName: "QA Departman Kurulumu", email: `${username}@buray.test`, password: temporaryPassword, role: "USER", quotaBytes: String(12 * gib) },
  });
  assert.equal(created.statusCode, 201, created.body);
  const userId = created.json<{ id: string }>().id;
  const session = await login(username, temporaryPassword, "10.70.0.2");
  const changed = await app.inject({ method: "POST", url: "/api/auth/password", headers: headersFor(session), payload: { currentPassword: temporaryPassword, newPassword: "DepartmanKurulumu!2026Guclu" } });
  assert.equal(changed.statusCode, 200, changed.body);

  const setup = (names: string[], quotaGb: number): Promise<InjectResponse> =>
    app.inject({ method: "POST", url: "/api/dms/departments", headers: headersFor(session), payload: { names, quotaBytes: String(quotaGb * gib) } });
  const ownedSpaces = () => prisma.sharedSpace.count({ where: { ownerId: userId, deletedAt: null } });
  const expectRejected = (response: InjectResponse, code: string) => {
    assert.equal(response.statusCode, 422, response.body);
    const { error } = response.json<ErrorBody>();
    assert.equal(error.code, code);
    assert.match(error.message, /Hiçbir alan oluşturulmadı/);
    return error;
  };

  // Limit 3, kullanıcıda 0 alan: 3 departman + kabul alanı = 4 alan gerekir. Eskiden 3 departman açılıp kabul alanında durulurdu.
  await setSpaceLimit(3);
  const limitError = expectRejected(await setup(["Hukuk", "Finans", "Kalite"], 2), "SPACE_LIMIT_REACHED");
  assert.match(limitError.message, /4 yeni alan gerekiyor; 0 alanınız var ve limit 3 olduğundan en fazla 3 yeni alan/);
  assert.deepEqual(limitError.details, { spacesNeeded: 4, spacesAvailable: 3, spaceCount: 0, maxSpaces: 3 });
  assert.equal(await ownedSpaces(), 0, "Limit yetersizken hiçbir alan açılmamalı.");

  // Limit yeterli, kota değil: 4 alan × 5 GiB = 20 GiB > 12 GiB kullanıcı kotası.
  await setSpaceLimit(10);
  const quotaError = expectRejected(await setup(["Hukuk", "Finans", "Kalite"], 5), "QUOTA_EXCEEDED");
  assert.match(quotaError.message, /4 alan × 5 GB = 20 GB kota gerekiyor; kullanıcı kotanızın kalan kısmı 12 GB/);
  assert.equal(quotaError.details?.quotaNeededBytes, String(20 * gib));
  assert.equal(await ownedSpaces(), 0, "Kota yetersizken hiçbir alan açılmamalı.");

  // Sığan kurulum: 3 alan × 3 GiB = 9 GiB.
  const first = await setup(["Hukuk", "Finans"], 3);
  assert.equal(first.statusCode, 201, first.body);
  const firstBody = first.json<SetupBody>();
  assert.deepEqual(firstBody.departments.map((item) => [item.department, item.created]), [["Hukuk", true], ["Finans", true]]);
  assert.equal(firstBody.intake.created, true);
  assert.equal(await ownedSpaces(), 3);

  // Limit tamamen dolu olsa da yeni alan gerektirmeyen tekrar idempotent biçimde geçer.
  await setSpaceLimit(3);
  const repeat = await setup(["Hukuk", "Finans"], 3);
  assert.equal(repeat.statusCode, 201, repeat.body);
  const repeatBody = repeat.json<SetupBody>();
  assert.ok(repeatBody.departments.every((item) => !item.created), "Mevcut departmanlar yeniden açılmamalı.");
  assert.equal(repeatBody.intake.created, false);
  assert.equal(repeatBody.intake.id, firstBody.intake.id);
  assert.equal(await ownedSpaces(), 3);

  // Yalnız eksik departman sayılır: tek yeni alan gerekir ama limitte boş hak yoktur.
  const partialLimit = expectRejected(await setup(["Hukuk", "Finans", "Kalite"], 3), "SPACE_LIMIT_REACHED");
  assert.match(partialLimit.message, /1 yeni alan gerekiyor; 3 alanınız var ve limit 3 olduğundan en fazla 0 yeni alan/);
  assert.equal(await ownedSpaces(), 3);

  // Kalan kota 12 − 9 = 3 GiB: 5 GiB'lık tek alan sığmaz, 3 GiB'lık alan sığar ve yalnız eksik departman açılır.
  await setSpaceLimit(10);
  const partialQuota = expectRejected(await setup(["Hukuk", "Finans", "Kalite"], 5), "QUOTA_EXCEEDED");
  assert.match(partialQuota.message, /1 alan × 5 GB = 5 GB kota gerekiyor; kullanıcı kotanızın kalan kısmı 3 GB/);
  assert.equal(await ownedSpaces(), 3);
  const completed = await setup(["Hukuk", "Finans", "Kalite"], 3);
  assert.equal(completed.statusCode, 201, completed.body);
  assert.deepEqual(completed.json<SetupBody>().departments.map((item) => [item.department, item.created]), [["Hukuk", false], ["Finans", false], ["Kalite", true]]);
  assert.equal(await ownedSpaces(), 4);
});
