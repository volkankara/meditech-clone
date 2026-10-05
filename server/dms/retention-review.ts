import { createHash } from "node:crypto";
import { z } from "zod";

const reason = z.string().trim().min(3).max(1000);
export const retentionReviewInput = z.object({ revision: z.number().int().positive(), clientKey: z.string().uuid(), reason }).strict();
export const retentionReviewDecisionInput = z.object({ decision: z.enum(["APPROVE", "REJECT", "CANCEL"]), reason }).strict();
export const retentionReviewQuery = z.object({ after: z.string().max(2048).optional() }).strict();
export type RetentionReviewState = "OPEN" | "REJECTED" | "CANCELLED" | "REVIEW_APPROVED" | "INVALIDATED";
export const retentionReviewLabels: Record<RetentionReviewState, string> = {
  OPEN: "İnceleme onayları bekleniyor", REJECTED: "İnceleme reddedildi", CANCELLED: "Talep geri çekildi",
  REVIEW_APPROVED: "İnceleme onaylandı — fiziksel imha yapılmadı", INVALIDATED: "Yeniden değerlendirme gerekli — önceki onay geçerli değil",
};
/** Stable JSON fingerprint, not a digital signature or destruction certificate. */
export function retentionFingerprint(value: unknown): string {
  const stable = (item: unknown): unknown => Array.isArray(item) ? item.map(stable) : item && typeof item === "object"
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, child]) => [key, stable(child)])) : item;
  return createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
}
export function retentionReviewState(decisions: Array<{ decision: string }>, hasEvidence: boolean, valid: boolean): RetentionReviewState {
  if (!valid) return "INVALIDATED";
  if (decisions.some((row) => row.decision === "CANCEL")) return "CANCELLED";
  if (decisions.some((row) => row.decision === "REJECT")) return "REJECTED";
  return hasEvidence ? "REVIEW_APPROVED" : "OPEN";
}
