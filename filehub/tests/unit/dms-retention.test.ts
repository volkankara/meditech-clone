import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { assessRetention, retentionAssignment, retentionPolicyInput, retentionRule, retentionStart } from "../../server/dms/retention.js";

const rule = { basis: "CREATED", disposition: "REVIEW", retentionDays: 1, requiredApprovals: 2 } as const;
test("retention configuration requires an explicit period, distinct-approver minimum and rejects destruction switches", () => {
  assert.equal(retentionPolicyInput.parse({ name: "Test policy", typeId: randomUUID(), rule }).active, false);
  for (const patch of [{ retentionDays: null }, { retentionDays: 0 }, { retentionDays: 36501 }, { requiredApprovals: 1 }, { disposition: "DELETE" }, { execute: true }]) assert.equal(retentionRule.safeParse({ ...rule, ...patch }).success, false);
  assert.equal(retentionRule.safeParse({ ...rule, disposition: "PERMANENT", retentionDays: null }).success, true);
  assert.equal(retentionRule.safeParse({ ...rule, disposition: "PERMANENT" }).success, false);
  assert.equal(retentionAssignment.safeParse({ revision: 1, schemaId: randomUUID(), reason: "   " }).success, false);
});
test("retention baseline uses UTC calendar dates and missing/invalid source never starts a period", () => {
  const document = { createdAt: new Date("2028-02-28T23:15:00-03:00"), receivedAt: null, publishedAt: null, documentDate: "2026-02-30" };
  assert.equal(retentionStart("CREATED", document)!.toISOString(), "2028-02-29T00:00:00.000Z");
  assert.equal(retentionStart("RECEIVED", document), null);
  assert.equal(retentionStart("PUBLISHED", document), null);
  assert.equal(retentionStart("DOCUMENT_DATE", document), null);
  assert.equal(retentionStart("DOCUMENT_DATE", { ...document, documentDate: "0000-01-01" }), null);
  assert.equal(retentionStart("DOCUMENT_DATE", { ...document, documentDate: "2028-02-29" })!.toISOString(), "2028-02-29T00:00:00.000Z");
});
test("dry-run prioritizes legal hold and never permits physical destruction", () => {
  const input = { rule, startAt: new Date("2028-02-29T00:00:00Z"), hold: false, typeMatches: true, status: "ARCHIVED", closed: false, pending: false };
  const now = new Date("2028-03-01T00:00:00Z");
  assert.equal(assessRetention(input, now).state, "REVIEW_DUE");
  assert.equal(assessRetention(input, now).dueAt!.toISOString(), now.toISOString());
  for (const [patch, state] of [
    [{ hold: true, rule: null }, "ON_HOLD"], [{ rule: null }, "UNASSIGNED"], [{ typeMatches: false }, "TYPE_CHANGED"],
    [{ rule: { ...rule, disposition: "PERMANENT", retentionDays: null } }, "PERMANENT"], [{ startAt: null }, "START_MISSING"],
    [{ startAt: now }, "NOT_DUE"], [{ closed: true }, "SPACE_CLOSED"], [{ pending: true }, "PROCESSING_PENDING"], [{ status: "APPROVED" }, "ACTIVE_DOCUMENT"],
  ] as const) {
    const result = assessRetention({ ...input, ...patch }, now);
    assert.equal(result.state, state); assert.equal(result.physicalDestructionEnabled, false);
  }
});
