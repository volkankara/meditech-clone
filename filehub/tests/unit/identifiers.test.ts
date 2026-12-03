import assert from "node:assert/strict";
import test from "node:test";
import { normalizeIdentifier } from "../../server/lib/identifiers.js";

test("kullanıcı adı ve e-posta Unicode/case varyasyonlarını kararlı normalize eder", () => {
  assert.equal(normalizeIdentifier("  AYSE.YILMAZ  "), "ayse.yilmaz");
  assert.equal(normalizeIdentifier("İPEK.KAYA"), "ipek.kaya");
  assert.equal(normalizeIdentifier("USER@BURAY.COM"), "user@buray.com");
  assert.equal(normalizeIdentifier("ＡＤＭＩＮ"), "admin");
});
