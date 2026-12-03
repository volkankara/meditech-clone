import { createHash } from "node:crypto";
import { z } from "zod";
import { documentCursor, parseDocumentCursor } from "./search-query.js";

export const queueQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  after: z.string().max(2048).optional(), q: z.string().trim().max(200).optional(),
  space: z.string().uuid().optional(), paged: z.literal("1").optional(),
}).strict();
export type QueueQuery = z.infer<typeof queueQuery>;
export function queueFingerprint(kind: "intake" | "jobs", userId: string, space: string | undefined, query: QueueQuery) {
  return createHash("sha256").update(JSON.stringify({ kind, userId, space, q: query.q ?? "", size: query.paged ? 30 : 100 })).digest("hex");
}
export { documentCursor as queueCursor, parseDocumentCursor as parseQueueCursor };
