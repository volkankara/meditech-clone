import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { documentCursor, documentListQuery, parseDocumentCursor, searchFingerprint, searchPattern } from "../../server/dms/search-query.js";

test("search query bounds dates, typed filters, schema pins and literal LIKE patterns", () => {
  assert.equal(searchPattern("İŞ %_\\"), "%is \\%\\_\\\\%");
  assert.equal(documentListQuery.parse({}).page, 1);
  for (const input of [{ q: "a".repeat(201) }, { owner: "a".repeat(251) }, { dateFrom: "2026-02-30" }, { dateFrom: "2026-10-06", dateTo: "2026-10-05" }, { metadata: "bad" }, { metadata: '{"field":1}' }, { unknown: "value" }, { after: "a".repeat(2049) }]) assert.equal(documentListQuery.safeParse(input).success, false);
  assert.deepEqual(documentListQuery.parse({ typeSchema: randomUUID(), metadata: '{"amount":42,"signed":false}' }).metadata, { amount: 42, signed: false });
});
test("cursor is bounded, strict and bound to both user and complete filter set", () => {
  const user = randomUUID(); const query = documentListQuery.parse({ q: "İstanbul", typeSchema: randomUUID(), metadata: '{"b":false,"a":1}' });
  const fingerprint = searchFingerprint(user, query); const id = randomUUID(); const at = new Date();
  const token = documentCursor(id, at, fingerprint);
  assert.deepEqual(parseDocumentCursor(token, fingerprint), { v: 1, id, at: at.toISOString(), fingerprint });
  const offset = Buffer.from(JSON.stringify({ v: 1, id, at: "2026-10-05T19:00:00+03:00", fingerprint })).toString("base64url");
  assert.equal(parseDocumentCursor(offset, fingerprint).at, "2026-10-05T16:00:00.000Z", "Normalize offset-bearing anchors before comparing PostgreSQL timestamp without time zone.");
  assert.equal(searchFingerprint(user, { ...query, page: 2, after: token, metadata: { a: 1, b: false } }), fingerprint);
  for (const value of ["%%%", "e30", token + "=", "a".repeat(2049)]) assert.throws(() => parseDocumentCursor(value, fingerprint));
  assert.throws(() => parseDocumentCursor(token, searchFingerprint(randomUUID(), query)));
  assert.throws(() => parseDocumentCursor(token, searchFingerprint(user, { ...query, company: "Other" })));
});
