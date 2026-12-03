// vinext CLI'yi Wrangler günlük yolu ayarlanmış olarak çalıştırır. npm betiklerindeki "DEĞİŞKEN=değer komut"
// ön eki yalnız POSIX kabuklarında çalışır; bu sarmalayıcı aynı davranışı Windows dahil her platformda sağlar.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.env.WRANGLER_LOG_PATH ??= ".wrangler/wrangler.log";

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "node_modules", "vinext", "dist", "cli.js");
const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { stdio: "inherit" });
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
