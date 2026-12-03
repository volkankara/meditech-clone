import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { parseQueueCursor, queueCursor, queueFingerprint, queueQuery } from "../../server/dms/queue-query.js";

test("queue query rejects unbounded input and preserves the legacy page size contract", () => {
  assert.deepEqual(queueQuery.parse({}), { page: 1 });
  assert.equal(queueQuery.parse({ page: "2", paged: "1", q: "  İŞLEM  " }).q, "İŞLEM");
  for (const input of [{ page: 0 }, { page: 10001 }, { page: 1.5 }, { paged: "true" }, { q: "a".repeat(201) }, { after: "a".repeat(2049) }, { space: "bad" }, { unknown: "value" }]) assert.equal(queueQuery.safeParse(input).success, false);
});

test("queue cursors bind kind, user, inbox, query and page size but allow navigation", () => {
  const user = randomUUID(); const space = randomUUID(); const query = queueQuery.parse({ q: "İstanbul", paged: "1" });
  const fingerprint = queueFingerprint("intake", user, space, query);
  const id = randomUUID(); const at = new Date("2026-10-05T19:00:00+03:00");
  const token = queueCursor(id, at, fingerprint);
  assert.equal(parseQueueCursor(token, fingerprint).at, "2026-10-05T16:00:00.000Z");
  assert.equal(queueFingerprint("intake", user, space, { ...query, page: 2, after: token }), fingerprint);
  for (const next of [queueFingerprint("jobs", user, space, query), queueFingerprint("intake", randomUUID(), space, query), queueFingerprint("intake", user, randomUUID(), query), queueFingerprint("intake", user, space, { ...query, q: "Other" }), queueFingerprint("intake", user, space, { ...query, paged: undefined })]) assert.throws(() => parseQueueCursor(token, next));
  for (const value of ["%%%", "e30", token + "="]) assert.throws(() => parseQueueCursor(value, fingerprint));
});
