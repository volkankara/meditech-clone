import assert from "node:assert/strict";
import test from "node:test";
import { classifyDocument } from "../../server/dms/classification.js";
import { hasPermission, Permission, RolePermissions } from "../../server/lib/permissions.js";

test("güçlü fatura ve sözleşme desenleri tanınır; belirsiz ve bilinmeyen metin kontrole kalır", () => {
  assert.equal(classifyDocument("Fatura no:12 KDV vergi numarası ödenecek tutar").type, "Fatura");
  assert.equal(classifyDocument("Fatura no:12 KDV vergi numarası ödenecek tutar").confidence, 95);
  assert.equal(classifyDocument("Sözleşme taraflar fesih cezai şart").type, "Sözleşme");
  assert.equal(classifyDocument("Sözleşme taraflar fatura no KDV").confidence, 55);
  assert.equal(classifyDocument("Merhaba dünya").type, "Diğer");
  assert.equal(classifyDocument("Merhaba dünya").confidence, 0);
});

test("onaylayan rolü yalnız görüntüleme, indirme ve belge onayı verir; içerik yöneticisi onayı kapsar", () => {
  assert.equal(hasPermission(RolePermissions.REVIEWER, Permission.APPROVE), true);
  assert.equal(hasPermission(RolePermissions.REVIEWER, Permission.EDIT), false);
  assert.equal(hasPermission(RolePermissions.REVIEWER, Permission.UPLOAD), false);
  assert.equal(hasPermission(RolePermissions.EDITOR, Permission.APPROVE), false);
  assert.equal(hasPermission(RolePermissions.MANAGER, Permission.APPROVE), true);
  assert.equal(hasPermission(RolePermissions.OWNER, Permission.APPROVE), true);
});
