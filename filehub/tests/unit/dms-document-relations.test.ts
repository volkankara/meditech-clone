import assert from "node:assert/strict";
import test from "node:test";
import { relationEndpoints, relationKindSchema, relationLabels } from "../../server/dms/document-relations.js";

test("relation types are bounded and undirected pairs use a case-insensitive canonical identity", () => {
  assert.deepEqual(relationEndpoints("BB", "AA", "RELATED"), { sourceDocumentId: "aa", targetDocumentId: "bb" });
  assert.deepEqual(relationEndpoints("BB", "AA", "CONTAINS"), { sourceDocumentId: "bb", targetDocumentId: "aa" });
  assert.throws(() => relationEndpoints("Aa", "AA", "REFERENCES"), /kendisiyle/);
  assert.equal(relationKindSchema.safeParse("OTHER").success, false);
  assert.equal(relationLabels.CONTAINS.incoming, "Üst belgesi");
});
