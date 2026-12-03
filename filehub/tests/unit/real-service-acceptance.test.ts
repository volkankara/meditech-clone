import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../server/scripts/accept-real-services.ts", import.meta.url));
const run = (args: string[]) => spawnSync(process.execPath, ["--import", "tsx", script, ...args], {
  env: { PATH: process.env.PATH, NODE_ENV: "test" }, encoding: "utf8", timeout: 10_000,
});

test("real-service acceptance requires an explicit fixture authorization before reading host credentials", () => {
  const result = run([]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  const evidence = JSON.parse(result.stderr);
  assert.equal(evidence.phase, "AUTHORIZATION");
  assert.equal(evidence.fixture, null);
  assert.match(evidence.primary.detail, /authorization flag required/);
  assert.deepEqual(evidence.partialResults, {});
});

test("real-service acceptance refuses broad cleanup paths and unknown or duplicate flags before provider access", () => {
  for (const args of [
    ["--cleanup-fixture=/"], ["--cleanup-fixture=FileHub-Acceptance-*"],
    ["--cleanup-fixture=FileHub-Acceptance-"], ["--delete-all"],
    ["--repository=/one", "--repository=/two"],
  ]) {
    const result = run(["--allow-service-fixtures", ...args]);
    assert.equal(result.status, 1);
    const evidence = JSON.parse(result.stderr);
    assert.equal(evidence.phase, "AUTHORIZATION");
    assert.equal(evidence.fixture, null);
    assert.deepEqual(evidence.partialResults, {});
    assert.equal(evidence.cleanup, null);
  }
});
