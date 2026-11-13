import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";

test("prepared PM2 process definitions load environment directly and allow bounded graceful shutdown", () => {
  const { apps } = createRequire(import.meta.url)("../../deploy/ecosystem.config.cjs") as { apps: Array<{ name: string; script: string; args?: string; interpreter: string; node_args: string; kill_timeout: number }> };
  assert.equal(apps.length, 3);
  for (const app of apps) {
    assert.equal(app.interpreter, "none");
    assert.equal(app.script, process.execPath);
    assert.ok(app.args?.startsWith("--env-file=/etc/filehub/filehub.env "));
    assert.equal(app.node_args, undefined);
  }
  const portal = apps.find((app) => app.name === "dosya-merkezi-portal")!;
  assert.equal(portal.script, process.execPath);
  assert.equal(portal.args, "--env-file=/etc/filehub/filehub.env scripts/start-portal.mjs --hostname 127.0.0.1 --port 4200");
  assert.equal(portal.kill_timeout, 30_000);
  assert.equal(apps.find((app) => app.name === "dosya-merkezi-api")!.kill_timeout, 30_000);
  assert.equal(apps.find((app) => app.name === "dosya-merkezi-dms-worker")!.kill_timeout, 310_000);
});

test("prepared nginx template excludes queries from access logs and streams API responses without proxy disk copies", () => {
  const config = readFileSync(new URL("../../deploy/nginx.conf", import.meta.url), "utf8");
  const format = config.match(/log_format filehub_safe ([\s\S]*?);/)?.[1];
  assert.ok(format);
  assert.ok(format.includes("$uri"));
  assert.doesNotMatch(format, /\$request_uri|\$request\b|\$args|\$http_cookie|\$http_authorization/);
  assert.equal((config.match(/access_log .*filehub_safe;/g) ?? []).length, 2);
  assert.match(config, /proxy_request_buffering off;/);
  assert.match(config, /proxy_buffering off;/);
  assert.match(config, /proxy_max_temp_file_size 0;/);
  assert.match(config, /location = \/readyz/);
  assert.match(config, /proxy_pass http:\/\/127\.0\.0\.1:4200;/);
});
