import { createHash } from "node:crypto";
import type { Document, DocumentVersion, StorageOperation } from "@prisma/client";
import { z } from "zod";
import { AppError } from "../lib/errors.js";

const hash = z.string().regex(/^[0-9a-f]{64}$/);
const bytes = z.string().regex(/^(0|[1-9]\d*)$/);
export const storageCommitSnapshotSchema = z.object({
  format: z.literal("FILEHUB_STORAGE_COMMIT_V1"),
  operation: z.object({ id: z.string().uuid(), documentId: z.string().uuid(), kind: z.enum(["PUT", "MOVE"]),
    sourceSpaceId: z.string().uuid().nullable(), targetSpaceId: z.string().uuid(), versionId: z.string().uuid().nullable(),
    bytes, expectedRevision: z.number().int().positive().nullable(), storagePathHash: hash.nullable(), sourceMountHash: hash.nullable(), targetMountHash: hash }).strict(),
  document: z.object({ id: z.string().uuid(), spaceId: z.string().uuid(), revision: z.number().int().positive(), currentVersionId: z.string().uuid() }).strict(),
  objects: z.array(z.object({ pathHash: hash, sha256: hash, size: bytes }).strict()).min(1),
}).strict();
export type StorageCommitSnapshot = z.infer<typeof storageCommitSnapshotSchema>;
export const storageReceiptUnproven = () => new AppError(409, "STORAGE_RECEIPT_UNPROVEN", "Atomik depolama işleminin teknik commit kanıtı doğrulanamadı.");
export const storageObjectFingerprint = (value: string) => createHash("sha256").update(value).digest("hex");
/** Stable content hash, not a signature; no actor identity or human activity is included. */
export function storageCommitFingerprint(value: unknown): string {
  const canonical = (item: unknown): unknown => Array.isArray(item) ? item.map(canonical) : item && typeof item === "object"
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, child]) => [key, canonical(child)])) : item;
  return storageObjectFingerprint(JSON.stringify(canonical(value)));
}
type CommitDocument = Pick<Document, "id" | "spaceId" | "revision" | "currentVersionId">;
type CommitVersion = Pick<DocumentVersion, "id" | "documentId" | "storagePath" | "sha256" | "size">;

/** Bind one journal intent to the domain state and distinct physical objects in that SAME transaction. */
export function buildStorageCommitSnapshot(operation: StorageOperation, document: CommitDocument, versions: CommitVersion[]): StorageCommitSnapshot {
  if (document.id !== operation.documentId || document.spaceId !== operation.targetSpaceId || !document.currentVersionId
    || document.revision !== (operation.expectedRevision === null ? 1 : operation.expectedRevision + 1)
    || !versions.some((version) => version.id === document.currentVersionId && version.documentId === document.id)
    || operation.bytes < 0n || !["PUT", "MOVE"].includes(operation.kind)
    || (operation.kind === "PUT" && (!operation.versionId || !operation.storagePath || document.currentVersionId !== operation.versionId || operation.sourceSpaceId !== null || operation.sourceMount !== null))
    || (operation.kind === "MOVE" && (!operation.sourceSpaceId || !operation.sourceMount || operation.versionId !== null || operation.storagePath !== null))) throw storageReceiptUnproven();
  const physical = new Map<string, { pathHash: string; sha256: string; size: string }>();
  for (const version of versions) {
    if (version.documentId !== document.id) throw storageReceiptUnproven();
    if (operation.kind === "PUT" && version.id !== operation.versionId) continue;
    if (operation.kind === "PUT" && version.storagePath !== operation.storagePath) throw storageReceiptUnproven();
    const value = { pathHash: storageObjectFingerprint(version.storagePath), sha256: version.sha256, size: version.size.toString() };
    const previous = physical.get(version.storagePath);
    if (previous && (previous.sha256 !== value.sha256 || previous.size !== value.size)) throw storageReceiptUnproven();
    physical.set(version.storagePath, value);
  }
  const objects = [...physical.values()].sort((a, b) => a.pathHash < b.pathHash ? -1 : a.pathHash > b.pathHash ? 1 : 0);
  if (objects.reduce((sum, object) => sum + BigInt(object.size), 0n) !== operation.bytes) throw storageReceiptUnproven();
  const parsed = storageCommitSnapshotSchema.safeParse({ format: "FILEHUB_STORAGE_COMMIT_V1", operation: {
    id: operation.id, documentId: operation.documentId, kind: operation.kind, sourceSpaceId: operation.sourceSpaceId, targetSpaceId: operation.targetSpaceId,
    versionId: operation.versionId, bytes: operation.bytes.toString(), expectedRevision: operation.expectedRevision,
    storagePathHash: operation.storagePath ? storageObjectFingerprint(operation.storagePath) : null,
    sourceMountHash: operation.sourceMount ? storageObjectFingerprint(operation.sourceMount) : null, targetMountHash: storageObjectFingerprint(operation.targetMount),
  }, document: { id: document.id, spaceId: document.spaceId, revision: document.revision, currentVersionId: document.currentVersionId }, objects });
  if (!parsed.success) throw storageReceiptUnproven();
  return parsed.data;
}
