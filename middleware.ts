import { NextResponse } from "vinext/shims/server";
import { portalSecurityHeaders } from "./app/security-policy";

export function middleware(request: Request) {
  // Development headers remain managed by Vite for HMR; never weaken production scripts for it.
  if (process.env.NODE_ENV !== "production") return NextResponse.next();
  const { nonce, headers } = portalSecurityHeaders();
  const forwarded = new Headers(request.headers);
  forwarded.set("x-nonce", nonce);
  forwarded.set("Content-Security-Policy", headers["Content-Security-Policy"]);
  forwarded.delete("Content-Security-Policy-Report-Only");
  const response = NextResponse.next({ request: { headers: forwarded } });
  for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
  return response;
}

// Portal navigation is a root-page SPA. API/assets have their own security and caching contracts.
export const config = { matcher: ["/"] };
