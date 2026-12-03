import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
const require = createRequire(import.meta.url);
const { apps } = require("../../deploy/ecosystem.config.cjs");

test("PM2 launches three native Node entrypoints without its JS wrapper", () => {
  assert.equal(apps.length, 3);
  assert.equal(new Set(apps.map((app) => app.name)).size, 3);
  for (const app of apps) {
    assert.equal(app.script, process.execPath);
    assert.equal(app.interpreter, "none");
    assert.equal(app.cwd, "/opt/filehub/current");
    assert.ok(app.args.startsWith("--env-file=/etc/filehub/filehub.env "));
    assert.equal(app.node_args, undefined);
    assert.equal(app.instances, 1);
    assert.equal(app.exec_mode, "fork");
  }
  assert.match(apps[0].args, /scripts\/start-portal\.mjs --hostname 127\.0\.0\.1 --port 4200$/);
  assert.match(apps[1].args, /--import tsx server\/index\.ts$/);
  assert.match(apps[2].args, /--import tsx server\/scripts\/document-worker\.ts$/);
  assert.ok(apps[2].kill_timeout > 300_000);
});
