import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { loadConfig } from "../../server/config.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";

const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: "postgresql://local", NEXTCLOUD_URL: "http://localhost", NEXTCLOUD_SERVICE_USER: "local", NEXTCLOUD_SERVICE_PASSWORD: "local", PUBLIC_APP_URL: "http://localhost" });

test("Nextcloud document PUT streams bounded original byte views with exact length, path and checksum", async () => {
  const bytes = Buffer.alloc(192 * 1024 + 34, 65).subarray(17);
  let calls = 0;
  const client = new NextcloudClient(config, async (url, init) => {
    calls++;
    assert.equal(url, "http://localhost/remote.php/dav/groupfolders/local/Team/.belge-merkezi/document/version.txt");
    assert.equal(init!.method, "PUT");
    assert.equal(new Headers(init!.headers).get("content-length"), String(bytes.length));
    assert.equal(new Headers(init!.headers).get("content-type"), "text/plain");
    assert.equal((init as RequestInit & { duplex: string }).duplex, "half");
    assert.ok(init!.body instanceof ReadableStream);
    const reader = init!.body.getReader(); const hash = createHash("sha256"); let size = 0; let chunks = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      assert.ok(value.length <= 64 * 1024);
      assert.equal(value.buffer, bytes.buffer, "Transport must reuse byte views, not copy the whole document");
      hash.update(value); size += value.length; chunks++;
    }
    assert.equal(chunks, 4); assert.equal(size, bytes.length);
    assert.equal(hash.digest("hex"), createHash("sha256").update(bytes).digest("hex"));
    return new Response(null, { status: 201 });
  });
  await client.putFile("Team", ".belge-merkezi/document/version.txt", bytes, "text/plain");
  assert.equal(calls, 1);
});

test("Nextcloud document PUT preserves HTTP and connection failure mapping without a false success", async () => {
  for (const failure of ["http", "connection"] as const) {
    const client = new NextcloudClient(config, async () => {
      if (failure === "connection") throw new Error("offline");
      return new Response(null, { status: 503 });
    });
    await assert.rejects(client.putFile("Team", "test.txt", Buffer.from("test"), "text/plain"), { code: failure === "http" ? "NEXTCLOUD_503" : "NEXTCLOUD_UNAVAILABLE" });
  }
});
