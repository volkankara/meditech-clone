import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { devLoginHint, type AppConfig } from "../config.js";
import { hashPassword, randomToken, sha256, verifyPassword } from "../lib/crypto.js";
import { AppError, notFound } from "../lib/errors.js";
import { securePasswordSchema } from "../lib/validation.js";
import { prisma } from "../lib/prisma.js";
import { authenticateUser, clearSessionCookie, createSession, requireCsrf, requireSession, setSessionCookie } from "../services/auth.js";
import { writeAudit } from "../services/audit.js";
import { getEffectiveSystemSettings } from "../services/settings.js";

const loginSchema = z.object({
  username: z.string().min(2).max(254),
  password: z.string().min(8).max(256),
  remember: z.boolean().default(false),
}).strict();
const changePasswordSchema = z.object({
  currentPassword: z.string().min(8).max(256),
  newPassword: securePasswordSchema,
}).strict();
const completePasswordResetSchema = z.object({
  token: z.string().trim().min(32).max(200),
  newPassword: securePasswordSchema,
}).strict();

export async function authRoutes(app: FastifyInstance, config: AppConfig) {
  app.post("/api/auth/login", {
    config: { rateLimit: { max: config.RATE_LIMIT_LOGIN_MAX, timeWindow: "15 minutes" } },
  }, async (request, reply) => {
    const body = loginSchema.parse(request.body);
    const user = await authenticateUser(body.username, body.password, request.ip);
    const settings = await getEffectiveSystemSettings(config);
    const { token, csrfToken, expiresAt } = await createSession(user.id, request, { ...config, SESSION_TTL_HOURS: settings.sessionTtlHours }, body.remember);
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
      user: { id: user.id, username: user.username, displayName: user.displayName, role: user.role, mustChangePassword: user.mustChangePassword },
      csrfToken,
      expiresAt: expiresAt.toISOString(),
    };
  });

  app.post("/api/auth/logout", { preHandler: [requireSession, requireCsrf] }, async (request, reply) => {
    await writeAudit(request, { action: "USER_LOGOUT", objectType: "session", objectId: request.auth!.sessionId });
    await prisma.session.update({ where: { id: request.auth!.sessionId }, data: { revokedAt: new Date() } });
    clearSessionCookie(reply, config);
    return reply.code(204).send();
  });

  app.get("/api/auth/csrf", { preHandler: [requireSession] }, async (request) => {
    const csrfToken = randomToken();
    await prisma.session.update({
      where: { id: request.auth!.sessionId },
      data: { csrfTokenHash: sha256(csrfToken), lastSeenAt: new Date() },
    });
    request.auth!.csrfTokenHash = sha256(csrfToken);
    return { csrfToken };
  });

  app.post("/api/auth/password", { preHandler: [requireSession, requireCsrf] }, async (request) => {
    const body = changePasswordSchema.parse(request.body);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: request.auth!.userId } });
    if (!(await verifyPassword(user.passwordHash, body.currentPassword))) {
      throw new AppError(422, "CURRENT_PASSWORD_INVALID", "Mevcut parola doğru değil.");
    }
    if (await verifyPassword(user.passwordHash, body.newPassword)) {
      throw new AppError(422, "PASSWORD_REUSED", "Yeni parola mevcut paroladan farklı olmalıdır.");
    }
    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.newPassword), mustChangePassword: false, passwordChangedAt: new Date() } }),
      prisma.session.updateMany({ where: { userId: user.id, id: { not: request.auth!.sessionId }, revokedAt: null }, data: { revokedAt: new Date() } }),
      prisma.activityLog.create({ data: { userId: user.id, action: "USER_PASSWORD_CHANGED", objectType: "user", objectId: user.id, objectName: user.displayName, ipAddress: request.ip, requestId: request.id } }),
    ]);
    request.auth!.mustChangePassword = false;
    return { changed: true };
  });

  app.post("/api/auth/password-reset/complete", {
    config: { rateLimit: { max: 6, timeWindow: "15 minutes" } },
  }, async (request) => {
    const body = completePasswordResetSchema.parse(request.body);
    const now = new Date();
    const reset = await prisma.passwordResetToken.findUnique({
      where: { tokenHash: sha256(body.token) },
      include: { user: true },
    });
    if (!reset || reset.usedAt || reset.revokedAt || reset.expiresAt <= now || reset.user.status !== "ACTIVE" || !reset.user.passwordResetPending) {
      throw new AppError(422, "PASSWORD_RESET_TOKEN_INVALID", "Parola sıfırlama kodu geçersiz, kullanılmış veya süresi dolmuş.");
    }
    if (await verifyPassword(reset.user.passwordHash, body.newPassword)) {
      throw new AppError(422, "PASSWORD_REUSED", "Yeni parola önceki parolanızdan farklı olmalıdır.");
    }
    const passwordHash = await hashPassword(body.newPassword);
    await prisma.$transaction(async (transaction) => {
      const claim = await transaction.passwordResetToken.updateMany({
        where: { id: reset.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now, usedFromIp: request.ip },
      });
      if (claim.count !== 1) {
        throw new AppError(422, "PASSWORD_RESET_TOKEN_INVALID", "Parola sıfırlama kodu geçersiz, kullanılmış veya süresi dolmuş.");
      }
      await transaction.user.update({
        where: { id: reset.userId },
        data: { passwordHash, passwordResetPending: false, mustChangePassword: false, passwordChangedAt: now, failedLoginCount: 0, lockedUntil: null },
      });
      await transaction.session.updateMany({ where: { userId: reset.userId, revokedAt: null }, data: { revokedAt: now } });
      await transaction.passwordResetToken.updateMany({
        where: { userId: reset.userId, id: { not: reset.id }, usedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      await transaction.activityLog.create({
        data: {
          userId: reset.userId,
          action: "USER_PASSWORD_RESET_COMPLETED",
          objectType: "user",
          objectId: reset.userId,
          objectName: reset.user.displayName,
          ipAddress: request.ip,
          requestId: request.id,
          metadata: { tokenId: reset.id, sessionsRevoked: true },
        },
      });
    });
    return { changed: true };
  });

  // Yerel geliştirme kolaylığı: yığının seed ettiği tek test yöneticisinin bilgileri. Yapılandırılmadıysa veya
  // NODE_ENV production ise 404 döner; üretim ortamında bu uç nokta hiçbir bilgi sızdırmaz.
  app.get("/api/auth/dev-login-hint", async () => {
    const hint = devLoginHint(config);
    if (!hint) throw notFound();
    return hint;
  });

  app.get("/api/me", { preHandler: [requireSession] }, async (request) => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: request.auth!.userId },
      select: { id: true, username: true, email: true, displayName: true, role: true, quotaBytes: true, mustChangePassword: true, createdAt: true },
    });
    return { ...user, quotaBytes: user.quotaBytes.toString() };
  });
}
