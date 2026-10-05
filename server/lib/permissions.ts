export const Permission = {
  VIEW: 1 << 0,
  DOWNLOAD: 1 << 1,
  UPLOAD: 1 << 2,
  EDIT: 1 << 3,
  DELETE: 1 << 4,
  SHARE: 1 << 5,
  APPROVE: 1 << 6,
} as const;

export type PermissionName = keyof typeof Permission;

export const RolePermissions = {
  VIEWER: Permission.VIEW | Permission.DOWNLOAD,
  CONTRIBUTOR: Permission.VIEW | Permission.DOWNLOAD | Permission.UPLOAD,
  EDITOR: Permission.VIEW | Permission.DOWNLOAD | Permission.UPLOAD | Permission.EDIT | Permission.DELETE,
  REVIEWER: Permission.VIEW | Permission.DOWNLOAD | Permission.APPROVE,
  MANAGER: Object.values(Permission).reduce((sum, value) => sum | value, 0),
  OWNER: Object.values(Permission).reduce((sum, value) => sum | value, 0),
} as const;

export function hasPermission(granted: number, required: number): boolean {
  return (granted & required) === required;
}

export function permissionNames(granted: number): PermissionName[] {
  return (Object.entries(Permission) as Array<[PermissionName, number]>)
    .filter(([, bit]) => hasPermission(granted, bit))
    .map(([name]) => name);
}

export function toNextcloudPermissions(granted: number): number {
  const read = hasPermission(granted, Permission.VIEW) ? 1 : 0;
  const update = hasPermission(granted, Permission.EDIT) ? 2 : 0;
  const create = hasPermission(granted, Permission.UPLOAD) ? 4 : 0;
  const remove = hasPermission(granted, Permission.DELETE) ? 8 : 0;
  const share = hasPermission(granted, Permission.SHARE) ? 16 : 0;
  return read | update | create | remove | share;
}
