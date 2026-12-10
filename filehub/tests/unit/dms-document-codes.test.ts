import assert from "node:assert/strict";
import test from "node:test";
import { assertManualCodeAllowed, codeConfigurationSchema, codeTemplate, maximumCodeSequence, renderDocumentCode } from "../../server/dms/document-codes.js";
import { AppError } from "../../server/lib/errors.js";

test("code schemas require bounded safe segments, one sequence and valid mapping tokens", () => {
  for (const segments of [[], [{ kind: "LITERAL", value: "PR" }], [{ kind: "SEQUENCE", width: 3 }, { kind: "SEQUENCE", width: 3 }], [{ kind: "SEQUENCE", width: 0 }], [{ kind: "TYPE", values: {} }, { kind: "SEQUENCE", width: 3 }], [{ kind: "DEPARTMENT", values: { X: "../bad" } }, { kind: "SEQUENCE", width: 3 }], [...Array.from({ length: 4 }, () => ({ kind: "LITERAL", value: "A".repeat(24) })), { kind: "SEQUENCE", width: 3 }]]) assert.equal(codeConfigurationSchema.safeParse({ segments }).success, false);
});
test("managed type/department/year segments render and padding never truncates the sequence", () => {
  const configuration = codeConfigurationSchema.parse({ segments: [{ kind: "TYPE", values: { Prosedür: "PR" } }, { kind: "DEPARTMENT", values: { "Satın Alma": "SAT" } }, { kind: "YEAR" }, { kind: "SEQUENCE", width: 3 }] });
  const context = { type: "Prosedür", department: "Satın Alma", year: 2026 };
  assert.equal(codeTemplate(configuration, context), "PR-SAT-2026-#");
  assert.equal(renderDocumentCode(configuration, context, 1n), "PR-SAT-2026-001");
  assert.equal(renderDocumentCode(configuration, context, 1234n), "PR-SAT-2026-1234");
  assert.throws(() => codeTemplate(configuration, { ...context, department: "Tanımsız" }), AppError);
  for (const sequence of [0n, maximumCodeSequence + 1n]) assert.throws(() => renderDocumentCode(configuration, context, sequence), AppError);
});
test("manual code policy distinguishes document permission from system administration and reason", () => {
  const configuration = codeConfigurationSchema.parse({ segments: [{ kind: "SEQUENCE", width: 3 }], manualPolicy: "ADMIN_ONLY", requireManualReason: true });
  assert.throws(() => assertManualCodeAllowed(configuration, false, "Gerekçe"), (error: unknown) => error instanceof AppError && error.code === "DOCUMENT_NUMBER_OVERRIDE_FORBIDDEN");
  assert.throws(() => assertManualCodeAllowed(configuration, true, " "), (error: unknown) => error instanceof AppError && error.code === "DOCUMENT_NUMBER_REASON_REQUIRED");
  assert.doesNotThrow(() => assertManualCodeAllowed(configuration, true, "Eski envanter numarası"));
  assert.throws(() => assertManualCodeAllowed({ ...configuration, manualPolicy: "DISALLOW" }, true, "Gerekçe"), AppError);
});
