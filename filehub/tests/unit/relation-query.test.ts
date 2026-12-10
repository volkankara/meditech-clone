import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { parseRelationCursor, relationCandidateQuery, relationCursor, relationFingerprint } from "../../server/dms/relation-query.js";

test("relation cursors bind actor, source, endpoint and normalized search; legacy anchors remain explicit", () => {
  const actor = randomUUID(), source = randomUUID(), id = randomUUID(), at = new Date();
  const fingerprint = relationFingerprint("candidates", actor, source, "İSTANBUL");
  const cursor = relationCursor(id, at, fingerprint);
  assert.deepEqual(parseRelationCursor(cursor, relationFingerprint("candidates", actor, source, "istanbul")), { v: 1, id, at: at.toISOString(), fingerprint });
  for (const other of [relationFingerprint("relations", actor, source), relationFingerprint("candidates", randomUUID(), source, "istanbul"), relationFingerprint("candidates", actor, randomUUID(), "istanbul"), relationFingerprint("candidates", actor, source, "different")]) {
    assert.throws(() => parseRelationCursor(cursor, other), /Sayfalama/);
  }
  assert.deepEqual(parseRelationCursor(id, fingerprint), { id, at: null });
  for (const invalid of ["", "bad", `${cursor}!`, "x".repeat(2049)]) assert.throws(() => parseRelationCursor(invalid, fingerprint));
});

test("candidate request size stays bounded while accepting opaque and old UUID cursors", () => {
  assert.equal(relationCandidateQuery.parse({ q: "  AB  ", after: randomUUID() }).q, "AB");
  for (const input of [{ q: "a" }, { q: "x".repeat(101) }, { q: "valid", after: "x".repeat(2049) }, { q: "valid", pageSize: 100000 }]) assert.equal(relationCandidateQuery.safeParse(input).success, false);
});
