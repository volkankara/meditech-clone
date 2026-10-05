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
test("DMS upload admission settings are bounded independently of core upload concurrency", () => {
  const config = loadConfig(baseEnv);
  assert.equal(config.DMS_MAX_CONCURRENT_UPLOADS, 2);
  assert.equal(config.DMS_MAX_PENDING_UPLOADS, 32);
  assert.equal(config.DMS_UPLOAD_QUEUE_TIMEOUT_MS, 5000);
  assert.equal(config.DMS_UPLOAD_RECEIVE_TIMEOUT_MS, 120000);
  for (const [key, value] of [["DMS_MAX_CONCURRENT_UPLOADS", "5"], ["DMS_MAX_PENDING_UPLOADS", "65"], ["DMS_UPLOAD_QUEUE_TIMEOUT_MS", "99"], ["DMS_UPLOAD_RECEIVE_TIMEOUT_MS", "999"]]) {
    assert.throws(() => loadConfig({ ...baseEnv, [key]: value }), new RegExp(key));
  }
  assert.equal(loadConfig({ ...baseEnv, DMS_MAX_PENDING_UPLOADS: "0" }).DMS_MAX_PENDING_UPLOADS, 0);
  assert.throws(() => loadConfig({ ...baseEnv, NODE_ENV: "production", DMS_MAX_DOCUMENT_BYTES: String(21 * 1024 ** 2) }), /resumable upload/);
  assert.equal(loadConfig({ ...baseEnv, NODE_ENV: "production" }).DMS_MAX_DOCUMENT_BYTES, 20 * 1024 ** 2);
});
test("API shutdown deadline defaults to 25 seconds and accepts only bounded values", () => {
  assert.equal(loadConfig(baseEnv).SHUTDOWN_TIMEOUT_MS, 25_000);
  assert.equal(loadConfig({ ...baseEnv, SHUTDOWN_TIMEOUT_MS: "1000" }).SHUTDOWN_TIMEOUT_MS, 1000);
  for (const value of ["999", "120001", "-1", "invalid"]) assert.throws(() => loadConfig({ ...baseEnv, SHUTDOWN_TIMEOUT_MS: value }), /SHUTDOWN_TIMEOUT_MS/);
});

test("archive service capacity is never guessed and accepts only explicit safe byte limits", () => {
  assert.equal(loadConfig(baseEnv).ARCHIVE_SERVICE_CAPACITY_BYTES, undefined);
  assert.equal(loadConfig({ ...baseEnv, ARCHIVE_SERVICE_CAPACITY_BYTES: "" }).ARCHIVE_SERVICE_CAPACITY_BYTES, undefined);
  assert.equal(loadConfig({ ...baseEnv, ARCHIVE_SERVICE_CAPACITY_BYTES: "104857600" }).ARCHIVE_SERVICE_CAPACITY_BYTES, 104857600);
  for (const value of ["0", "-1", "3.5", "invalid", "9007199254740992"]) assert.throws(() => loadConfig({ ...baseEnv, ARCHIVE_SERVICE_CAPACITY_BYTES: value }), /ARCHIVE_SERVICE_CAPACITY_BYTES/);
});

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
    { username: "admin", password: "LocalAdmin!2026Start", users: [] },
  );
});

test("departman test kullanıcıları listesi JSON'dan çözülür; bozuk veya eksik değer boş listedir", () => {
  const base = { ...baseEnv, DEV_LOGIN_HINT_USERNAME: "admin", DEV_LOGIN_HINT_PASSWORD: "LocalAdmin!2026Start" };
  const users = JSON.stringify([{ username: "hukuk.mudur", password: "Parola!2026Test" }, { username: "eksik" }, "metin"]);
  assert.deepEqual(devLoginHint(loadConfig({ ...base, DEV_LOGIN_HINT_USERS: users }))?.users, [{ username: "hukuk.mudur", password: "Parola!2026Test" }]);
  assert.deepEqual(devLoginHint(loadConfig({ ...base, DEV_LOGIN_HINT_USERS: "{bozuk" }))?.users, []);
  assert.equal(loadConfig({ ...base, NODE_ENV: "production", DEV_LOGIN_HINT_USERS: users }).DEV_LOGIN_HINT_USERS, undefined);
});

test("üretimde giriş ipucu tanımlı olsa bile yok sayılır", () => {
  const config = loadConfig({ ...baseEnv, NODE_ENV: "production", DEV_LOGIN_HINT_USERNAME: "admin", DEV_LOGIN_HINT_PASSWORD: "LocalAdmin!2026Start" });
  assert.equal(config.DEV_LOGIN_HINT_USERNAME, undefined);
  assert.equal(config.DEV_LOGIN_HINT_PASSWORD, undefined);
  assert.equal(devLoginHint(config), null);
});

test("production ortamı yalnız gerçek ClamAV veya fail-closed disabled moduna izin verir", () => {
  assert.throws(() => loadConfig({ ...baseEnv, NODE_ENV: "production", DMS_MALWARE_SCANNER_MODE: "development" }), /production ortamında development olamaz/);
  assert.equal(loadConfig({ ...baseEnv, NODE_ENV: "production", DMS_MALWARE_SCANNER_MODE: "clamav" }).DMS_MALWARE_SCANNER_MODE, "clamav");
  assert.equal(loadConfig({ ...baseEnv, NODE_ENV: "production", DMS_SERVER_PROCESSING_ENABLED: "false" }).DMS_SERVER_PROCESSING_ENABLED, true);
  assert.equal(loadConfig({ ...baseEnv, NODE_ENV: "development", DMS_SERVER_PROCESSING_ENABLED: "false" }).DMS_SERVER_PROCESSING_ENABLED, false);
});

test("optional ClamAV Unix socket requires a portable absolute non-NUL byte-bounded path", () => {
  assert.equal(loadConfig(baseEnv).DMS_CLAMAV_SOCKET, undefined);
  assert.equal(loadConfig({ ...baseEnv, DMS_CLAMAV_SOCKET: "" }).DMS_CLAMAV_SOCKET, undefined);
  assert.equal(loadConfig({ ...baseEnv, NODE_ENV: "production", DMS_MALWARE_SCANNER_MODE: "clamav", DMS_CLAMAV_SOCKET: "/var/run/clamav/clamd.ctl" }).DMS_CLAMAV_SOCKET, "/var/run/clamav/clamd.ctl");
  assert.equal(loadConfig({ ...baseEnv, DMS_CLAMAV_SOCKET: `/${"a".repeat(102)}` }).DMS_CLAMAV_SOCKET?.length, 103);
  for (const path of ["relative.sock", " ", "\0/tmp/clam.sock", "/tmp/clam\0.sock", `/${"a".repeat(103)}`, `/${"ğ".repeat(52)}`, "\\var\\clam.sock"]) {
    assert.throws(() => loadConfig({ ...baseEnv, DMS_CLAMAV_SOCKET: path }), /DMS_CLAMAV_SOCKET/);
  }
  assert.throws(() => loadConfig({ ...baseEnv, NODE_ENV: "production", DMS_MALWARE_SCANNER_MODE: "development", DMS_CLAMAV_SOCKET: "/var/run/clamav/clamd.ctl" }), /production ortamında development olamaz/);
});
