import { z } from "zod";
import { isReservedDocumentPath } from "./storage.js";

export const archiveEntryLimit = 100_000;
const entry = z.object({
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  path: z.string().min(1).max(2048).refine((value) => {
    try { return isReservedDocumentPath(value) && value.split("/").length === 3; } catch { return false; }
  }),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  size: z.string().max(16).regex(/^(0|[1-9][0-9]*)$/).refine((value) => /^[0-9]{1,16}$/.test(value) && BigInt(value) <= BigInt(Number.MAX_SAFE_INTEGER)),
}).strict();
export const archiveManifestSchema = z.object({ version: z.literal(1), entries: z.array(entry).max(archiveEntryLimit) }).strict().superRefine((value, context) => {
  if (new Set(value.entries.map((item) => item.path)).size !== value.entries.length) context.addIssue({ code: "custom", message: "Duplicate archive path" });
  if (value.entries.some((item) => item.path.split("/")[1] !== item.documentId)) context.addIssue({ code: "custom", message: "Archive document path mismatch" });
});
export type ArchiveDocumentManifest = z.infer<typeof archiveManifestSchema>;

/** Never serialize the server-only paths/document IDs through the core archive list. */
export function archivePublicView<T extends { dmsManifest: unknown; sizeBytes: bigint | null; status?: string }>(job: T) {
  const { dmsManifest: _privateManifest, sizeBytes, ...publicJob } = job;
  return { ...publicJob, sizeBytes: sizeBytes?.toString() ?? null, requiresRebuild: job.status === "READY" && _privateManifest == null };
}
