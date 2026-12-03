import assert from "node:assert/strict";
import test from "node:test";
import { fieldDefinitionsSchema, validateDynamicMetadata, dynamicMetadataAuditDiff } from "../../server/dms/dynamic-metadata.js";
import { AppError } from "../../server/lib/errors.js";

test("managed metadata definitions are bounded, typed and reject ambiguous keys/options", () => {
  for (const fields of [[{ key: "__proto__", label: "X", kind: "TEXT" }], [{ key: "x", label: "X", kind: "SELECT", options: ["a", "a"] }], [{ key: "x", label: "X", kind: "NUMBER", min: 3, max: 1 }], [{ key: "x", label: "X", kind: "TEXT" }, { key: "x", label: "Y", kind: "DATE" }]]) assert.equal(fieldDefinitionsSchema.safeParse(fields).success, false);
});
test("dynamic values enforce required fields, exact types, dates, numeric bounds and choices", () => {
  const fields = fieldDefinitionsSchema.parse([
    { key: "name", label: "Ad", kind: "TEXT", required: true, maxLength: 10 },
    { key: "amount", label: "Tutar", kind: "NUMBER", min: 0, max: 100 },
    { key: "date", label: "Tarih", kind: "DATE" }, { key: "approved", label: "Onay", kind: "BOOLEAN", required: true },
    { key: "choice", label: "Seçim", kind: "SELECT", options: ["A", "B"] },
    { key: "many", label: "Çoklu", kind: "MULTI_SELECT", options: ["A", "B"] },
  ]);
  assert.deepEqual(validateDynamicMetadata({ name: " Ali ", amount: 0, date: "2026-10-05", approved: false, choice: "A", many: ["A", "B"] }, fields), { name: "Ali", amount: 0, date: "2026-10-05", approved: false, choice: "A", many: ["A", "B"] });
  for (const values of [{}, { name: "abcdefghijk", approved: false }, { name: "Ali", approved: "true" }, { name: "Ali", approved: false, date: "2026-02-31" }, { name: "Ali", approved: false, amount: "10" }, { name: "Ali", approved: false, amount: -1 }, { name: "Ali", approved: false, choice: "C" }, { name: "Ali", approved: false, many: ["A", "A"] }, { name: "Ali", approved: false, extra: "secret" }]) assert.throws(() => validateDynamicMetadata(values, fields), (error: unknown) => error instanceof AppError && error.code === "DOCUMENT_DYNAMIC_METADATA_INVALID" && !JSON.stringify(error.details).includes("secret"));
});
test("dynamic metadata audit redacts sensitive and removed fields but preserves safe old/new values", () => {
  const fields = fieldDefinitionsSchema.parse([{ key: "private", label: "Özel", kind: "TEXT" }, { key: "public", label: "Genel", kind: "NUMBER", sensitive: false }]);
  assert.deepEqual(dynamicMetadataAuditDiff({ private: "secret", public: 1, removed: "old private" }, { private: "new secret", public: 2 }, fields), { private: { previous: "[REDACTED]", next: "[REDACTED]" }, public: { previous: 1, next: 2 }, removed: { previous: "[REDACTED]", next: "[REDACTED]" } });
});
test("schema sensitivity downgrades cannot disclose previously private values in audit", () => {
  const previous = fieldDefinitionsSchema.parse([{ key: "reference", label: "Ref", kind: "TEXT", sensitive: true }]);
  const next = fieldDefinitionsSchema.parse([{ key: "reference", label: "Ref", kind: "TEXT", sensitive: false }]);
  assert.deepEqual(dynamicMetadataAuditDiff({ reference: "old secret" }, { reference: "public now" }, next, previous), { reference: { previous: "[REDACTED]", next: "[REDACTED]" } });
  assert.deepEqual(dynamicMetadataAuditDiff({ reference: "legacy secret" }, { reference: "public now" }, next, []), { reference: { previous: "[REDACTED]", next: "[REDACTED]" } });
});
