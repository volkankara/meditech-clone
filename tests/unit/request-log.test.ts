import assert from "node:assert/strict";
import test from "node:test";
import { Writable } from "node:stream";
import Fastify from "fastify";
import { requestLogUrl, serializeRequestForLog } from "../../server/lib/request-log.js";

test("DMS request URLs redact all filter values while unrelated core URLs retain their existing shape", () => {
  for (const path of ["/api/dms", "/api/dms/documents", "/api/dms/documents/x/relations/candidates", "/api/admin/dms/document-types"]) {
    assert.equal(requestLogUrl(`${path}?metadata=%7B%22secret%22%3A%22private%22%7D&q=private&after=private`), `${path}?[REDACTED]`);
    assert.equal(requestLogUrl(path), path);
  }
  for (const url of ["/api/spaces?page=2", "/healthz", "/api/dmssomething?q=ordinary", "/api/admin/dmssomething?page=2"]) assert.equal(requestLogUrl(url), url);
});

test("real Fastify logging hides raw search values but routing still receives the original query", async () => {
  const chunks: string[] = [];
  const stream = new Writable({ write(chunk, _encoding, done) { chunks.push(String(chunk)); done(); } });
  const app = Fastify({ logger: { stream, serializers: { req: serializeRequestForLog } } });
  app.get("/api/dms/documents", async (request) => ({ url: request.url, query: request.query }));
  const url = "/api/dms/documents?q=PRIVATE-SEARCH-VALUE&metadata=%7B%22secret%22%3A%22PRIVATE-FIELD-VALUE%22%7D";
  try {
    const response = await app.inject({ url });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().url, url);
    assert.equal(response.json().query.q, "PRIVATE-SEARCH-VALUE");
    const log = chunks.join("");
    assert.match(log, /incoming request/);
    assert.match(log, /\/api\/dms\/documents\?\[REDACTED\]/);
    assert.doesNotMatch(log, /PRIVATE-SEARCH-VALUE|PRIVATE-FIELD-VALUE/);
  } finally { await app.close(); }
});
