import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { devLoginHint, type AppConfig } from "../config.js";
import { hashPassword, randomToken, sha256, verifyPassword } from "../lib/crypto.js";
import { AppError, notFound } from "../lib/errors.js";
import { securePasswordSchema } from "../lib/validation.js";
import { prisma } from "../lib/prisma.js";
import { authenticateUser, clearSessionCookie, createSession, requireAuth, requireCsrf, requireSession, setSessionCookie } from "../services/auth.js";
import { verifyErpSsoToken } from "../services/erp-identity.js";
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
    const user = await authenticateUser(body.username, body.password, request.ip, config);
    const settings = await getEffectiveSystemSettings(config);
    const { token, csrfToken, expiresAt } = await prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id}::uuid FOR UPDATE`;
      const fresh = await transaction.user.findUniqueOrThrow({ where: { id: user.id } });
      if (fresh.deletedAt || fresh.status !== "ACTIVE" || fresh.passwordResetPending || fresh.passwordHash !== user.passwordHash || fresh.passwordChangedAt.getTime() !== user.passwordChangedAt.getTime() || fresh.erpUserId !== user.erpUserId || fresh.erpTenantId !== user.erpTenantId || fresh.email !== user.email) {
        throw new AppError(401, "INVALID_CREDENTIALS", "Kimlik bilgileri değişti; yeniden giriş yapın.");
      }
      const session = await createSession(user.id, request, { ...config, SESSION_TTL_HOURS: settings.sessionTtlHours }, body.remember, transaction);
      await transaction.activityLog.create({ data: { userId: user.id, action: "USER_LOGIN", objectType: "session", objectId: session.session.id, ipAddress: request.ip, requestId: request.id } });
      return session;
    });
    setSessionCookie(reply, config, token, expiresAt);
    return {
      user: { id: user.id, username: user.username, email: user.email, displayName: user.displayName, role: user.role, quotaBytes: user.quotaBytes.toString(), mustChangePassword: user.mustChangePassword, erpManaged: Boolean(user.erpUserId || user.erpTenantId) },
      csrfToken,
      expiresAt: expiresAt.toISOString(),
    };
  });

  app.post("/api/auth/erp-sso", {
    bodyLimit: 12 * 1024,
    config: { rateLimit: { max: config.RATE_LIMIT_LOGIN_MAX, timeWindow: "15 minutes" } },
  }, async (request, reply) => {
    const body = z.object({ token: z.string().min(1).max(8192) }).strict().parse(request.body);
    const claims = verifyErpSsoToken(config, body.token);
    const settings = await getEffectiveSystemSettings(config);
    let result;
    try {
      result = await prisma.$transaction(async (transaction) => {
        if (claims.exp * 1000 <= Date.now()) throw new AppError(401, "ERP_SSO_EXPIRED", "ERP giriş biletinin süresi dolmuş.");
        // Exact pre-existing binding only: email is profile data, never an account-link key.
        const user = await transaction.user.findFirst({ where: { erpUserId: claims.sub, erpTenantId: claims.tenantId, deletedAt: null, status: "ACTIVE" } });
        if (!user) throw new AppError(403, "ERP_ACCOUNT_NOT_LINKED", "ERP hesabı aktif bir FileHub hesabına bağlı değil.");
        await transaction.erpSsoGrant.create({ data: { jti: claims.jti, userId: user.id, expiresAt: new Date(claims.exp * 1000), ipAddress: request.ip } });
        const updated = await transaction.user.update({ where: { id: user.id }, data: { email: claims.email.toLowerCase(), displayName: claims.name, failedLoginCount: 0, lockedUntil: null, mustChangePassword: false, passwordResetPending: false } });
        const session = await createSession(user.id, request, { ...config, SESSION_TTL_HOURS: settings.sessionTtlHours }, false, transaction);
        await transaction.activityLog.create({ data: { userId: user.id, action: "USER_LOGIN", objectType: "session", objectId: session.session.id, ipAddress: request.ip, requestId: request.id, metadata: { provider: "ERP_SSO", tenantId: claims.tenantId } } });
        return { user: updated, ...session };
      }, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && (error.code === "P2002" || error.code === "P2034")) {
        const replay = await prisma.erpSsoGrant.findUnique({ where: { jti: claims.jti }, select: { jti: true } });
        if (replay) throw new AppError(401, "ERP_SSO_REPLAYED", "ERP giriş bileti daha önce kullanılmış.");
        if (error.code === "P2034") throw new AppError(503, "ERP_AUTH_RETRY", "ERP girişini yeniden deneyin.");
        throw new AppError(409, "ERP_PROFILE_CONFLICT", "ERP profil bilgileri başka bir hesapla çakışıyor.");
      }
      throw error;
    }
    setSessionCookie(reply, config, result.token, result.expiresAt);
    return { user: { id: result.user.id, username: result.user.username, email: result.user.email, displayName: result.user.displayName, role: result.user.role, quotaBytes: result.user.quotaBytes.toString(), mustChangePassword: result.user.mustChangePassword, erpManaged: true }, csrfToken: result.csrfToken, expiresAt: result.expiresAt.toISOString() };
  });

  app.post("/api/auth/step-up", {
    preHandler: [requireAuth, requireCsrf],
    config: { rateLimit: { max: 5, timeWindow: "15 minutes", keyGenerator: (request) => `${request.auth?.userId ?? "anonymous"}:${request.ip}` } },
  }, async (request) => {
    const body = z.object({ password: z.string().min(8).max(256) }).strict().parse(request.body);
    const current = await prisma.user.findUniqueOrThrow({ where: { id: request.auth!.userId } });
    const verified = await authenticateUser(current.username, body.password, request.ip, config);
    if (verified.id !== current.id) throw new AppError(401, "INVALID_CREDENTIALS", "Kullanıcı adı veya parola hatalı.");
    const now = new Date();
    await prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${verified.id}::uuid FOR UPDATE`;
      const fresh = await transaction.user.findUniqueOrThrow({ where: { id: verified.id } });
      if (fresh.deletedAt || fresh.status !== "ACTIVE" || fresh.passwordChangedAt.getTime() !== verified.passwordChangedAt.getTime() || fresh.erpUserId !== verified.erpUserId || fresh.erpTenantId !== verified.erpTenantId) {
        throw new AppError(401, "INVALID_CREDENTIALS", "Kimlik bilgileri değişti; yeniden giriş yapın.");
      }
      const updated = await transaction.session.updateMany({ where: { id: request.auth!.sessionId, userId: verified.id, revokedAt: null, expiresAt: { gt: now } }, data: { reauthenticatedAt: now } });
      if (updated.count !== 1) throw new AppError(401, "SESSION_INVALID", "Oturum geçerli değil.");
      await transaction.activityLog.create({ data: { userId: verified.id, action: "USER_REAUTHENTICATED", objectType: "session", objectId: request.auth!.sessionId, ipAddress: request.ip, requestId: request.id } });
    });
    request.auth!.reauthenticatedAt = now;
    return { verified: true, expiresAt: new Date(now.getTime() + config.STEP_UP_TTL_MINUTES * 60_000).toISOString() };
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
    if (user.erpUserId || user.erpTenantId) throw new AppError(422, "ERP_PASSWORD_MANAGED", "Bu hesabın parolası ERP üzerinden yönetilir.");
    if (!(await verifyPassword(user.passwordHash, body.currentPassword))) {
      throw new AppError(422, "CURRENT_PASSWORD_INVALID", "Mevcut parola doğru değil.");
    }
    if (await verifyPassword(user.passwordHash, body.newPassword)) {
      throw new AppError(422, "PASSWORD_REUSED", "Yeni parola mevcut paroladan farklı olmalıdır.");
    }
    const passwordHash = await hashPassword(body.newPassword);
    await prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id}::uuid FOR UPDATE`;
      const fresh = await transaction.user.findUniqueOrThrow({ where: { id: user.id } });
      if (fresh.erpUserId || fresh.erpTenantId) throw new AppError(422, "ERP_PASSWORD_MANAGED", "Bu hesabın parolası ERP üzerinden yönetilir.");
      if (fresh.deletedAt || fresh.status !== "ACTIVE" || fresh.passwordHash !== user.passwordHash) throw new AppError(409, "PASSWORD_STATE_CHANGED", "Hesap bilgileri değişti; yeniden deneyin.");
      const now = new Date();
      await transaction.user.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: false, passwordChangedAt: now } });
      await transaction.session.updateMany({ where: { userId: user.id, id: { not: request.auth!.sessionId }, revokedAt: null }, data: { revokedAt: now } });
      await transaction.session.update({ where: { id: request.auth!.sessionId }, data: { reauthenticatedAt: null } });
      await transaction.activityLog.create({ data: { userId: user.id, action: "USER_PASSWORD_CHANGED", objectType: "user", objectId: user.id, objectName: user.displayName, ipAddress: request.ip, requestId: request.id } });
    });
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
    if (!reset || reset.usedAt || reset.revokedAt || reset.expiresAt <= now || reset.user.status !== "ACTIVE" || reset.user.deletedAt || !reset.user.passwordResetPending) {
      throw new AppError(422, "PASSWORD_RESET_TOKEN_INVALID", "Parola sıfırlama kodu geçersiz, kullanılmış veya süresi dolmuş.");
    }
    if (reset.user.erpUserId || reset.user.erpTenantId) throw new AppError(422, "ERP_PASSWORD_MANAGED", "Bu hesabın parolası ERP üzerinden yönetilir.");
    if (await verifyPassword(reset.user.passwordHash, body.newPassword)) {
      throw new AppError(422, "PASSWORD_REUSED", "Yeni parola önceki parolanızdan farklı olmalıdır.");
    }
    const passwordHash = await hashPassword(body.newPassword);
    await prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${reset.userId}::uuid FOR UPDATE`;
      const fresh = await transaction.user.findUniqueOrThrow({ where: { id: reset.userId } });
      if (fresh.erpUserId || fresh.erpTenantId) throw new AppError(422, "ERP_PASSWORD_MANAGED", "Bu hesabın parolası ERP üzerinden yönetilir.");
      if (fresh.deletedAt || fresh.status !== "ACTIVE" || !fresh.passwordResetPending || fresh.passwordHash !== reset.user.passwordHash) throw new AppError(422, "PASSWORD_RESET_TOKEN_INVALID", "Parola sıfırlama kodu geçersiz.");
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
      select: { id: true, username: true, email: true, displayName: true, role: true, quotaBytes: true, mustChangePassword: true, createdAt: true, erpUserId: true, erpTenantId: true },
    });
    const { erpUserId, erpTenantId, ...profile } = user;
    return { ...profile, quotaBytes: user.quotaBytes.toString(), erpManaged: Boolean(erpUserId || erpTenantId) };
  });
}
