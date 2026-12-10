import { createActivityAudit } from "./audit.js";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Prisma } from "@prisma/client";
import type { AppConfig } from "../config.js";
import { constantTimeEqual, randomToken, sha256, verifyPassword } from "../lib/crypto.js";
import { AppError, unauthorized } from "../lib/errors.js";
import { normalizeIdentifier } from "../lib/identifiers.js";
import { prisma } from "../lib/prisma.js";
import { verifyErpPassword } from "./erp-identity.js";

const LOCK_MINUTES = 15;
const MAX_FAILED_LOGINS = 5;

export async function authenticateUser(username: string, password: string, ipAddress: string, config: AppConfig) {
  const normalized = normalizeIdentifier(username);
  const user = await prisma.user.findFirst({
    where: {
      OR: [
        { username: normalized },
        { email: { equals: normalized, mode: "insensitive" } },
      ],
    },
  });
  const now = new Date();
  if (!user || user.deletedAt || user.status !== "ACTIVE" || user.passwordResetPending || (user.lockedUntil && user.lockedUntil > now)) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Kullanıcı adı veya parola hatalı.");
  }

  const linked = Boolean(user.erpUserId || user.erpTenantId);
  if (linked && (!user.erpUserId || !user.erpTenantId || !user.email)) throw new AppError(503, "ERP_IDENTITY_INCOMPLETE", "ERP hesap bağlantısı doğrulanamadı.");
  const erpUser = linked ? await verifyErpPassword(config, { erpUserId: user.erpUserId!, erpTenantId: user.erpTenantId!, email: user.email! }, password, ipAddress) : null;
  const valid = linked ? Boolean(erpUser) : await verifyPassword(user.passwordHash, password);
  if (!valid) {
    const failedLoginCount = user.failedLoginCount + 1;
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount,
        lockedUntil: failedLoginCount >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
      },
    });
    await createActivityAudit({ userId: user.id, action: "USER_LOGIN_FAILED", objectType: "user", objectId: user.id, outcome: "DENIED", ipAddress });
    throw new AppError(401, "INVALID_CREDENTIALS", "Kullanıcı adı veya parola hatalı.");
  }

  return prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
}

export async function createSession(userId: string, request: FastifyRequest, config: AppConfig, remember = false, transaction: Prisma.TransactionClient = prisma) {
  const token = randomToken();
  const csrfToken = randomToken();
  const ttlHours = remember ? Math.max(config.SESSION_TTL_HOURS, 24 * 7) : config.SESSION_TTL_HOURS;
  const expiresAt = new Date(Date.now() + ttlHours * 60 * 60_000);
  const session = await transaction.session.create({
    data: {
      userId,
      tokenHash: sha256(token),
      csrfTokenHash: sha256(csrfToken),
      expiresAt,
      reauthenticatedAt: new Date(),
      ipAddress: request.ip,
      userAgent: request.headers["user-agent"]?.slice(0, 512),
    },
  });
  return { session, token, csrfToken, expiresAt };
}

export function setSessionCookie(reply: FastifyReply, config: AppConfig, token: string, expiresAt: Date) {
  reply.setCookie(config.SESSION_COOKIE_NAME, token, {
    path: "/",
    httpOnly: true,
    secure: config.NODE_ENV === "production",
    sameSite: "strict",
    expires: expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply, config: AppConfig) {
  reply.clearCookie(config.SESSION_COOKIE_NAME, { path: "/", httpOnly: true, sameSite: "strict", secure: config.NODE_ENV === "production" });
}

export async function resolveSession(request: FastifyRequest, config: AppConfig) {
  const token = request.cookies[config.SESSION_COOKIE_NAME];
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: true },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== "ACTIVE" || session.user.deletedAt) return null;
  return {
    sessionId: session.id,
    userId: session.userId,
    username: session.user.username,
    displayName: session.user.displayName,
    role: session.user.role,
    mustChangePassword: session.user.mustChangePassword,
    csrfTokenHash: session.csrfTokenHash,
    passwordChangedAt: session.user.passwordChangedAt,
    reauthenticatedAt: session.reauthenticatedAt,
  };
}

export async function requireRecentAuthentication(request: FastifyRequest, config: AppConfig) {
  await requireAuth(request);
  const auth = request.auth!;
  const timestamp = auth.reauthenticatedAt?.getTime();
  const now = Date.now();
  if (!timestamp || timestamp < auth.passwordChangedAt.getTime() || timestamp > now + 60_000 || now - timestamp > config.STEP_UP_TTL_MINUTES * 60_000) {
    throw new AppError(403, "STEP_UP_REQUIRED", "Bu işlem için parolanızı yeniden doğrulayın.", { ttlMinutes: config.STEP_UP_TTL_MINUTES });
  }
}

export async function requireSession(request: FastifyRequest) {
  if (!request.auth) throw unauthorized();
}

export async function requireAuth(request: FastifyRequest) {
  await requireSession(request);
  if (request.auth!.mustChangePassword) {
    throw new AppError(403, "PASSWORD_CHANGE_REQUIRED", "Devam etmek için geçici parolanızı değiştirmeniz gerekiyor.");
  }
}

export async function requireCsrf(request: FastifyRequest) {
  if (!request.auth) throw unauthorized();
  const token = request.headers["x-csrf-token"];
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (origin && host && new URL(origin).host !== host) throw new AppError(403, "CSRF_ORIGIN", "İstek kaynağı doğrulanamadı.");
  if (typeof token !== "string" || !constantTimeEqual(sha256(token), request.auth.csrfTokenHash)) {
    throw new AppError(403, "CSRF_TOKEN", "Güvenlik doğrulaması başarısız.");
  }
}
