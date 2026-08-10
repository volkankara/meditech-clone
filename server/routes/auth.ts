import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { randomToken, sha256 } from "../lib/crypto.js";
import { prisma } from "../lib/prisma.js";
import { authenticateUser, clearSessionCookie, createSession, requireAuth, requireCsrf, setSessionCookie } from "../services/auth.js";

const loginSchema = z.object({
  username: z.string().min(2).max(64),
  password: z.string().min(8).max(256),
}).strict();

export async function authRoutes(app: FastifyInstance, config: AppConfig) {
  app.post("/api/auth/login", {
    config: { rateLimit: { max: 10, timeWindow: "15 minutes" } },
  }, async (request, reply) => {
    const body = loginSchema.parse(request.body);
    const user = await authenticateUser(body.username, body.password, request.ip);
    const { token, csrfToken, expiresAt } = await createSession(user.id, request, config);
    setSessionCookie(reply, config, token, expiresAt);
    await prisma.activityLog.create({
      data: {
        userId: user.id,
        action: "USER_LOGIN",
        objectType: "session",
        ipAddress: request.ip,
        requestId: request.id,
      },
    });
    return {
      user: { id: user.id, username: user.username, displayName: user.displayName, role: user.role },
      csrfToken,
      expiresAt: expiresAt.toISOString(),
    };
  });

  app.post("/api/auth/logout", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    await prisma.session.update({ where: { id: request.auth!.sessionId }, data: { revokedAt: new Date() } });
    clearSessionCookie(reply, config);
    return reply.code(204).send();
  });

  app.get("/api/auth/csrf", { preHandler: [requireAuth] }, async (request) => {
    const csrfToken = randomToken();
    await prisma.session.update({
      where: { id: request.auth!.sessionId },
      data: { csrfTokenHash: sha256(csrfToken), lastSeenAt: new Date() },
    });
    request.auth!.csrfTokenHash = sha256(csrfToken);
    return { csrfToken };
  });

  app.get("/api/me", { preHandler: [requireAuth] }, async (request) => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: request.auth!.userId },
      select: { id: true, username: true, email: true, displayName: true, role: true, quotaBytes: true, createdAt: true },
    });
    return { ...user, quotaBytes: user.quotaBytes.toString() };
  });
}
