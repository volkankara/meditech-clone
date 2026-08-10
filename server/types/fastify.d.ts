import type { UserRole } from "@prisma/client";

declare module "fastify" {
  interface FastifyRequest {
    auth: {
      sessionId: string;
      userId: string;
      username: string;
      displayName: string;
      role: UserRole;
      csrfTokenHash: string;
    } | null;
  }
}

export {};

