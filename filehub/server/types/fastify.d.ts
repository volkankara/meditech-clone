import type { UserRole } from "@prisma/client";

declare module "fastify" {
  interface FastifyRequest {
    auth: {
      sessionId: string;
      userId: string;
      username: string;
      displayName: string;
      role: UserRole;
      mustChangePassword: boolean;
      csrfTokenHash: string;
      passwordChangedAt: Date;
      reauthenticatedAt: Date | null;
    } | null;
    /** Yetki motorunun ret nedeni; onResponse denetim kaydına (REQUEST_DENIED) yazılır. */
    accessDenial: { documentId: string; action: string; reason: string } | null;
  }
}

export {};
