import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

test("prepared PM2 process definitions load environment directly and allow bounded graceful shutdown", () => {
  const { apps } = createRequire(import.meta.url)("../../deploy/ecosystem.config.cjs") as { apps: Array<{ name: string; interpreter: string; node_args: string; kill_timeout: number }> };
  assert.equal(apps.length, 2);
  for (const app of apps) {
    assert.equal(app.interpreter, "node");
    assert.equal(app.node_args, "--env-file=/etc/filehub/filehub.env --import tsx");
  }
  assert.equal(apps.find((app) => app.name === "dosya-merkezi-api")!.kill_timeout, 30_000);
  assert.equal(apps.find((app) => app.name === "dosya-merkezi-dms-worker")!.kill_timeout, 310_000);
});
