import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const app = await buildApp(config);
let closing: Promise<void> | undefined;
const shutdown = () => {
  if (closing) return;
  const deadline = setTimeout(() => {
    app.log.error("API graceful shutdown timed out");
    process.exit(1);
  }, config.SHUTDOWN_TIMEOUT_MS);
  closing = app.close().then(() => {
    clearTimeout(deadline);
    process.exit(0);
  }, () => {
    clearTimeout(deadline);
    app.log.error("API graceful shutdown failed");
    process.exit(1);
  });
};
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, shutdown);

try {
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (error) {
  app.log.fatal(error);
  process.exit(1);
}
