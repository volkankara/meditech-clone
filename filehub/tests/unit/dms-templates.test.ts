import assert from "node:assert/strict";
import test from "node:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { parseDocumentMetadata, metadataFromDocument } from "../../server/dms/domain.js";
import { formRulesSchema, validateCommonFields } from "../../server/dms/form-rules.js";
import { inspectTemplate, renderTemplate, validateTemplateBindings } from "../../server/dms/templates.js";
import { fieldDefinitionsSchema } from "../../server/dms/dynamic-metadata.js";
import { templateDocx } from "../fixtures/template-docx.js";

test("Word placeholders split by formatting runs are filled without losing tables, headers or binary assets", () => {
  const files = unzipSync(templateDocx('<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>{{fir</w:t></w:r><w:r><w:t>ma}} / {{firma}}</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>{{numara}}</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'));
  files["word/header1.xml"] = strToU8('<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>{{firma}}</w:t></w:r></w:p></w:hdr>');
  files["word/media/logo.png"] = new Uint8Array([1, 2, 3, 4]);
  const bytes = Buffer.from(zipSync(files));
  assert.deepEqual(inspectTemplate(bytes), ["firma", "numara"]);
  const result = unzipSync(renderTemplate(bytes, { firma: "company", numara: "number" }, parseDocumentMetadata({ title: "Yazı", type: "Giden evrak", company: 'A&B <Şirket> "Özel"\nİkinci satır', number: "BRY-2026-000001" })));
  const xml = strFromU8(result["word/document.xml"]);
  assert.ok(xml.includes("<w:b/>") && xml.includes("<w:tbl>") && xml.includes("BRY-2026-000001"));
  assert.ok(xml.includes("A&amp;B &lt;Şirket&gt; &quot;Özel&quot;") && xml.includes("<w:br/>"));
  assert.ok(!xml.includes("{{") && !strFromU8(result["word/header1.xml"]).includes("{{"));
  assert.deepEqual(result["word/media/logo.png"], files["word/media/logo.png"]);
});

test("template bindings reject missing, extra and foreign-type fields; empty optional values and repeated tokens render", () => {
  const fields = fieldDefinitionsSchema.parse([{ key: "subject", label: "Konu", kind: "TEXT" }]);
  assert.throws(() => validateTemplateBindings(["firma"], {}, fields));
  assert.throws(() => validateTemplateBindings(["firma"], { firma: "dynamic.private" }, fields));
  assert.throws(() => validateTemplateBindings([], { firma: "company" }, fields));
  assert.throws(() => validateTemplateBindings(["constructor"], {}, fields));
  const bindings = validateTemplateBindings(["firma", "numara", "konu"], { firma: "company", numara: "number", konu: "dynamic.subject" }, fields);
  const rendered = unzipSync(renderTemplate(templateDocx(), bindings, parseDocumentMetadata({ title: "x", type: "Diğer" })));
  assert.ok(!strFromU8(rendered["word/document.xml"]).includes("{{"));
  assert.throws(() => renderTemplate(templateDocx(), {}, parseDocumentMetadata({ title: "x", type: "Diğer" })));
});

test("malformed Word packages and macro-bearing templates are rejected", () => {
  assert.throws(() => inspectTemplate(Buffer.from("invalid")));
  const files = unzipSync(templateDocx()); files["word/vbaProject.bin"] = new Uint8Array([1]);
  assert.throws(() => inspectTemplate(Buffer.from(zipSync(files))));
});

test("a small compressed template cannot expand repeated user text into an unbounded document", () => {
  const file = templateDocx(`<w:p><w:r><w:t>${"{{body}}".repeat(1000)}</w:t></w:r></w:p>`);
  const metadata = parseDocumentMetadata({ title: "x", type: "Diğer", notes: "&".repeat(4000) });
  assert.throws(() => renderTemplate(file, { body: "notes" }, metadata), /çok fazla tekrar|çok büyük/);
});

test("common form rules require visible values, reject impossible configurations and preserve hidden historical values", () => {
  assert.throws(() => formRulesSchema.parse({ expiry: { visible: false, required: true } }));
  assert.throws(() => formRulesSchema.parse({ confidentiality: { visible: false } }));
  const rules = formRulesSchema.parse({ company: { visible: true, required: true }, expiry: { visible: false } });
  assert.throws(() => validateCommonFields({ company: " " }, rules));
  const record = { company: "Buray", expiry: "2030-01-01" };
  validateCommonFields(record, rules); assert.equal(record.expiry, "2030-01-01");
});

test("external identifiers survive metadata snapshots while legacy snapshots retain their original internal number", () => {
  const legacy = metadataFromDocument({ title: "Eski", number: "OLD-17", type: "Diğer", project: "", company: "", documentDate: "", expiry: "", confidentiality: "INTERNAL", tags: "", notes: "" });
  assert.equal(legacy.number, "OLD-17"); assert.equal(legacy.externalNumber, "");
  const updated = metadataFromDocument({ ...legacy, externalNumber: "KRM-42", externalIssuer: "Kurum" });
  assert.equal(updated.number, "OLD-17"); assert.equal(updated.externalNumber, "KRM-42");
});
