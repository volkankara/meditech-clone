import path from "node:path";
import { pathToFileURL } from "node:url";

/** Production serves built artifacts only; it must not import lint/build/config plugins. */
export function portalStartupOptions(args, env = process.env) {
  let host = env.HOST || "127.0.0.1", port = env.PORT || "3000";
  for (let index = 0; index < args.length; index++) {
    const flag = args[index], value = args[++index];
    if ((flag !== "--hostname" && flag !== "--port") || !value || value.startsWith("--")) throw new Error("Usage: node scripts/start-portal.mjs [--hostname HOST] [--port PORT]");
    if (flag === "--hostname") host = value;
    else port = value;
  }
  if (!/^\d+$/.test(String(port)) || Number(port) < 1 || Number(port) > 65535) throw new Error("Portal port must be an integer between 1 and 65535.");
  if (!/^[A-Za-z0-9.:[\]_-]+$/.test(host) || host.length > 253) throw new Error("Portal hostname is invalid.");
  return { host, port: Number(port), outDir: path.resolve("dist") };
}

export async function startPortal(args = process.argv.slice(2)) {
  const options = portalStartupOptions(args);
  process.env.NODE_ENV = "production";
  const { startProdServer } = await import("vinext/server/prod-server");
  await startProdServer(options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  startPortal().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
