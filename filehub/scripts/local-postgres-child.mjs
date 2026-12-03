// Keep embedded-postgres's async-exit-hook inside this child, never in the stack/test launcher.
// Its signal handler exits as soon as PostgreSQL stops; the parent owns the service shutdown order.
import EmbeddedPostgres from "embedded-postgres";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

process.once("message", async (settings) => {
  const postgres = new EmbeddedPostgres({
    databaseDir: settings.databaseDir, port: settings.port, user: "filehub", password: "filehub-local",
    persistent: true, initdbFlags: ["--locale=C", "--encoding=UTF8"],
    onLog: () => undefined, onError: (message) => { if (settings.echo) console.error(String(message)); },
  });
  try {
    if (!existsSync(path.join(settings.databaseDir, "PG_VERSION"))) {
      // Preserve any unknown files: a partially initialized or unrelated directory must not be deleted.
      mkdirSync(settings.databaseDir, { recursive: true });
      await postgres.initialise();
    }
    await postgres.start();
    if (settings.reset) {
      await postgres.dropDatabase(settings.databaseName).catch((error) => {
        if (!/does not exist/i.test(String(error))) throw error;
      });
      // Exact launcher-owned test-double file; never a directory or arbitrary glob.
      rmSync(settings.nextcloudStatePath, { force: true });
    }
    await postgres.createDatabase(settings.databaseName).catch((error) => {
      if (!/already exists|zaten/i.test(String(error))) throw error;
    });
    process.send?.({ ready: true, postgresPid: postgres.process.pid });
  } catch (error) {
    process.send?.({ error: error instanceof Error ? error.message : String(error) });
    await postgres.stop();
    process.exitCode = 1;
    process.disconnect();
  }
});
