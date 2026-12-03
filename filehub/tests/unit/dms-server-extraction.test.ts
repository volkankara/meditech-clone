import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { extractServerText } from "../../server/dms/server-extraction.js";

test("server extraction preserves UTF-8 and page boundaries", async () => {
  const result = await extractServerText(Buffer.from("İSTANBUL\fİkinci sayfa"), "text/plain", "public/processors/lang");
  assert.equal(result.pages.length, 2);
  assert.equal(result.pages[0].text, "İSTANBUL");
  assert.equal(result.pages[1].number, 2);
});

test("server extracts digital PDF and Word without browser", async () => {
  const pdf = await extractServerText(await readFile("tests/fixtures/pilot-digital.pdf"), "application/pdf", "public/processors/lang");
  assert.equal(pdf.pages.length, 3);
  assert.match(pdf.pages.map((page) => page.text).join("\n"), /TEST-500/);
  const word = await extractServerText(await readFile("tests/fixtures/pilot.docx"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "public/processors/lang");
  assert.ok(word.pages[0].text.length > 10);
});

test("server OCR reads Turkish certificate using local traineddata", { timeout: 60_000 }, async () => {
  const result = await extractServerText(await readFile("tests/fixtures/sertifika.png"), "image/png", "public/processors/lang");
  assert.match(result.pages[0].text.toLocaleLowerCase("tr-TR"), /sertifika|sertifikası/);
  assert.ok(result.pages[0].confidence !== null);
});
