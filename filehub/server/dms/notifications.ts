import { z } from "zod";
import type { DocumentStatusValue } from "../access/catalog.js";

export const notificationKind = z.enum(["ASSIGNED", "TASK_ASSIGNED", "READ_REQUESTED", "REVIEW_REQUESTED", "CONTROL_REQUESTED", "APPROVAL_REQUESTED", "APPROVED", "RETURNED", "REJECTED", "PROCESSING_FAILED", "EXPIRY_APPROACHING"]);
export const notificationPayload = z.object({
  documentId: z.string().uuid(), kind: notificationKind,
  recipientIds: z.array(z.string().uuid()).max(3).optional(),
  actorId: z.string().uuid().optional(),
  taskAction: z.enum(["review", "control", "approve"]).optional(),
  expectedExpiry: z.iso.date().optional(),
  expectedVersionId: z.string().uuid().optional(),
  expectedTaskBatchId: z.string().uuid().optional(),
}).strict();
export type NotificationPayload = z.infer<typeof notificationPayload>;
export type NotificationKind = z.infer<typeof notificationKind>;
export const notificationPreferences = z.object({ workflowEnabled: z.boolean(), processingEnabled: z.boolean(), remindersEnabled: z.boolean() }).strict();
export const defaultNotificationPreferences = { workflowEnabled: true, processingEnabled: true, remindersEnabled: true };
// Notification timing only: this does not define retention or authorize destruction.
export const expiryReminderDays = 7;
export function expiryReminderWindow(now: Date) {
  return { today: now.toISOString().slice(0, 10), through: new Date(now.getTime() + expiryReminderDays * 86_400_000).toISOString().slice(0, 10) };
}
export const notificationQuery = z.object({ after: z.string().max(2048).optional(), unread: z.enum(["0", "1"]).default("0") }).strict();

export function notificationPreferenceKey(kind: NotificationKind) {
  return kind === "PROCESSING_FAILED" ? "processingEnabled" : kind === "EXPIRY_APPROACHING" ? "remindersEnabled" : "workflowEnabled";
}
export function workflowTaskNotification(status: DocumentStatusValue) {
  if (status === "REVIEW") return { kind: "REVIEW_REQUESTED", taskAction: "review" } as const;
  if (status === "CONTROL_PENDING") return { kind: "CONTROL_REQUESTED", taskAction: "control" } as const;
  if (status === "APPROVAL_PENDING") return { kind: "APPROVAL_REQUESTED", taskAction: "approve" } as const;
  return null;
}
export const notificationLabels: Record<NotificationKind, string> = {
  READ_REQUESTED: "Yayımlanmış sürüm için okuma teyidiniz bekleniyor",
  TASK_ASSIGNED: "Çoklu belge görevi size atandı",
  ASSIGNED: "Belge görevi size atandı", REVIEW_REQUESTED: "Belge inceleme bekliyor", CONTROL_REQUESTED: "Belge kontrol bekliyor",
  APPROVAL_REQUESTED: "Belge onay bekliyor", APPROVED: "Belge onaylandı", RETURNED: "Belge iade edildi", REJECTED: "Belge reddedildi",
  PROCESSING_FAILED: "Belge işlenemedi", EXPIRY_APPROACHING: "Belgenin geçerlilik süresi yaklaşıyor",
};
