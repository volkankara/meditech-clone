import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { portalStartupOptions } from "../../scripts/start-portal.mjs";

test("production portal startup uses built artifacts and validates its network boundary", () => {
  assert.deepEqual(portalStartupOptions([], {}), { host: "127.0.0.1", port: 3000, outDir: path.resolve("dist") });
  assert.equal(portalStartupOptions(["--hostname", "127.0.0.1", "--port", "4200"], { PORT: "1234" }).port, 4200);
  assert.equal(portalStartupOptions([], { HOST: "::1", PORT: "4201" }).host, "::1");
  for (const args of [["--port", "0"], ["--port", "65536"], ["--port", "3.2"], ["--port"], ["--unknown", "value"], ["--hostname", "bad/name"]]) assert.throws(() => portalStartupOptions(args, {}));
});
