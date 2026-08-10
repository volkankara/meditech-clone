import assert from "node:assert/strict";
import test from "node:test";
import { hasPermission, Permission, RolePermissions, toNextcloudPermissions } from "../../server/lib/permissions.js";

test("roller açık permission bitlerine dönüşür", () => {
  assert.equal(hasPermission(RolePermissions.VIEWER, Permission.DOWNLOAD), true);
  assert.equal(hasPermission(RolePermissions.VIEWER, Permission.UPLOAD), false);
  assert.equal(hasPermission(RolePermissions.EDITOR, Permission.DELETE), true);
  assert.equal(hasPermission(RolePermissions.EDITOR, Permission.MANAGE), false);
  assert.equal(hasPermission(RolePermissions.MANAGER, Permission.MANAGE), true);
});

test("portal izinleri Nextcloud'un en dar kapsayıcı bitlerine çevrilir", () => {
  assert.equal(toNextcloudPermissions(RolePermissions.VIEWER), 1);
  assert.equal(toNextcloudPermissions(RolePermissions.CONTRIBUTOR), 7);
  assert.equal(toNextcloudPermissions(RolePermissions.EDITOR), 15);
  assert.equal(toNextcloudPermissions(RolePermissions.MANAGER), 31);
});

