import type { FastifyRequest } from "fastify";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { AUDIT_EXCLUDED_USERNAMES, isAuditExcludedUsername } from "../lib/privileged-system-admins.js";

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
  return createActivityAudit(auditEntry(request, event));
}

/** Shared reader policy: retain system/null actors and ordinary actors, without purging history. */
export function auditedActorVisibilityWhere(): Prisma.ActivityLogWhereInput {
  return { OR: [{ userId: null }, { user: { is: { username: { notIn: [...AUDIT_EXCLUDED_USERNAMES] } } } }] };
}

/**
 * Canonical actor lookup uses the same transaction as the mutation and audit insert.
 * Ordinary actor lookup/insert failures propagate: callers must never commit without their audit.
 * No request-supplied username, role, subject/delegator or event metadata can bypass this policy.
 */
export async function createActivityAudit(data: Prisma.ActivityLogUncheckedCreateInput, client: Prisma.TransactionClient | typeof prisma = prisma) {
  if (data.userId) {
    const actor = await client.user.findUnique({ where: { id: data.userId }, select: { username: true } });
    if (isAuditExcludedUsername(actor?.username)) return null;
  }
  return client.activityLog.create({ data });
}
