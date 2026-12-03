import { createHash } from "node:crypto";
import { z } from "zod";
import { normalizeSearchText } from "./domain.js";
import { documentCursor, parseDocumentCursor } from "./search-query.js";

export const relationQuery = z.object({ after: z.string().min(1).max(2048).optional() }).strict();
export const relationCandidateQuery = relationQuery.extend({ q: z.string().trim().min(2).max(100) });
export function relationFingerprint(kind: "relations" | "candidates", userId: string, documentId: string, q = "") {
  return createHash("sha256").update(JSON.stringify({ kind, userId, documentId, q: normalizeSearchText(q).trim() })).digest("hex");
}
/** Old UUID clients remain supported, but every anchor is rechecked against the authorized current query. */
export function parseRelationCursor(value: string, fingerprint: string) {
  const legacy = z.string().uuid().safeParse(value);
  return legacy.success ? { id: legacy.data, at: null } : parseDocumentCursor(value, fingerprint);
}
export { documentCursor as relationCursor };
