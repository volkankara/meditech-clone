import assert from "node:assert/strict";
import test from "node:test";
import { acceptanceOptions, acceptancePayload, FixtureProviderGuard, safeAcceptanceError } from "../../server/scripts/accept-real-storage-recovery.js";

const id = "a1234567-1234-1234-1234-123456789abc", fixture = `FileHub-Acceptance-${id}`, schema = `acceptance_${id.replaceAll("-", "")}`;
const args = ["--allow-service-fixtures", "--mount=Existing mount", `--fixture=${fixture}`, `--isolated-schema=${schema}`];
const db = `postgresql://fixture:secret@127.0.0.1:55433/filehub_${schema}?schema=${schema}`;

test("real acceptance requires explicit fixture consent and exact reverse-tunnel isolated schema before imports", () => {
  assert.deepEqual(acceptanceOptions(args, db), { mount: "Existing mount", fixture, schema });
  assert.equal(acceptanceOptions([...args, "--allow-empty-fixture-directory-cleanup"], db).allowEmptyFixtureDirectoryCleanup, true);
  for (const value of [undefined, db.replace("55433", "5432"), db.replace("127.0.0.1", "localhost"), db.replace("127.0.0.1", "10.0.0.1"), db.replace(`/filehub_${schema}`, "/filehub"), db.replace(schema, "public"), `${db}&schema=public`, `${db}&options=-csearch_path=public`]) assert.throws(() => acceptanceOptions(args, value), /ISOLATED_DATABASE_REQUIRED/);
  for (const invalid of [args.slice(1), [...args, "--allow-service-fixtures"], [...args, "--allow-empty-fixture-directory-cleanup", "--allow-empty-fixture-directory-cleanup"], [...args, "--unknown=x"], args.map((arg) => arg.startsWith("--fixture") ? "--fixture=existing-folder" : arg), args.map((arg) => arg.startsWith("--mount") ? "--mount=../existing" : arg), [...args, "--second-mount=Existing mount"]]) assert.throws(() => acceptanceOptions(invalid, db));
  assert.throws(() => acceptanceOptions(args, db.replace("55433", "5432")), (error: Error) => !error.message.includes("secret"));
});

test("provider guard refuses existing root reads/writes, external destination and folder adoption", async () => {
  const calls: string[] = [];
  const fake: typeof fetch = async (input, init) => { calls.push(`${init?.method} ${input}`); return new Response(null, { status: 405 }); };
  const guard = new FixtureProviderGuard("https://provider.invalid/cloud", "service", acceptanceOptions(args, db), fake);
  const root = "https://provider.invalid/cloud/remote.php/dav/groupfolders/service/Existing%20mount";
  await assert.rejects(guard.fetch(root, { method: "MKCOL" }), /PROVIDER_SCOPE_DENIED/);
  await assert.rejects(guard.fetch(`${root}/existing.txt`, { method: "GET" }), /PROVIDER_SCOPE_DENIED/);
  await assert.rejects(guard.fetch(`https://attacker.invalid${guard.path(0)}`, { method: "PROPFIND", headers: { Depth: "0" } }), /PROVIDER_SCOPE_DENIED/);
  assert.equal(calls.length, 0);
  await assert.rejects(guard.fetch(`https://provider.invalid${guard.path(0)}`, { method: "MKCOL" }), /FIXTURE_DIRECTORY_NOT_NEW/);
  assert.equal(guard.directories.size, 0);
  await assert.rejects(guard.fetch(`https://provider.invalid${guard.path(0)}/unknown.txt`, { method: "DELETE" }), /UNOWNED_DIRECTORY_DELETE/);
  await assert.rejects(guard.fetch(`https://provider.invalid${guard.path(0)}/unknown.txt`, { method: "PUT" }), /UNOWNED_OBJECT_WRITE/);
});

test("only actual new-directory receipts permit repeated ensures; PUT is conditional and protected references cannot be deleted", async () => {
  const methods: string[] = [];
  const fake: typeof fetch = async (_input, init) => { methods.push(init?.method ?? "GET"); if (init?.method === "PUT") assert.equal(new Headers(init.headers).get("If-None-Match"), "*"); return new Response(null, { status: 201 }); };
  const guard = new FixtureProviderGuard("https://provider.invalid", "service", acceptanceOptions(args, db), fake), root = `https://provider.invalid${guard.path(0)}`;
  await guard.fetch(root, { method: "MKCOL" }); await guard.fetch(root, { method: "MKCOL" });
  assert.deepEqual(methods, ["MKCOL"]);
  const path = guard.path(0, "test.txt"); guard.register(path, Buffer.from("owned"));
  await guard.fetch(`https://provider.invalid${path}`, { method: "PUT", body: "owned" });
  guard.protectedObjects.add(path);
  await assert.rejects(guard.fetch(`https://provider.invalid${path}`, { method: "DELETE" }), /REFERENCED_FIXTURE_DELETE_DENIED/);
  await assert.rejects(guard.fetch(root, { method: "MOVE", headers: { Destination: "https://attacker.invalid/file", Overwrite: "F" } }), /PROVIDER_SCOPE_DENIED/);
  assert.deepEqual(methods, ["MKCOL", "PUT"]);
});

test("cleanup requires fresh strong ETag and exact bytes; changed object and nonempty directory are never deleted", async () => {
  let deleted = 0;
  const options = acceptanceOptions(args, db), base = `https://provider.invalid/remote.php/dav/groupfolders/service/Existing%20mount/${fixture}`;
  const dav = (href: string, extra = "") => `<d:multistatus xmlns:d="DAV:"><d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>&quot;strong&quot;</d:getetag><d:getcontentlength>5</d:getcontentlength><d:resourcetype>${href.endsWith(fixture) ? "<d:collection/>" : ""}</d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>${extra}</d:multistatus>`;
  const fake: typeof fetch = async (input, init) => {
    if (init?.method === "MKCOL") return new Response(null, { status: 201 });
    if (init?.method === "DELETE") { deleted++; return new Response(null, { status: 204 }); }
    if (init?.method === "GET") { assert.equal(new Headers(init.headers).get("If-Match"), null); return new Response("other"); }
    const path = new URL(String(input)).pathname;
    return new Response(dav(path, new Headers(init?.headers).get("Depth") === "1" ? `<d:response><d:href>${path}/unknown.txt</d:href></d:response>` : ""), { status: 207 });
  };
  const guard = new FixtureProviderGuard("https://provider.invalid", "service", options, fake);
  await guard.fetch(base, { method: "MKCOL" }); guard.register(guard.path(0, "proof.txt"), Buffer.from("owned")); guard.cleanup = true;
  await assert.rejects(guard.fetch(`${base}/proof.txt`, { method: "DELETE" }), /OBJECT_HASH_CHANGED/);
  await assert.rejects(guard.fetch(base, { method: "DELETE" }), /DIRECTORY_NOT_EMPTY/);
  assert.equal(deleted, 0);
});

test("canonical DAV pre/post proof handles negotiated GET ETags but rejects changes before conditional deletion", async () => {
  for (const changed of [false, true]) {
    let stats = 0, deleted = 0;
    const guard = new FixtureProviderGuard("https://provider.invalid", "service", acceptanceOptions(args, db), async (input, init) => {
      if (init?.method === "MKCOL") return new Response(null, { status: 201 });
      if (init?.method === "GET") { assert.equal(new Headers(init.headers).get("If-Match"), null); return new Response("owned", { headers: { ETag: '"negotiated-http-tag"' } }); }
      if (init?.method === "DELETE") { deleted++; assert.equal(new Headers(init.headers).get("If-Match"), '"canonical-dav-tag"'); return new Response(null, { status: 204 }); }
      stats++;
      const tag = changed && stats > 1 ? "changed-dav-tag" : "canonical-dav-tag";
      return new Response(`<d:multistatus xmlns:d="DAV:"><d:response><d:href>${new URL(String(input)).pathname}</d:href><d:propstat><d:prop><d:getetag>&quot;${tag}&quot;</d:getetag><d:getcontentlength>5</d:getcontentlength><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`, { status: 207 });
    });
    await guard.fetch(`https://provider.invalid${guard.path(0)}`, { method: "MKCOL" });
    const path = guard.path(0, "proof.txt"); guard.register(path, Buffer.from("owned"));
    if (changed) await assert.rejects(guard.fetch(`https://provider.invalid${path}`, { method: "DELETE" }), /OBJECT_DAV_CHANGED_DURING_READ/);
    else assert.equal((await guard.fetch(`https://provider.invalid${path}`, { method: "DELETE" })).status, 204);
    assert.equal(deleted, changed ? 0 : 1); assert.equal(stats, 2);
  }
});

test("safe acceptance diagnostics expose only bounded names/codes and uppercase guard messages", () => {
  assert.deepEqual(safeAcceptanceError(new Error("OBJECT_HASH_CHANGED")), { name: "Error", guard: "OBJECT_HASH_CHANGED" });
  const error = Object.assign(new Error("postgresql://user:password@live.invalid/db query secret bytes"), { code: "P2025", cause: "secret" });
  assert.deepEqual(safeAcceptanceError(error), { name: "Error", code: "P2025" });
  assert.deepEqual(safeAcceptanceError({ code: "URL https://secret.invalid" }), {});
  assert.equal(acceptancePayload(fixture).toString(), `FileHub isolated real storage acceptance ${fixture}\n`);
  assert.deepEqual(acceptancePayload(fixture), acceptancePayload(fixture));
  assert.throws(() => acceptancePayload("existing-directory"), /ISOLATED_FIXTURE_REQUIRED/);
});

test("non-ASCII DAV href percent-hex case is canonical but actual ASCII mount case never broadens scope", async () => {
  const unicodeArgs = args.map((arg) => arg.startsWith("--mount=") ? "--mount=Mevcut — Müdür" : arg);
  let providerCalls = 0;
  const guard = new FixtureProviderGuard("https://provider.invalid", "service", acceptanceOptions(unicodeArgs, db), async (input, init) => {
    providerCalls++;
    if (init?.method === "MKCOL") return new Response(null, { status: 201 });
    if (init?.method === "GET") return new Response("owned");
    const lowerHexPath = new URL(String(input)).pathname.replace(/%[0-9a-f]{2}/gi, (triplet) => triplet.toLowerCase());
    return new Response(`<d:multistatus xmlns:d="DAV:"><d:response><d:href>${lowerHexPath}</d:href><d:propstat><d:prop><d:getetag>&quot;strong&quot;</d:getetag><d:getcontentlength>5</d:getcontentlength><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`, { status: 207 });
  });
  await guard.fetch(`https://provider.invalid${guard.path(0)}`, { method: "MKCOL" });
  const path = guard.path(0, "proof.txt"); guard.register(path, Buffer.from("owned"));
  assert.equal((await guard.verify(path, new Headers()))?.content.toString(), "owned");
  assert.equal(providerCalls, 4);
  await assert.rejects(guard.fetch(`https://provider.invalid${path.replace("Mevcut", "mevcut")}`, { method: "GET" }), /PROVIDER_SCOPE_DENIED/);
  await assert.rejects(guard.fetch(`https://provider.invalid${path.replace(fixture, fixture.toLowerCase())}`, { method: "GET" }), /PROVIDER_SCOPE_DENIED/);
  await assert.rejects(guard.fetch(`https://provider.invalid${guard.path(0)}/%2funknown`, { method: "GET" }), /PROVIDER_SCOPE_DENIED/);
  assert.equal(providerCalls, 4);
});

test("explicit empty-fixture directory fallback never applies without consent or after child/tag changes", async () => {
  for (const scenario of ["closed", "empty", "child", "changed"] as const) {
    let conditionalDeletes = 0, normalDeletes = 0, listings = 0, stats = 0;
    const guard = new FixtureProviderGuard("https://provider.invalid", "service", acceptanceOptions(scenario === "closed" ? args : [...args, "--allow-empty-fixture-directory-cleanup"], db), async (input, init) => {
      const headers = new Headers(init?.headers), path = new URL(String(input)).pathname;
      if (init?.method === "MKCOL") return new Response(null, { status: 201 });
      if (init?.method === "DELETE") {
        if (headers.has("If-Match")) { conditionalDeletes++; return new Response(null, { status: 412 }); }
        normalDeletes++; return new Response(null, { status: 204 });
      }
      if (headers.get("Depth") === "1") listings++; else stats++;
      const tag = scenario === "changed" && conditionalDeletes ? "changed" : "canonical";
      const child = scenario === "child" && listings > 1 ? `<d:response><d:href>${path}/unexpected.txt</d:href></d:response>` : "";
      return new Response(`<d:multistatus xmlns:d="DAV:"><d:response><d:href>${path}</d:href><d:propstat><d:prop><d:getetag>&quot;${tag}&quot;</d:getetag><d:getcontentlength>0</d:getcontentlength><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>${child}</d:multistatus>`, { status: 207 });
    });
    const url = `https://provider.invalid${guard.path(0)}`;
    await guard.fetch(url, { method: "MKCOL" }); guard.cleanup = true;
    if (scenario === "empty") {
      assert.equal((await guard.fetch(url, { method: "DELETE" })).status, 204);
      assert.equal(guard.directories.size, 0); assert.equal(stats, 4); assert.equal(listings, 2); assert.equal(guard.emptyDirectoryFallbacks, 1);
    } else await assert.rejects(guard.fetch(url, { method: "DELETE" }), new RegExp(scenario === "closed" ? "CONDITIONAL_DELETE_FAILED" : scenario === "child" ? "DIRECTORY_NOT_EMPTY" : "OWNED_DIRECTORY_CHANGED"));
    assert.equal(conditionalDeletes, 1); assert.equal(normalDeletes, scenario === "empty" ? 1 : 0);
  }
});

test("empty-directory consent never enables unconditioned file deletion after provider precondition failure", async () => {
  let fileDeletes = 0;
  const guard = new FixtureProviderGuard("https://provider.invalid", "service", acceptanceOptions([...args, "--allow-empty-fixture-directory-cleanup"], db), async (input, init) => {
    if (init?.method === "MKCOL") return new Response(null, { status: 201 });
    if (init?.method === "GET") return new Response("owned");
    if (init?.method === "DELETE") { assert.equal(new Headers(init.headers).get("If-Match"), '"canonical"'); fileDeletes++; return new Response(null, { status: 412 }); }
    return new Response(`<d:multistatus xmlns:d="DAV:"><d:response><d:href>${new URL(String(input)).pathname}</d:href><d:propstat><d:prop><d:getetag>&quot;canonical&quot;</d:getetag><d:getcontentlength>5</d:getcontentlength><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`, { status: 207 });
  });
  await guard.fetch(`https://provider.invalid${guard.path(0)}`, { method: "MKCOL" });
  const path = guard.path(0, "proof.txt"); guard.register(path, Buffer.from("owned")); guard.cleanup = true;
  await assert.rejects(guard.fetch(`https://provider.invalid${path}`, { method: "DELETE" }), /CONDITIONAL_DELETE_FAILED/);
  assert.equal(fileDeletes, 1); assert.equal(guard.emptyDirectoryFallbacks, 0);
});
