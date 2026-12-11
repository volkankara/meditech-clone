import vinext from "vinext";
import { defineConfig } from "vite";
import hostingConfig from "./.openai/hosting.json" with { type: "json" };
import { sites } from "./build/sites-vite-plugin.ts";

const SITE_CREATOR_PLACEHOLDER_DATABASE_ID =
  "00000000-0000-4000-8000-000000000000";

const { d1, r2 } = hostingConfig;

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";
// Yerel yığın farklı bir API portu kullanabilir (scripts/local-stack.mjs FILEHUB_API_URL verir).
const apiTarget = process.env.FILEHUB_API_URL ?? "http://127.0.0.1:4100";

// The local Vinext server is the only supported runtime during development.
// Keep its browser boundary explicit as well as the Fastify API boundary.
const localUiSecurityHeaders = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    // Vinext/Vite development hydration and HMR require inline/eval scripts.
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "connect-src 'self' ws: wss:",
    "worker-src 'self' blob:",
  ].join("; "),
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

function localSecurityHeadersPlugin() {
  const install = (middlewares: { use: (handler: (_request: unknown, response: { setHeader: (name: string, value: string) => void }, next: () => void) => void) => void }) => {
    middlewares.use((_request, response, next) => {
      for (const [name, value] of Object.entries(localUiSecurityHeaders)) response.setHeader(name, value);
      next();
    });
  };
  return {
    name: "buray-local-security-headers",
    configureServer(server: { middlewares: Parameters<typeof install>[0] }) { install(server.middlewares); },
    configurePreviewServer(server: { middlewares: Parameters<typeof install>[0] }) { install(server.middlewares); },
  };
}

const localBindingConfig = {
  main: "./worker/index.ts",
  compatibility_flags: ["nodejs_compat"],
  d1_databases: d1
    ? [
        {
          binding: d1,
          database_name: "site-creator-d1",
          database_id: SITE_CREATOR_PLACEHOLDER_DATABASE_ID,
        },
      ]
    : [],
  r2_buckets: r2
    ? [
        {
          binding: r2,
          bucket_name: "site-creator-r2",
        },
      ]
    : [],
};

export default defineConfig(async ({ command }) => {
  // PM2 serves a native Node SSR build. Keep the original Cloudflare adapter only for development
  // and explicitly requested Cloudflare builds; never ship cloudflare: imports to the Node loader.
  const target = process.env.FILEHUB_BUILD_TARGET ?? (command === "build" ? "node" : "cloudflare");
  if (!["node", "cloudflare"].includes(target)) throw new Error("FILEHUB_BUILD_TARGET node veya cloudflare olmalıdır.");
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const cloudflarePlugin = target === "cloudflare" ? (await import("@cloudflare/vite-plugin")).cloudflare({
    viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
    config: localBindingConfig,
  }) : undefined;

  return {
    ...(command === 'serve' && process.env.FILEHUB_VITE_CACHE_DIR ? { cacheDir: process.env.FILEHUB_VITE_CACHE_DIR } : {}),
    server: {
      watch: {
        // Yerel yığın günlükleri, Playwright izleri ve Wrangler durumu proje ağacına yazılır; HMR ve sayfa
        // yenilemesini tetiklememeli (Playwright iz kaynakları HTML dosyalarıdır).
        ignored: ["**/.local/**", "**/.wrangler/**"],
        ...(isCodexSeatbeltSandbox ? { useFsEvents: false, usePolling: true } : {}),
      },
      headers: localUiSecurityHeaders,
      proxy: {
        "/api": { target: apiTarget, changeOrigin: false },
        "/healthz": { target: apiTarget, changeOrigin: false },
        "/readyz": { target: apiTarget, changeOrigin: false },
      },
    },
    preview: { headers: localUiSecurityHeaders },
    plugins: [
      localSecurityHeadersPlugin(),
      vinext(),
      sites(),
      ...(cloudflarePlugin ? [cloudflarePlugin] : []),
    ],
  };
});
