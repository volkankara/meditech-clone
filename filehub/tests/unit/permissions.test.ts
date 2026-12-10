import assert from "node:assert/strict";
import test from "node:test";
import { hasPermission, Permission, RolePermissions, toNextcloudPermissions } from "../../server/lib/permissions.js";

test("roller açık permission bitlerine dönüşür", () => {
  assert.equal(hasPermission(RolePermissions.VIEWER, Permission.DOWNLOAD), true);
  assert.equal(hasPermission(RolePermissions.VIEWER, Permission.UPLOAD), false);
  assert.equal(hasPermission(RolePermissions.CONTRIBUTOR, Permission.EDIT), false);
  assert.equal(hasPermission(RolePermissions.EDITOR, Permission.DELETE), true);
  assert.equal(hasPermission(RolePermissions.EDITOR, Permission.SHARE), false);
  assert.equal(hasPermission(RolePermissions.MANAGER, Permission.SHARE), true);
  assert.equal(RolePermissions.OWNER, RolePermissions.MANAGER);
});

test("portal izinleri Nextcloud'un en dar kapsayıcı bitlerine çevrilir", () => {
  assert.equal(toNextcloudPermissions(RolePermissions.VIEWER), 1);
  assert.equal(toNextcloudPermissions(RolePermissions.CONTRIBUTOR), 5);
  assert.equal(toNextcloudPermissions(RolePermissions.EDITOR), 15);
  assert.equal(toNextcloudPermissions(RolePermissions.MANAGER), 31);
});
