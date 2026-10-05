// Yerel doğrulama yığını: gömülü PostgreSQL, Nextcloud test çifti, Prisma migration, yönetici + persona + departman kullanıcısı seed,
// Fastify API ve isteğe bağlı olarak vinext geliştirme sunucusu. Docker gerektirmez. Entegrasyon ve E2E
// testleri bu yığın üzerinde çalışır; üretim ortamı için değildir.
// Tek bir test yöneticisi vardır: kimliği ortam değişkeni > .local/stack.config.json > varsayılan sırasıyla belirlenir,
// her açılışta yeni hesap açılmaz, aynı hesap upsert edilir ve bilgileri giriş ekranında gösterilmek üzere API'ye
// (DEV_LOGIN_HINT_USERNAME / DEV_LOGIN_HINT_PASSWORD) iletilir.
import EmbeddedPostgres from "embedded-postgres";
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertPortsAvailable } from "./local-ports.mjs";
import { stopOwnedProcess } from "./local-processes.mjs";

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Paket "exports" alanları bu iç dosyaları dışa açmadığından doğrudan dosya yolu kullanılır.
const binary = (relativePath) => {
  const resolved = path.join(projectRoot, "node_modules", relativePath);
  if (!existsSync(resolved)) throw new Error(`${relativePath} bulunamadı; önce npm install çalıştırın.`);
  return resolved;
};
export const cli = {
  tsx: binary("tsx/dist/cli.mjs"),
  prisma: binary("prisma/build/index.js"),
  vinext: binary("vinext/dist/cli.js"),
  playwright: binary("@playwright/test/cli.js"),
};

// Makineye özel, git tarafından izlenmeyen yığın ayarları (.local/ dizini .gitignore içindedir). Şimdilik yalnız
// adminUsername ve adminPassword okunur; ortam değişkenleri dosyadaki değerleri geçersiz kılar.
export const localConfigPath = path.join(projectRoot, ".local", "stack.config.json");

function readLocalConfig() {
  if (!existsSync(localConfigPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(localConfigPath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    throw new Error(`${localConfigPath} okunamadı: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const localConfig = readLocalConfig();
const localString = (key) => (typeof localConfig[key] === "string" && localConfig[key].trim() ? localConfig[key].trim() : undefined);

export const defaults = {
  pgPort: Number(process.env.FILEHUB_LOCAL_PG_PORT ?? 5433),
  apiPort: Number(process.env.FILEHUB_LOCAL_API_PORT ?? 4100),
  webPort: Number(process.env.FILEHUB_LOCAL_WEB_PORT ?? 3002),
  nextcloudPort: Number(process.env.FILEHUB_LOCAL_NEXTCLOUD_PORT ?? 8081),
  // Tek test yöneticisi: her açılışta bu hesap upsert edilir, ikinci bir yönetici açılmaz.
  adminUsername: process.env.SYSTEM_ADMIN_TEST_USERNAME || localString("adminUsername") || "admin",
  adminPassword: process.env.SYSTEM_ADMIN_TEST_PASSWORD || localString("adminPassword") || "LocalAdmin!2026Start",
  databaseName: "filehub",
};

// Küme, projenin git tarafından izlenmeyen .local/ dizininde tutulur. AppData altı bilerek kullanılmaz: Windows,
// paketli uygulamalardan (ör. Store'dan kurulan Claude) başlatılan süreçlerin AppData yazmalarını uygulamaya özel
// bir kopyaya yönlendirir; aynı yol farklı terminallerde farklı veritabanlarına çıkar.
export function dataDirectory() {
  if (process.env.FILEHUB_LOCAL_PG_DIR) return process.env.FILEHUB_LOCAL_PG_DIR;
  return path.join(projectRoot, ".local", "postgres");
}

export function stackEnvironment(options = {}) {
  const settings = { ...defaults, ...options };
  return {
    ...process.env,
    NODE_ENV: "development",
    HOST: "127.0.0.1",
    PORT: String(settings.apiPort),
    FILEHUB_API_URL: `http://127.0.0.1:${settings.apiPort}`,
    DATABASE_URL: `postgresql://filehub:filehub-local@127.0.0.1:${settings.pgPort}/${settings.databaseName}?schema=public`,
    NEXTCLOUD_URL: `http://127.0.0.1:${settings.nextcloudPort}`,
    NEXTCLOUD_SERVICE_USER: "fileportal-service",
    NEXTCLOUD_SERVICE_PASSWORD: "fake-nextcloud-service-password",
    NEXTCLOUD_SERVICE_GROUP: "filehub-service",
    NEXTCLOUD_ADMIN_USER: "",
    NEXTCLOUD_ADMIN_PASSWORD: "",
    PUBLIC_APP_URL: `http://localhost:${settings.webPort}`,
    TRUST_PROXY: "false",
    ARCHIVE_ENABLED: "true",
    DMS_MALWARE_SCANNER_MODE: "development",
    DMS_SERVER_PROCESSING_ENABLED: options.dmsWorker ? "true" : "false",
    SESSION_COOKIE_NAME: "fh_session",
    SYSTEM_ADMIN_TEST_USERNAME: settings.adminUsername,
    SYSTEM_ADMIN_TEST_PASSWORD: settings.adminPassword,
    // Giriş ekranındaki "Yerel test yöneticisi" kutusu; API bunu yalnız NODE_ENV production dışındayken servis eder.
    DEV_LOGIN_HINT_USERNAME: settings.adminUsername,
    DEV_LOGIN_HINT_PASSWORD: settings.adminPassword,
    // Testler tek IP'den çok sayıda oturum açar; üretim varsayılanları (240/dk, 10 giriş/15 dk) burada gevşetilir.
    RATE_LIMIT_GLOBAL_MAX: "5000",
    RATE_LIMIT_LOGIN_MAX: "1000",
    WRANGLER_LOG_PATH: ".wrangler/wrangler.log",
    WRANGLER_SEND_METRICS: "false",
  };
}

/** Departman seed'inin yazdığı kimlik dosyasından giriş ekranı için [{ username, password }] listesi (JSON metni); dosya yoksa boş liste. */
function departmentLoginHints() {
  const credentialsPath = path.join(projectRoot, ".local", "department-user-credentials.json");
  if (!existsSync(credentialsPath)) return "[]";
  try {
    const entries = Object.entries(JSON.parse(readFileSync(credentialsPath, "utf8")));
    return JSON.stringify(entries.filter(([, password]) => typeof password === "string").map(([username, password]) => ({ username, password })));
  } catch {
    return "[]";
  }
}

const logDirectory = path.join(projectRoot, ".local", "logs");
const nextcloudStatePath = path.join(projectRoot, ".local", "fake-nextcloud-state.json");

function logStream(name) {
  mkdirSync(logDirectory, { recursive: true });
  return createWriteStream(path.join(logDirectory, `${name}.log`), { flags: "a" });
}

export function runStep(label, args, env, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: projectRoot, env, stdio: ["ignore", "pipe", "pipe"] });
    const stream = logStream(label);
    const echo = (chunk) => {
      stream.write(chunk);
      if (options.echo) process.stdout.write(chunk);
    };
    child.stdout.on("data", echo);
    child.stderr.on("data", echo);
    child.on("error", reject);
    child.on("exit", (code) => {
      stream.end();
      if (code === 0) resolve();
      else reject(new Error(`${label} adımı ${code} koduyla bitti (bkz. .local/logs/${label}.log)`));
    });
  });
}

function startProcess(label, args, env) {
  const child = spawn(process.execPath, args, { cwd: projectRoot, env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
  child.label = label;
  const stream = logStream(label);
  child.stdout.pipe(stream, { end: false });
  child.stderr.pipe(stream, { end: false });
  child.on("exit", (code) => {
    stream.end();
    if (!child.stopping) console.error(`[${label}] beklenmedik şekilde sonlandı (kod ${code}); ayrıntı: .local/logs/${label}.log`);
  });
  return child;
}

/** Süreç hazır olana kadar bekler; süreç erken ölürse zaman aşımını beklemeden hemen hata verir. */
function waitForProcessHttp(child, url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const onExit = (code) => {
      controller.abort();
      reject(new Error(`${child.label} süreci hazır olmadan ${code} koduyla sonlandı; ayrıntı: .local/logs/${child.label}.log`));
    };
    child.once("exit", onExit);
    waitForHttp(url, { timeoutMs, signal: controller.signal })
      .then((response) => {
        if (child.exitCode !== null) reject(new Error(`${child.label} hazır olma sırasında sonlandı.`));
        else resolve(response);
      }, reject)
      .finally(() => child.off("exit", onExit));
  });
}

const webLockPath = path.join(projectRoot, ".vinext", "dev", "lock.json");

function readWebLock() {
  try {
    return JSON.parse(readFileSync(webLockPath, "utf8"));
  } catch {
    return null;
  }
}

/**
 * vinext, `.vinext/dev/lock.json` içindeki PID canlıysa ikinci sunucuyu reddeder. Zorla kapatılan sunucu kilidi
 * silemez ve işletim sistemi aynı PID'yi başka bir sürece verebilir; bu yüzden kilit, adresi yanıt vermiyorsa
 * eski sayılıp kaldırılır. Yanıt veren bir sunucu varsa dokunulmaz; vinext kendi hatasını verir.
 */
async function clearStaleWebLock(say) {
  const lock = readWebLock();
  if (!lock?.appUrl) return;
  try {
    await fetch(`${lock.appUrl}/healthz`, { signal: AbortSignal.timeout(2000) });
  } catch {
    rmSync(webLockPath, { force: true });
    say(`Yanıt vermeyen vinext kilidi temizlendi (${lock.appUrl}, PID ${lock.pid})`);
  }
}

function stopProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  child.stopping = true;
  if (process.platform === "win32") {
    return new Promise((resolve) => {
      child.once("exit", resolve);
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    });
  }
  return stopOwnedProcess(child, { group: true });
}

export async function waitForHttp(url, { timeoutMs = 60_000, accept = (response) => response.ok, signal } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline && !signal?.aborted) {
    try {
      const attempt = AbortSignal.timeout(5000);
      const response = await fetch(url, { signal: signal ? AbortSignal.any([attempt, signal]) : attempt });
      if (accept(response)) return response;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  throw new Error(`${url} hazır olmadı: ${lastError}`);
}

export function integrationTestFiles() {
  const directory = path.join(projectRoot, "tests", "integration");
  return readdirSync(directory).filter((name) => name.endsWith(".test.ts")).map((name) => path.join("tests", "integration", name));
}

/**
 * Yığını başlatır ve `stop()` ile kapatılabilen bir tutamaç döndürür.
 * @param {{ web?: boolean; reset?: boolean; echo?: boolean; seed?: boolean } & Partial<typeof defaults>} options
 */
export async function startStack(options = {}) {
  const settings = { web: true, reset: false, echo: false, seed: true, dmsWorker: true, ...defaults, ...options };
  const env = stackEnvironment(settings);
  const databaseDir = dataDirectory();
  const say = (message) => console.log(`[yığın] ${message}`);
  // Check before any database reset: an unrelated listener must never impersonate this stack.
  await assertPortsAvailable([
    { label: "PostgreSQL", port: settings.pgPort }, { label: "API", port: settings.apiPort },
    { label: "Nextcloud test çifti", port: settings.nextcloudPort },
    ...(settings.web ? [{ label: "Portal", port: settings.webPort }] : []),
  ]);
  const postgres = new EmbeddedPostgres({
    databaseDir,
    user: "filehub",
    password: "filehub-local",
    port: settings.pgPort,
    persistent: true,
    // Sistem yerel ayarı (ör. Turkish_Türkiye.1254) ASCII dışı olabilir; initdb için yerelden bağımsız küme.
    initdbFlags: ["--locale=C", "--encoding=UTF8"],
    onLog: () => undefined,
    onError: (message) => {
      if (settings.echo) console.error(String(message));
    },
  });

  if (!existsSync(path.join(databaseDir, "PG_VERSION"))) {
    // Yarım kalmış bir initdb denemesi dizini boş bırakmayabilir; initdb boş dizin ister.
    rmSync(databaseDir, { recursive: true, force: true });
    mkdirSync(databaseDir, { recursive: true });
    say(`PostgreSQL kümesi hazırlanıyor: ${databaseDir}`);
    await postgres.initialise();
  }
  await postgres.start();
  say(`PostgreSQL 127.0.0.1:${settings.pgPort} üzerinde çalışıyor`);
  if (settings.reset) {
    // Portal veritabanı ile Nextcloud test çiftinin durumu birlikte sıfırlanır; aksi halde klasör kimlikleri uyuşmaz.
    await postgres.dropDatabase(settings.databaseName).catch(() => undefined);
    rmSync(nextcloudStatePath, { force: true });
    say("Veritabanı ve Nextcloud test çifti durumu sıfırlandı");
  }
  await postgres.createDatabase(settings.databaseName).catch((error) => {
    if (!/already exists|zaten/i.test(String(error))) throw error;
  });

  const processes = {};
  const stop = async () => {
    const startedWeb = Boolean(processes.web);
    await stopProcess(processes.web);
    // Zorla kapatılan vinext kilidini geride bırakır (kilitteki PID, CLI'nin yeniden başlattığı alt sürece ait olabilir);
    // yalnız bu proje ve bu yığının web portu için yazılmış kilit silinir.
    const lock = startedWeb ? readWebLock() : null;
    if (lock && lock.port === settings.webPort && path.resolve(String(lock.cwd)) === path.resolve(projectRoot)) rmSync(webLockPath, { force: true });
    await stopProcess(processes.dmsWorker);
    await stopProcess(processes.api);
    await stopProcess(processes.nextcloud);
    await postgres.stop().catch(() => undefined);
    say("Yığın durduruldu");
  };

  try {
    await runStep("prisma-migrate", [cli.prisma, "migrate", "deploy"], env, { echo: settings.echo });
    say("Migration'lar uygulandı");

    processes.nextcloud = startProcess("nextcloud", ["--import", "tsx", "tests/support/fake-nextcloud.ts", "--port", String(settings.nextcloudPort), "--state", nextcloudStatePath], env);
    await waitForProcessHttp(processes.nextcloud, `${env.NEXTCLOUD_URL}/status.php`, 30_000);
    say(`Nextcloud test çifti ${env.NEXTCLOUD_URL} üzerinde`);

    if (settings.seed) {
      await runStep("admin", [cli.tsx, "server/scripts/create-admin.ts", settings.adminUsername, "Sistem Yöneticisi", settings.adminPassword], env, { echo: settings.echo });
      await runStep("seed", [cli.tsx, "server/scripts/seed-local-personas.ts"], env, { echo: settings.echo });
      // Sistem yöneticisine ait departman alanları varsa her birine beş ünvanlı test kullanıcısı bağlar; alan yoksa atlar.
      await runStep("departments", [cli.tsx, "server/scripts/seed-department-users.ts"], env, { echo: settings.echo });
      say(`Tek test yöneticisi (${settings.adminUsername}), yerel personalar ve departman kullanıcıları hazır`);
    }
    // Departman test kullanıcılarının kimlikleri giriş ekranındaki yerel test kutusunda listelenir (yalnız yerel yığın).
    env.DEV_LOGIN_HINT_USERS = departmentLoginHints();

    processes.api = startProcess("api", ["--import", "tsx", "server/index.ts"], env);
    await waitForProcessHttp(processes.api, `http://127.0.0.1:${settings.apiPort}/readyz`, 60_000);
    say(`API http://127.0.0.1:${settings.apiPort} hazır`);
    if (settings.dmsWorker) {
      processes.dmsWorker = startProcess("dms-worker", ["--import", "tsx", "server/scripts/document-worker.ts"], env);
      say("Kalıcı DMS işleme worker'ı başlatıldı");
    }

    if (settings.web) {
      await clearStaleWebLock(say);
      processes.web = startProcess("web", [cli.vinext, "dev", "--port", String(settings.webPort)], env);
      await waitForProcessHttp(processes.web, `http://localhost:${settings.webPort}/healthz`, 240_000);
      say(`Portal http://localhost:${settings.webPort} hazır`);
    }
  } catch (error) {
    await stop();
    throw error;
  }

  return {
    env,
    settings,
    urls: { api: `http://127.0.0.1:${settings.apiPort}`, web: `http://localhost:${settings.webPort}`, nextcloud: env.NEXTCLOUD_URL },
    stop,
  };
}

function parseArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--no-web") options.web = false;
    else if (argument === "--reset") options.reset = true;
    else if (argument === "--echo") options.echo = true;
    else if (argument === "--no-seed") options.seed = false;
    else if (argument === "--browser-processing") options.dmsWorker = false;
    else if (argument === "--web-port") options.webPort = Number(argv[++index]);
    else if (argument === "--api-port") options.apiPort = Number(argv[++index]);
  }
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const stack = await startStack(parseArguments(process.argv.slice(2)));
  console.log(`[yığın] Hazır. Yönetici: ${stack.settings.adminUsername} / ${stack.settings.adminPassword}. Persona parolaları .local/test-persona-credentials.json dosyasında. Durdurmak için Ctrl+C.`);
  const shutdown = () => {
    stack.stop().finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
