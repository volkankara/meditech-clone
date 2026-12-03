/** Consume an ERP ticket before any request. Tickets never enter URLs or browser persistence. */
export function consumeErpSsoFragment(
  location: Pick<Location, "hash" | "pathname" | "search">,
  history: Pick<History, "replaceState">,
): string | null {
  if (!location.hash.startsWith("#erp-sso=")) return null;
  const encoded = location.hash.slice("#erp-sso=".length);
  history.replaceState(null, "", `${location.pathname}${location.search}`);
  let token: string;
  try { token = decodeURIComponent(encoded); } catch { throw new Error("ERP giriş bağlantısı geçersiz. ERP kısayolunu yeniden açın."); }
  if (token.length < 100 || token.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error("ERP giriş bağlantısı geçersiz. ERP kısayolunu yeniden açın.");
  }
  return token;
}
