import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../../server/config.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";

const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: "postgresql://local", NEXTCLOUD_URL: "http://localhost", NEXTCLOUD_SERVICE_USER: "local", NEXTCLOUD_SERVICE_PASSWORD: "local", PUBLIC_APP_URL: "http://localhost" });
const root = "/remote.php/dav/groupfolders/local/Team";
const wrap = (responses: string) => `<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">${responses}</d:multistatus>`;
const entry = (href: string, props: string, status = "HTTP/1.1 200 OK") => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>${status}</d:status></d:propstat></d:response>`;
const self = entry(`${root}/`, "<d:resourcetype><d:collection/></d:resourcetype>");
const file = (name: string, size = "42") => entry(`${root}/${name}`, `<d:displayname>${name}</d:displayname><d:getcontentlength>${size}</d:getcontentlength><oc:fileid>23</oc:fileid><d:resourcetype/>`);
const client = (xml: string) => new NextcloudClient(config, async () => new Response(xml, { status: 207 }));
const bounds = { maxEntries: 2, maxResponseBytes: 4096 };

test("group quota accepts exact unsigned evidence and never invents zero for unavailable usage", async () => {
  const valid = await client(wrap(entry(root, "<d:quota-used-bytes>9007199254740993</d:quota-used-bytes><d:quota-available-bytes>0</d:quota-available-bytes>"))).getStorageUsage("Team");
  assert.deepEqual(valid, { usedBytes: 9007199254740993n, availableBytes: 0n });
  for (const used of [undefined, "", "-1", "1.5", "NaN", "unknown"]) {
    const props = used === undefined ? "" : `<d:quota-used-bytes>${used}</d:quota-used-bytes>`;
    await assert.rejects(client(wrap(entry(root, props))).getStorageUsage("Team"), { code: "NEXTCLOUD_USAGE_INVALID" });
  }
  await assert.rejects(client(wrap(entry(root, "<d:quota-used-bytes>0</d:quota-used-bytes>", "HTTP/1.1 404 Not Found"))).getStorageUsage("Team"), { code: "NEXTCLOUD_USAGE_INVALID" });
  for (const available of [undefined, "-3", "-1", "", "unlimited", "3.5"]) {
    const props = `<d:quota-used-bytes>7</d:quota-used-bytes>${available === undefined ? "" : `<d:quota-available-bytes>${available}</d:quota-available-bytes>`}`;
    assert.deepEqual(await client(wrap(entry(root, props))).getStorageUsage("Team"), { usedBytes: 7n, availableBytes: null });
  }
});

test("quota and service evidence reject malformed or oversized XML and weak/bare archive ETags", async () => {
  for (const xml of ["<d:multistatus>", '<!DOCTYPE d [<!ENTITY x "1">]><d:multistatus/>', wrap(entry(root, `<d:quota-used-bytes>${"1".repeat(70_000)}</d:quota-used-bytes>`))]) {
    await assert.rejects(client(xml).getStorageUsage("Team"), { code: "NEXTCLOUD_USAGE_INVALID" });
  }
  for (const etag of ["bare", 'W/&quot;weak&quot;', "", "&quot;with space&quot;"]) {
    await assert.rejects(client(wrap(entry(root, `<d:getcontentlength>42</d:getcontentlength><d:getetag>${etag}</d:getetag><d:resourcetype/>`))).getServiceFileInfo("archive.zip"), { code: "ARCHIVE_PROVIDER_EVIDENCE_INVALID" });
  }
  assert.deepEqual(await client(wrap(entry(root, '<d:getcontentlength>42</d:getcontentlength><d:getetag>&quot;strong&quot;</d:getetag><d:resourcetype/>'))).getServiceFileInfo("archive.zip"), { sizeBytes: 42n, etag: '"strong"' });
});

test("bounded listing validates complete immediate children without relying on self-response ordering", async () => {
  const entries = await client(wrap(file("one.txt") + self + file("two.txt", "0"))).listFiles("Team", "", undefined, bounds);
  assert.deepEqual(entries.map((item) => [item.name, item.size, item.fileId]), [["one.txt", 42, "23"], ["two.txt", 0, "23"]]);
  for (const xml of [wrap(file("one.txt")), wrap(self + self), wrap(self + file("one.txt") + file("one.txt")), wrap(self + file("a") + file("b") + file("c")), wrap(self + file("bad.txt", "-1")), wrap(self + file("huge.txt", "9007199254740992")), wrap(self + entry(`${root}/nested/file.txt`, "<d:getcontentlength>4</d:getcontentlength>")), wrap(self + entry("http://elsewhere.test/file", "<d:getcontentlength>4</d:getcontentlength>")), wrap(self + entry(`${root}/bad.txt`, "<d:getcontentlength>4</d:getcontentlength>", "HTTP/1.1 403 Forbidden"))]) {
    await assert.rejects(client(xml).listFiles("Team", "", undefined, bounds), { code: "NEXTCLOUD_LISTING_INCOMPLETE" });
  }
  await assert.rejects(client(wrap(self)).listFiles("Team", "", undefined, { maxEntries: 0, maxResponseBytes: 10 }), { code: "NEXTCLOUD_LISTING_BOUNDS_INVALID" });
});

test("bounded listing cancels oversized response bodies before parsing and preserves legacy listing defaults", async () => {
  let cancelled = false;
  const oversized = new NextcloudClient(config, async () => new Response(new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(512)); }, cancel() { cancelled = true; } }), { status: 207 }));
  await assert.rejects(oversized.listFiles("Team", "", undefined, { maxEntries: 2, maxResponseBytes: 64 }), { code: "NEXTCLOUD_LISTING_INCOMPLETE" });
  assert.equal(cancelled, true);
  const xml = wrap(self + file("one.txt") + file("two.txt") + file("three.txt"));
  assert.equal((await client(xml).listFiles("Team")).length, 3, "Default existing core list API has no new bound or truncation");
});
