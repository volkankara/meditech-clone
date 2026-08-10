import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../../server/config.js";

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
