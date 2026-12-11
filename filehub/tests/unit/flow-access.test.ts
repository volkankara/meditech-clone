import test from 'node:test';
import assert from 'node:assert/strict';
import { flowGrants, flowPermissionSql } from '../../server/access/flow-access.js';
import { canSee, findGrant, type DocumentContext, type Subject } from '../../server/access/policy.js';

const doc: DocumentContext = {
  id: 'belge',
  spaceId: 'alan',
  createdById: 'sahip',
  assigneeId: null,
  status: 'DRAFT',
  confidentiality: 'CONFIDENTIAL',
  unitId: null,
  unitPath: [],
  governed: false,
  hold: false,
  closedSpace: false,
  deleted: false,
};
const user = (mode: 'VIEW' | 'EDIT', clearance = 4): Subject => ({
  userId: 'uye',
  isSystemAdmin: false,
  grants: flowGrants({ id: 'akis', position: 1, mode, clearance }, doc.id),
  denials: [],
});
test('Görüntüleme yalnız etkin belgeye uygulanır, düzenleme, indirme veya alt yetki verme içermez', () => {
  const viewer = user('VIEW');
  assert(canSee(viewer, doc).allowed);
  assert(!canSee(viewer, { ...doc, id: 'baska' }).allowed);
  for (const p of [
    'document.edit',
    'document.download',
    'document.manage_access',
    'document.view_history',
  ] as const)
    assert.equal(findGrant(viewer, doc, p), null);
  assert(!canSee(user('VIEW', 2), doc).allowed);
  assert(findGrant(user('EDIT'), doc, 'document.edit'));
});
test('Açık ret kuralı geçici düzenleme yetkisinden önce gelir, dizin yoksa listede erişim kurulmaz', () => {
  const editor = user('EDIT');
  editor.denials = [{ scope: 'ORGANIZATION', unitIds: null, permission: 'document.edit' }];
  assert.equal(findGrant(editor, doc, 'document.edit'), null);
  assert.equal(flowPermissionSql(undefined, 'document.view').sql, 'FALSE');
  assert.equal(
    flowPermissionSql({ tenant: 'kurum', keys: ['birim'] }, 'document.manage_access').sql,
    'FALSE',
  );
});
