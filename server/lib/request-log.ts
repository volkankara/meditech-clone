import type { FastifyRequest } from "fastify";

/** Search terms and typed filters may contain sensitive business values; log only DMS paths. */
export function requestLogUrl(url: string) {
  const at = url.indexOf("?");
  const path = at < 0 ? url : url.slice(0, at);
  return at >= 0 && /^\/api\/(?:dms(?:\/|$)|admin\/dms(?:\/|$))/.test(path) ? `${path}?[REDACTED]` : url;
}

/** Preserve Fastify's standard request fields without modifying the actual URL or parsed query. */
export function serializeRequestForLog(request: FastifyRequest) {
  return { method: request.method, url: requestLogUrl(request.url), host: request.host, remoteAddress: request.ip, remotePort: request.socket?.remotePort };
}
