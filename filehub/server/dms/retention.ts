import { z } from "zod";

// Configuration and dry-run only. This release has no physical destruction switch or executor.
export const retentionRule = z.object({
  basis: z.enum(["CREATED", "RECEIVED", "PUBLISHED", "DOCUMENT_DATE"]),
  disposition: z.enum(["REVIEW", "PERMANENT"]),
  retentionDays: z.number().int().min(1).max(36_500).nullable(),
  requiredApprovals: z.number().int().min(2).max(5),
}).strict().refine((value) => value.disposition === "PERMANENT" ? value.retentionDays === null : value.retentionDays !== null, { message: "Süresiz saklamada gün boş; inceleme politikasında süre zorunludur.", path: ["retentionDays"] });
export type RetentionRule = z.infer<typeof retentionRule>;
export const retentionPolicyInput = z.object({ name: z.string().trim().min(2).max(120), typeId: z.string().uuid(), active: z.boolean().default(false), rule: retentionRule }).strict();
export const retentionPolicyRevision = z.object({ revision: z.number().int().min(1), active: z.boolean(), rule: retentionRule }).strict();
export const retentionAssignment = z.object({ revision: z.number().int().min(1), schemaId: z.string().uuid(), reason: z.string().trim().min(3).max(1000) }).strict();
export const retentionReportQuery = z.object({ space: z.string().uuid().optional(), type: z.string().max(80).optional(), after: z.string().max(2048).optional() }).strict();
export const retentionBasisLabels: Record<RetentionRule["basis"], string> = { CREATED: "Belge oluşturma tarihi", RECEIVED: "Belge kabul tarihi", PUBLISHED: "Yayın tarihi", DOCUMENT_DATE: "Belge tarihi" };
export type RetentionState = "UNASSIGNED" | "ON_HOLD" | "TYPE_CHANGED" | "PERMANENT" | "START_MISSING" | "NOT_DUE" | "ACTIVE_DOCUMENT" | "SPACE_CLOSED" | "PROCESSING_PENDING" | "REVIEW_DUE";
export const retentionStateLabels: Record<RetentionState, string> = {
  UNASSIGNED: "Politika atanmamış", ON_HOLD: "Saklama kilidi öncelikli", TYPE_CHANGED: "Belge türü yeniden değerlendirilmeli", PERMANENT: "Süresiz saklama",
  START_MISSING: "Başlangıç tarihi eksik", NOT_DUE: "Saklama süresi dolmadı", ACTIVE_DOCUMENT: "Belge kullanımda / iş akışında", SPACE_CLOSED: "Alan kapalı", PROCESSING_PENDING: "Bekleyen dosya işlemi var", REVIEW_DUE: "İmha incelemesine aday — silinmez",
};
export function retentionStart(basis: RetentionRule["basis"], document: { createdAt: Date; receivedAt: Date | null; publishedAt: Date | null; documentDate: string }): Date | null {
  const candidate = basis === "CREATED" ? document.createdAt : basis === "RECEIVED" ? document.receivedAt : basis === "PUBLISHED" ? document.publishedAt : z.iso.date().safeParse(document.documentDate).success ? new Date(`${document.documentDate}T00:00:00.000Z`) : null;
  if (!candidate || !Number.isFinite(candidate.getTime()) || candidate.getUTCFullYear() < 1 || candidate.getUTCFullYear() > 9999) return null;
  // Calendar-day policies are UTC-normalized; assignment pins this date rather than a mutable metadata reference.
  return new Date(`${candidate.toISOString().slice(0, 10)}T00:00:00.000Z`);
}
export function assessRetention(input: { rule: RetentionRule | null; startAt: Date | null; hold: boolean; typeMatches: boolean; status: string; closed: boolean; pending: boolean }, now = new Date()) {
  const dueAt = input.rule?.disposition === "REVIEW" && input.startAt && input.rule.retentionDays !== null
    ? new Date(input.startAt.getTime() + input.rule.retentionDays * 86_400_000) : null;
  let state: RetentionState;
  if (input.hold) state = "ON_HOLD";
  else if (!input.rule) state = "UNASSIGNED";
  else if (!input.typeMatches) state = "TYPE_CHANGED";
  else if (input.rule.disposition === "PERMANENT") state = "PERMANENT";
  else if (!dueAt) state = "START_MISSING";
  else if (dueAt.getTime() > now.getTime()) state = "NOT_DUE";
  else if (input.closed) state = "SPACE_CLOSED";
  else if (input.pending) state = "PROCESSING_PENDING";
  else if (!["ARCHIVED", "CANCELLED"].includes(input.status)) state = "ACTIVE_DOCUMENT";
  else state = "REVIEW_DUE";
  return { state, label: retentionStateLabels[state], dueAt, physicalDestructionEnabled: false as const };
}
