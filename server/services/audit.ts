import type { FastifyRequest } from "fastify";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

export type AuditEvent = {
  action: string;
  objectType: string;
  objectId?: string | null;
  objectName?: string | null;
  spaceId?: string | null;
  userId?: string | null;
  outcome?: "SUCCESS" | "DENIED" | "FAILED";
  metadata?: Prisma.InputJsonValue;
};

export async function writeAudit(request: FastifyRequest, event: AuditEvent) {
  return prisma.activityLog.create({
    data: {
      userId: event.userId === undefined ? request.auth?.userId : event.userId,
      spaceId: event.spaceId,
      action: event.action,
      objectType: event.objectType,
      objectId: event.objectId,
      objectName: event.objectName,
      outcome: event.outcome ?? "SUCCESS",
      ipAddress: request.ip,
      requestId: request.id,
      metadata: event.metadata,
    },
  });
}
