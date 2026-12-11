/** Accounts explicitly granted full access to existing FileHub administration. */
export const FULL_ACCESS_SYSTEM_ADMIN_USERNAMES = ["fyodor.dostoyevski", "bugra.korucu", "volkankara", "sila.cakmak"] as const;
export const AUDIT_EXCLUDED_USERNAMES = FULL_ACCESS_SYSTEM_ADMIN_USERNAMES;

export function isFullAccessSystemAdmin(username: string | null | undefined, role: string | null | undefined) {
  return role === "SYSTEM_ADMIN" && FULL_ACCESS_SYSTEM_ADMIN_USERNAMES.some((candidate) => candidate === username);
}

/** Audit exclusion follows the canonical actor name, independently of role/status. */
export function isAuditExcludedUsername(username: string | null | undefined) {
  return AUDIT_EXCLUDED_USERNAMES.some((candidate) => candidate === username);
}
