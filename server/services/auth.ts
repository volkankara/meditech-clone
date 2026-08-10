import type { FastifyReply, FastifyRequest } from "fastify";
import type { AppConfig } from "../config.js";
import { constantTimeEqual, randomToken, sha256, verifyPassword } from "../lib/crypto.js";
import { AppError, unauthorized } from "../lib/errors.js";
import { normalizeIdentifier } from "../lib/identifiers.js";
import { prisma } from "../lib/prisma.js";

const LOCK_MINUTES = 15;
const MAX_FAILED_LOGINS = 5;

export async function authenticateUser(username: string, password: string, ipAddress: string) {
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
  if (!user || user.status !== "ACTIVE" || user.passwordResetPending || (user.lockedUntil && user.lockedUntil > now)) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Kullanıcı adı veya parola hatalı.");
  }

  if (!(await verifyPassword(user.passwordHash, password))) {
    const failedLoginCount = user.failedLoginCount + 1;
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount,
        lockedUntil: failedLoginCount >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
      },
    });
    await prisma.activityLog.create({
      data: { userId: user.id, action: "USER_LOGIN_FAILED", objectType: "user", objectId: user.id, outcome: "DENIED", ipAddress },
    });
    throw new AppError(401, "INVALID_CREDENTIALS", "Kullanıcı adı veya parola hatalı.");
  }

  await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
  return user;
}

export async function createSession(userId: string, request: FastifyRequest, config: AppConfig, remember = false) {
  const token = randomToken();
  const csrfToken = randomToken();
  const ttlHours = remember ? Math.max(config.SESSION_TTL_HOURS, 24 * 7) : config.SESSION_TTL_HOURS;
  const expiresAt = new Date(Date.now() + ttlHours * 60 * 60_000);
  const session = await prisma.session.create({
    data: {
      userId,
      tokenHash: sha256(token),
      csrfTokenHash: sha256(csrfToken),
      expiresAt,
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
  if (!session || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== "ACTIVE") return null;
  return {
    sessionId: session.id,
    userId: session.userId,
    username: session.user.username,
    displayName: session.user.displayName,
    role: session.user.role,
    mustChangePassword: session.user.mustChangePassword,
    csrfTokenHash: session.csrfTokenHash,
  };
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
