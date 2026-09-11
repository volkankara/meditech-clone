import assert from "node:assert/strict";
import test from "node:test";
import { devLoginHint, loadConfig } from "../../server/config.js";

const baseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: "development",
  DATABASE_URL: "postgresql://filehub:filehub-local@127.0.0.1:5432/filehub",
  NEXTCLOUD_URL: "http://127.0.0.1:8080",
  NEXTCLOUD_SERVICE_USER: "fileportal-service",
  NEXTCLOUD_SERVICE_PASSWORD: "local-password",
  NEXTCLOUD_ADMIN_USER: "",
  NEXTCLOUD_ADMIN_PASSWORD: "",
  PUBLIC_APP_URL: "http://localhost:3002",
  ARCHIVE_ENABLED: "true",
  TRUST_PROXY: "false",
};

test("boş opsiyonel Nextcloud yönetici bilgilerini tanımsız kabul eder", () => {
  const config = loadConfig(baseEnv);
  assert.equal(config.NEXTCLOUD_ADMIN_USER, undefined);
  assert.equal(config.NEXTCLOUD_ADMIN_PASSWORD, undefined);
  assert.equal(config.NEXTCLOUD_SERVICE_GROUP, "filehub-service");
});

test("geliştirme modunda giriş ipucu yalnız iki değer de tanımlıysa döner", () => {
  assert.equal(devLoginHint(loadConfig(baseEnv)), null);
  assert.equal(devLoginHint(loadConfig({ ...baseEnv, DEV_LOGIN_HINT_USERNAME: "admin" })), null);
  assert.deepEqual(
    devLoginHint(loadConfig({ ...baseEnv, DEV_LOGIN_HINT_USERNAME: "admin", DEV_LOGIN_HINT_PASSWORD: "LocalAdmin!2026Start" })),
    { username: "admin", password: "LocalAdmin!2026Start" },
  );
});

test("üretimde giriş ipucu tanımlı olsa bile yok sayılır", () => {
  const config = loadConfig({ ...baseEnv, NODE_ENV: "production", DEV_LOGIN_HINT_USERNAME: "admin", DEV_LOGIN_HINT_PASSWORD: "LocalAdmin!2026Start" });
  assert.equal(config.DEV_LOGIN_HINT_USERNAME, undefined);
  assert.equal(config.DEV_LOGIN_HINT_PASSWORD, undefined);
  assert.equal(devLoginHint(config), null);
});
