// Runs all local gates, including the server worker, without changing production services.
import { spawn } from "node:child_process";
import { stackEnvironment } from "./local-stack.mjs";

const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("Bu kontrolü npm run check:local ile başlatın.");
const env = { ...process.env, DATABASE_URL: process.env.DATABASE_URL || stackEnvironment().DATABASE_URL };
const steps = [
  // vinext/tsx/RSC also run in production; devDependency labels cannot narrow this security gate.
  ["run", "lint"], ["run", "build:api"], ["run", "db:validate"], ["audit"],
  ["test"], ["run", "test:production-portal"], ["run", "test:production-boundary"], ["run", "test:local-lifecycle"], ["run", "test:local"], ["run", "test:local", "--", "--server-processing", "--skip-integration"],
];
console.log("Yerel doğrulama test veritabanını sıfırlar. Üretim sistemine bağlanmaz.");
console.log(`Doğrulama runtime'ı: ${process.version} (${process.platform}/${process.arch}).`);
for (const args of steps) {
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [npmCli, ...args], { env, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (status) => resolve(status ?? 1));
  });
  if (code !== 0) {
    console.error(`Yerel release kapısı başarısız: npm ${args.join(" ")}`);
    process.exit(code);
  }
}
console.log("Tüm yerel kod/test kapıları geçti. Gerçek dış servis, yük ve kurtarma kabul kapıları audit'te ayrıca izlenir.");
