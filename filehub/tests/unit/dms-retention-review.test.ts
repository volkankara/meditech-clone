import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { retentionFingerprint, retentionReviewDecisionInput, retentionReviewInput, retentionReviewState } from "../../server/dms/retention-review.js";

test("retention review inputs require meaningful reasons and idempotency; destruction switches are never accepted", () => {
  const input = { revision: 1, clientKey: randomUUID(), reason: "Kurum incelemesi" };
  assert.equal(retentionReviewInput.safeParse(input).success, true);
  for (const patch of [{ revision: 0 }, { clientKey: "invalid" }, { reason: "  " }, { execute: true }]) assert.equal(retentionReviewInput.safeParse({ ...input, ...patch }).success, false);
  for (const decision of ["APPROVE", "REJECT", "CANCEL"]) assert.equal(retentionReviewDecisionInput.safeParse({ decision, reason: "Gerekçeli karar" }).success, true);
  assert.equal(retentionReviewDecisionInput.safeParse({ decision: "DESTROY", reason: "Gerekçeli karar" }).success, false);
});
test("retention integrity fingerprints are stable across object key order and bind all array snapshots", () => {
  assert.equal(retentionFingerprint({ z: [{ b: 2, a: 1 }], a: 3 }), retentionFingerprint({ a: 3, z: [{ a: 1, b: 2 }] }));
  assert.notEqual(retentionFingerprint({ revision: 1, versions: ["first", "second"] }), retentionFingerprint({ revision: 2, versions: ["first", "second"] }));
  assert.notEqual(retentionFingerprint(["first", "second"]), retentionFingerprint(["second", "first"]));
});
test("fresh invalidation overrides old approval evidence and no review status implies physical deletion", () => {
  assert.equal(retentionReviewState([{ decision: "APPROVE" }], true, true), "REVIEW_APPROVED");
  assert.equal(retentionReviewState([{ decision: "APPROVE" }], true, false), "INVALIDATED");
  assert.equal(retentionReviewState([{ decision: "REJECT" }], false, true), "REJECTED");
  assert.equal(retentionReviewState([{ decision: "CANCEL" }], false, true), "CANCELLED");
  assert.equal(retentionReviewState([], false, true), "OPEN");
});
