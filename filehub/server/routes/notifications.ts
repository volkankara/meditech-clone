import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defaultNotificationPreferences, notificationPreferences, notificationQuery } from "../dms/notifications.js";
import { prisma } from "../lib/prisma.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import { listNotifications, markNotificationRead } from "../services/notifications.js";
import { qualityDeadlines } from "../services/quality-deadlines.js";

export async function notificationRoutes(app: FastifyInstance) {
  app.get("/api/notifications", { preHandler: [requireAuth] }, async (request) => {
    const query = notificationQuery.parse(request.query);
    const actor = request.auth!.userId;
    const [page, deadlines] = await Promise.all([listNotifications(actor, query.unread === "1", query.after), qualityDeadlines(actor)]);
    return deadlines.length ? { ...page, qualityCount: deadlines.length } : page;
  });
  app.post("/api/notifications/:id/read", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return markNotificationRead(request.auth!.userId, id);
  });
  app.get("/api/notifications/preferences", { preHandler: [requireAuth] }, async (request) => {
    const stored = await prisma.notificationPreference.findUnique({ where: { userId: request.auth!.userId } });
    return stored ? notificationPreferences.parse({ workflowEnabled: stored.workflowEnabled, processingEnabled: stored.processingEnabled, remindersEnabled: stored.remindersEnabled }) : defaultNotificationPreferences;
  });
  app.patch("/api/notifications/preferences", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const data = notificationPreferences.parse(request.body);
    const userId = request.auth!.userId;
    await prisma.$transaction(async (tx) => {
      await tx.notificationPreference.upsert({ where: { userId }, create: { userId, ...data }, update: data });
      await createActivityAudit(auditEntry(request, { action: "NOTIFICATION_PREFERENCES_UPDATED", objectType: "user", objectId: userId, metadata: data }), tx);
    });
    return data;
  });
}
