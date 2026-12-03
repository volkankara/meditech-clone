import assert from "node:assert/strict";
import test from "node:test";
import { assertAllowedFilename, encodeDavPath, normalizeRelativePath, UnsafePathError } from "../../server/lib/path.js";

test("güvenli göreli yolu normalize ve segment bazında encode eder", () => {
  assert.equal(normalizeRelativePath(""), "");
  assert.equal(normalizeRelativePath("/Proje A/Çizimler/"), "Proje A/Çizimler");
  assert.equal(encodeDavPath("Proje A/Çizimler"), "Proje%20A/%C3%87izimler");
});

test("path traversal ve platform ayraçlarını reddeder", () => {
  for (const value of ["../etc/passwd", "Proje/../../secret", "C:\\Windows\\system32", "a\0b"]) {
    assert.throws(() => normalizeRelativePath(value), UnsafePathError);
  }
});

test("çalıştırılabilir dosya türlerini engeller, teknik dosyalara izin verir", () => {
  for (const value of ["payload.exe", "script.SH", "shell.php"]) {
    assert.throws(() => assertAllowedFilename(value), UnsafePathError);
  }
  for (const value of ["plan.dwg", "kesit.dxf", "metraj.xlsx", "proje.zip"]) {
    assert.doesNotThrow(() => assertAllowedFilename(value));
  }
});
