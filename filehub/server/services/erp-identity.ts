import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { AppError } from "../lib/errors.js";

const MAX_RESPONSE_BYTES = 32 * 1024;
const payloadSchema = z.object({
  sub: z.string().uuid(), tenantId: z.string().uuid(), email: z.string().email().max(254),
  name: z.string().trim().min(1).max(120), jti: z.string().min(16).max(100),
  iss: z.literal("buray-erp"),
  aud: z.union([z.literal("buray-filehub"), z.array(z.string().max(100)).min(1).max(8).refine((items) => items.includes("buray-filehub"))]),
  iat: z.number().int().positive().safe(), exp: z.number().int().positive().safe(),
  nbf: z.number().int().positive().safe().optional(),
});
const responseSchema = z.object({
  accessToken: z.string().min(1).max(8192).optional(), requiresMfa: z.boolean(),
  user: z.object({
    id: z.string().uuid(), tenantId: z.string().uuid(), email: z.string().email().max(254),
    firstName: z.string().max(120).nullable().optional(), lastName: z.string().max(120).nullable().optional(),
    mustChangePassword: z.boolean().optional(),
  }).optional(),
});
export type ErpSsoIdentity = z.infer<typeof payloadSchema>;

function unavailable(code = "ERP_AUTH_UNAVAILABLE") {
  return new AppError(503, code, "ERP kimlik doğrulama servisi şu anda kullanılamıyor.");
}
export function requireErpEnabled(config: AppConfig) {
  if (!config.ERP_AUTH_ENABLED || !config.ERP_API_URL || !config.ERP_SSO_SECRET) throw unavailable("ERP_AUTH_DISABLED");
}
function endpoint(config: AppConfig, path: string) {
  return new URL(path, `${config.ERP_API_URL!.replace(/\/$/, "")}/`).toString();
}
async function boundedJson(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw unavailable("ERP_AUTH_INVALID_RESPONSE");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw unavailable("ERP_AUTH_INVALID_RESPONSE");
      chunks.push(item.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw unavailable("ERP_AUTH_INVALID_RESPONSE");
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** No local-password fallback. Provider failures are distinct from credential rejection. */
export async function verifyErpPassword(config: AppConfig, identity: { erpUserId: string; erpTenantId: string; email: string }, password: string, ipAddress: string, fetcher: typeof fetch = fetch) {
  requireErpEnabled(config);
  let response: Response;
  try {
    response = await fetcher(endpoint(config, "iam/login"), {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { "content-type": "application/json", "x-forwarded-for": ipAddress },
      body: JSON.stringify({ email: identity.email, password, tenantId: identity.erpTenantId }),
    });
  } catch { throw unavailable(); }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 401 || response.status === 403) return null;
    throw unavailable();
  }
  const parsed = responseSchema.safeParse(await boundedJson(response));
  if (!parsed.success) throw unavailable("ERP_AUTH_INVALID_RESPONSE");
  // Retire the temporary ERP session even when MFA/profile validation denies FileHub access.
  if (parsed.data.accessToken) {
    try {
      const logout = await fetcher(endpoint(config, "iam/logout"), {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
        headers: { authorization: `Bearer ${parsed.data.accessToken}` },
      });
      await logout.body?.cancel().catch(() => undefined);
    } catch { /* ERP token never enters the FileHub session or response. */ }
  }
  if (parsed.data.requiresMfa) throw new AppError(403, "ERP_MFA_REQUIRED", "ERP üzerinden çok faktörlü giriş yapıp FileHub kısayolunu kullanın.");
  const user = parsed.data.user;
  if (!user || user.id !== identity.erpUserId || user.tenantId !== identity.erpTenantId || user.email.toLowerCase() !== identity.email.toLowerCase()) return null;
  if (user.mustChangePassword) throw new AppError(403, "ERP_PASSWORD_CHANGE_REQUIRED", "Önce ERP hesabınızın parolasını değiştirin.");
  return user;
}

export function verifyErpSsoToken(config: AppConfig, token: string, nowSeconds = Math.floor(Date.now() / 1000)): ErpSsoIdentity {
  requireErpEnabled(config);
  const invalid = () => new AppError(401, "ERP_SSO_INVALID", "ERP giriş bileti geçersiz.");
  if (token.length > 8192) throw invalid();
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part)) || parts[0].length > 512 || parts[1].length > 7000 || parts[2].length !== 43) throw invalid();
  let header: unknown;
  let payload: unknown;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch { throw invalid(); }
  if (!z.object({ alg: z.literal("HS256"), typ: z.literal("JWT").optional() }).strict().safeParse(header).success) throw invalid();
  const expected = createHmac("sha256", config.ERP_SSO_SECRET!).update(`${parts[0]}.${parts[1]}`).digest();
  const actual = Buffer.from(parts[2], "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected) || actual.toString("base64url") !== parts[2]) throw invalid();
  const parsed = payloadSchema.safeParse(payload);
  if (!parsed.success) throw invalid();
  const claims = parsed.data;
  if (claims.exp <= nowSeconds || claims.iat > nowSeconds + 5 || claims.exp <= claims.iat || claims.exp - claims.iat > 90 || (claims.nbf !== undefined && (claims.nbf > nowSeconds + 5 || claims.nbf > claims.exp))) {
    throw new AppError(401, "ERP_SSO_EXPIRED", "ERP giriş biletinin süresi dolmuş. ERP kısayolunu yeniden kullanın.");
  }
  return claims;
}
