import assert from "node:assert/strict";
import test from "node:test";
import { acceptanceOptions, FixtureProviderGuard } from "../../server/scripts/accept-real-storage-recovery.js";

const id = "a1234567-1234-1234-1234-123456789abc", fixture = `FileHub-Acceptance-${id}`, schema = `acceptance_${id.replaceAll("-", "")}`;
const args = ["--allow-service-fixtures", "--mount=Existing mount", `--fixture=${fixture}`, `--isolated-schema=${schema}`];
const db = `postgresql://fixture:secret@127.0.0.1:55433/filehub_${schema}?schema=${schema}`;

test("real acceptance requires explicit fixture consent and exact reverse-tunnel isolated schema before imports", () => {
  assert.deepEqual(acceptanceOptions(args, db), { mount: "Existing mount", fixture, schema });
  for (const value of [undefined, db.replace("55433", "5432"), db.replace("127.0.0.1", "localhost"), db.replace("127.0.0.1", "10.0.0.1"), db.replace(`/filehub_${schema}`, "/filehub"), db.replace(schema, "public"), `${db}&schema=public`, `${db}&options=-csearch_path=public`]) assert.throws(() => acceptanceOptions(args, value), /ISOLATED_DATABASE_REQUIRED/);
  for (const invalid of [args.slice(1), [...args, "--allow-service-fixtures"], [...args, "--unknown=x"], args.map((arg) => arg.startsWith("--fixture") ? "--fixture=existing-folder" : arg), args.map((arg) => arg.startsWith("--mount") ? "--mount=../existing" : arg), [...args, "--second-mount=Existing mount"]]) assert.throws(() => acceptanceOptions(invalid, db));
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
  const dav = (href: string, extra = "") => `<d:multistatus xmlns:d="DAV:"><d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>&quot;strong&quot;</d:getetag><d:getcontentlength>5</d:getcontentlength><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>${extra}</d:multistatus>`;
  const fake: typeof fetch = async (input, init) => {
    if (init?.method === "MKCOL") return new Response(null, { status: 201 });
    if (init?.method === "DELETE") { deleted++; return new Response(null, { status: 204 }); }
    if (init?.method === "GET") { assert.equal(new Headers(init.headers).get("If-Match"), '"strong"'); return new Response("other"); }
    const path = new URL(String(input)).pathname;
    return new Response(dav(path, new Headers(init?.headers).get("Depth") === "1" ? `<d:response><d:href>${path}/unknown.txt</d:href></d:response>` : ""), { status: 207 });
  };
  const guard = new FixtureProviderGuard("https://provider.invalid", "service", options, fake);
  await guard.fetch(base, { method: "MKCOL" }); guard.register(guard.path(0, "proof.txt"), Buffer.from("owned")); guard.cleanup = true;
  await assert.rejects(guard.fetch(`${base}/proof.txt`, { method: "DELETE" }), /OBJECT_HASH_CHANGED/);
  await assert.rejects(guard.fetch(base, { method: "DELETE" }), /DIRECTORY_NOT_EMPTY/);
  assert.equal(deleted, 0);
});
