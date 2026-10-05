import type { FastifyRequest } from "fastify";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

export type AuditEvent = {
  action: string;
  objectType?: string;
  objectId?: string | null;
  objectName?: string | null;
  spaceId?: string | null;
  userId?: string | null;
  outcome?: "SUCCESS" | "DENIED" | "FAILED";
  metadata?: Prisma.InputJsonValue;
  /** Belge denetim izi: işlemi yapanın rolü, belge sürümü, durum geçişi, gerekçe ve vekalet. */
  actorRole?: string | null;
  documentVersion?: number | null;
  previousStatus?: string | null;
  nextStatus?: string | null;
  reason?: string | null;
  onBehalfOfUserId?: string | null;
};

/** Denetim kaydı girdisi; ActivityLog yalnız eklenebilir (UPDATE/DELETE veritabanı tetikleyicisiyle engellidir). */
/** Denetim kaydı için istekten alınan bağlam; seed betikleri gibi istek dışı çağrılar sabit bir bağlam verebilir. */
export type AuditRequestContext = Pick<FastifyRequest, "ip" | "id" | "auth">;

export function auditEntry(request: AuditRequestContext, event: AuditEvent): Prisma.ActivityLogUncheckedCreateInput {
  return {
    userId: event.userId === undefined ? request.auth?.userId : event.userId,
    spaceId: event.spaceId ?? undefined,
    action: event.action,
    objectType: event.objectType ?? "document",
    objectId: event.objectId ?? undefined,
    objectName: event.objectName ?? undefined,
    outcome: event.outcome ?? "SUCCESS",
    ipAddress: request.ip,
    requestId: request.id,
    metadata: event.metadata,
    actorRole: event.actorRole ?? undefined,
    documentVersion: event.documentVersion ?? undefined,
    previousStatus: event.previousStatus ?? undefined,
    nextStatus: event.nextStatus ?? undefined,
    reason: event.reason ? event.reason.slice(0, 1000) : undefined,
    onBehalfOfUserId: event.onBehalfOfUserId ?? undefined,
  };
}

export async function writeAudit(request: FastifyRequest, event: AuditEvent & { objectType: string }) {
  return prisma.activityLog.create({ data: auditEntry(request, event) });
}
