import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { defaultNotificationPreferences, expiryReminderWindow, notificationPayload, notificationPreferenceKey, notificationPreferences, notificationQuery, workflowTaskNotification } from "../../server/dms/notifications.js";

test("notification payload rejects document content, unknown events, unbounded recipients and malformed IDs", () => {
  const input = { documentId: randomUUID(), kind: "ASSIGNED", recipientIds: [randomUUID()] };
  assert.deepEqual(notificationPayload.parse(input), input);
  for (const extra of [{ title: "secret" }, { reason: "secret" }, { kind: "UNKNOWN" }, { recipientIds: Array.from({ length: 4 }, randomUUID) }, { documentId: "invalid" }]) {
    assert.equal(notificationPayload.safeParse({ ...input, ...extra }).success, false);
  }
});
test("expiry reminder uses a seven-calendar-day UTC window, including month/year boundaries", () => {
  assert.deepEqual(expiryReminderWindow(new Date("2026-12-29T23:59:59Z")), { today: "2026-12-29", through: "2027-01-05" });
  assert.deepEqual(expiryReminderWindow(new Date("2028-02-26T00:00:00Z")), { today: "2028-02-26", through: "2028-03-04" });
});
test("notification preferences are per category and strictly boolean; querying never accepts a target user", () => {
  assert.equal(notificationPreferenceKey("PROCESSING_FAILED"), "processingEnabled");
  assert.equal(notificationPreferenceKey("EXPIRY_APPROACHING"), "remindersEnabled");
  assert.equal(notificationPreferenceKey("APPROVED"), "workflowEnabled");
  assert.deepEqual(notificationPreferences.parse(defaultNotificationPreferences), defaultNotificationPreferences);
  assert.equal(notificationPreferences.safeParse({ ...defaultNotificationPreferences, workflowEnabled: "true" }).success, false);
  assert.equal(notificationQuery.safeParse({ userId: randomUUID() }).success, false);
  assert.equal(notificationQuery.safeParse({ unread: "yes" }).success, false);
});
test("workflow notifications follow existing step statuses instead of a parallel workflow engine", () => {
  assert.deepEqual(workflowTaskNotification("REVIEW"), { kind: "REVIEW_REQUESTED", taskAction: "review" });
  assert.deepEqual(workflowTaskNotification("CONTROL_PENDING"), { kind: "CONTROL_REQUESTED", taskAction: "control" });
  assert.deepEqual(workflowTaskNotification("APPROVAL_PENDING"), { kind: "APPROVAL_REQUESTED", taskAction: "approve" });
  for (const status of ["DRAFT", "APPROVED", "RETURNED", "ARCHIVED", "CANCELLED"] as const) assert.equal(workflowTaskNotification(status), null);
});
